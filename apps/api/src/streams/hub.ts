import type { ServerResponse } from "node:http";
import type {
  Environment,
  Incident,
  LogEntry,
  PipelineHealth,
  Region,
  Severity,
  TimeRange,
} from "@stratapulse/contracts";
import { TIME_RANGE_SECONDS } from "@stratapulse/contracts";
import { env } from "../config.js";
import {
  buildErrorRatioPromql,
  buildLatencyPercentilePromql,
  buildRequestRatePromql,
  buildTenantLogql,
} from "../lib/query-builders.js";
import {
  fetchActiveFaults,
  fetchCollectorDropCounters,
  lokiRangeQuery,
  promInstantQuery,
} from "../lib/telemetry-clients.js";
import { pool } from "../db/index.js";
import { BoundedLogBuffer } from "./ring-buffer.js";

export interface SseClient {
  id: string;
  workspaceId: string;
  workspaceSlug: string;
  environment: Environment;
  range: TimeRange;
  region?: Region;
  service?: string;
  severity?: Severity;
  reply: ServerResponse;
  logBuffer: BoundedLogBuffer<LogEntry>;
  seenEventIds: Set<string>;
}

const LOG_BUFFER_CAPACITY = 500;
const OVERLAP_NS = 2_000_000_000n; // 2s overlap window for Loki cursor resume
const SEEN_MAX = 2000;

export class StreamHub {
  private readonly clients = new Map<string, SseClient>();
  private metricsTimer: NodeJS.Timeout | null = null;
  private logsTimer: NodeJS.Timeout | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private pipelineTimer: NodeJS.Timeout | null = null;
  private lastLogCursorByWs = new Map<string, bigint>();
  private evaluatorStats: { lastTickMs: number | null; status: "ok" | "no_data" | "eval_error" | null } = {
    lastTickMs: null,
    status: null,
  };

  setEvaluatorStats(lastTickMs: number, status: "ok" | "no_data" | "eval_error"): void {
    this.evaluatorStats = { lastTickMs, status };
  }

  get activeClientCount(): number {
    return this.clients.size;
  }

  getEvaluatorStats() {
    return this.evaluatorStats;
  }

  private ensureTimers(): void {
    if (!this.metricsTimer) {
      this.metricsTimer = setInterval(() => void this.pollAndBroadcastMetrics(), 3000);
    }
    if (!this.logsTimer) {
      this.logsTimer = setInterval(() => void this.pollAndBroadcastLogs(), 1000);
    }
    if (!this.heartbeatTimer) {
      this.heartbeatTimer = setInterval(() => this.broadcastHeartbeat(), 15_000);
    }
    if (!this.pipelineTimer) {
      this.pipelineTimer = setInterval(() => void this.broadcastPipelineHealth(), 10_000);
    }
  }

  private stopTimersIfIdle(): void {
    if (this.clients.size > 0) return;
    if (this.metricsTimer) clearInterval(this.metricsTimer);
    if (this.logsTimer) clearInterval(this.logsTimer);
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (this.pipelineTimer) clearInterval(this.pipelineTimer);
    this.metricsTimer = null;
    this.logsTimer = null;
    this.heartbeatTimer = null;
    this.pipelineTimer = null;
  }

  addClient(client: Omit<SseClient, "logBuffer" | "seenEventIds">, sinceNs?: string): () => void {
    const fullClient: SseClient = {
      ...client,
      logBuffer: new BoundedLogBuffer<LogEntry>(LOG_BUFFER_CAPACITY),
      seenEventIds: new Set(),
    };

    if (sinceNs) {
      try {
        const parsed = BigInt(sinceNs);
        const current = this.lastLogCursorByWs.get(client.workspaceSlug);
        // Only advance cursor for new workspaces; never let one stale tab rewind everyone else.
        if (current === undefined || parsed > current) {
          this.lastLogCursorByWs.set(client.workspaceSlug, parsed);
        }
      } catch {
        // Ignore malformed cursor
      }
    }

    this.clients.set(client.id, fullClient);
    this.ensureTimers();

    // Immediate initial heartbeat & pipeline snapshot
    this.writeEvent(fullClient, "heartbeat", { ts: new Date().toISOString() });
    void this.buildPipelineHealth().then((health) => {
      if (this.clients.has(fullClient.id)) {
        this.writeEvent(fullClient, "pipeline", health);
      }
    });

    return () => {
      this.clients.delete(fullClient.id);
      const stillActive = Array.from(this.clients.values()).some(
        (c) => c.workspaceSlug === fullClient.workspaceSlug
      );
      if (!stillActive) {
        this.lastLogCursorByWs.delete(fullClient.workspaceSlug);
      }
      this.stopTimersIfIdle();
    };
  }

  broadcastIncident(
    workspaceId: string,
    action: "opened" | "acknowledged" | "resolved",
    incident: Incident
  ): void {
    for (const client of this.clients.values()) {
      if (client.workspaceId === workspaceId) {
        this.writeEvent(client, "incident", { action, incident });
      }
    }
  }

  private writeEvent(client: SseClient, event: string, data: unknown): void {
    if (client.reply.writableEnded || client.reply.destroyed) {
      this.clients.delete(client.id);
      return;
    }
    try {
      client.reply.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    } catch {
      this.clients.delete(client.id);
    }
  }

  private broadcastHeartbeat(): void {
    const payload = { ts: new Date().toISOString() };
    for (const client of this.clients.values()) {
      this.writeEvent(client, "heartbeat", payload);
    }
  }

  private async pollAndBroadcastMetrics(): Promise<void> {
    if (this.clients.size === 0) return;

    // Group clients by shared query key to poll Prometheus once per scope
    const groups = new Map<string, SseClient[]>();
    for (const client of this.clients.values()) {
      const key = `${client.workspaceSlug}|${client.environment}|${client.range}|${client.service ?? ""}|${client.region ?? ""}`;
      const list = groups.get(key) ?? [];
      list.push(client);
      groups.set(key, list);
    }

    for (const list of groups.values()) {
      const sample = list[0];
      if (!sample) continue;
      const scope = {
        workspaceSlug: sample.workspaceSlug,
        environment: sample.environment,
        service: sample.service,
        region: sample.region,
      };
      const rangeSec = TIME_RANGE_SECONDS[sample.range];
      try {
        const [p50, p95, p99, rps, errRatio] = await Promise.all([
          promInstantQuery(buildLatencyPercentilePromql(scope, 0.5, rangeSec)),
          promInstantQuery(buildLatencyPercentilePromql(scope, 0.95, rangeSec)),
          promInstantQuery(buildLatencyPercentilePromql(scope, 0.99, rangeSec)),
          promInstantQuery(buildRequestRatePromql(scope)),
          promInstantQuery(buildErrorRatioPromql(scope)),
        ]);

        const nowSec = Math.floor(Date.now() / 1000);
        const val = (arr: typeof p50): number | null => {
          const raw = arr[0]?.value?.[1];
          if (raw === undefined) return null;
          const n = Number(raw);
          return Number.isFinite(n) ? Number(n.toFixed(4)) : null;
        };

        const payload = {
          ts: new Date().toISOString(),
          range: sample.range,
          points: [
            { metric: "p50_ms", timestamp: nowSec, value: val(p50) },
            { metric: "p95_ms", timestamp: nowSec, value: val(p95) },
            { metric: "p99_ms", timestamp: nowSec, value: val(p99) },
            { metric: "rps", timestamp: nowSec, value: val(rps) },
            { metric: "error_rate", timestamp: nowSec, value: val(errRatio) },
          ],
        };

        for (const client of list) {
          this.writeEvent(client, "metrics", payload);
        }
      } catch {
        // Degraded mode: keep SSE alive; REST endpoints and Pipeline Health report Prometheus down
      }
    }
  }

  private async pollAndBroadcastLogs(): Promise<void> {
    if (this.clients.size === 0) return;

    const workspaces = new Set<string>();
    for (const c of this.clients.values()) workspaces.add(c.workspaceSlug);

    for (const wsSlug of workspaces) {
      const endNs = BigInt(Date.now()) * 1_000_000n;
      const lastCursor =
        this.lastLogCursorByWs.get(wsSlug) ?? endNs - 10_000_000_000n;
      const startNs = lastCursor > OVERLAP_NS ? lastCursor - OVERLAP_NS : 0n;

      try {
        const logql = buildTenantLogql({ workspaceSlug: wsSlug });
        const entries = await lokiRangeQuery(
          logql,
          startNs.toString(),
          endNs.toString(),
          150,
          "FORWARD",
          env.LOKI_TENANT_ID
        );

        let maxNs = lastCursor;
        for (const entry of entries) {
          let entryNs: bigint;
          try {
            entryNs = BigInt(entry.ts_ns);
          } catch {
            continue;
          }
          if (entryNs > maxNs) maxNs = entryNs;

          for (const client of this.clients.values()) {
            if (client.workspaceSlug !== wsSlug) continue;
            if (client.environment !== entry.environment) continue;
            if (client.service && client.service !== entry.service) continue;
            if (client.region && client.region !== entry.region) continue;
            if (client.severity && client.severity !== entry.severity) continue;
            if (client.seenEventIds.has(entry.event_id)) continue;

            client.seenEventIds.add(entry.event_id);
            if (client.seenEventIds.size > SEEN_MAX) {
              const first = client.seenEventIds.values().next().value;
              if (first !== undefined) client.seenEventIds.delete(first);
            }
            client.logBuffer.push(entry);
          }
        }
        this.lastLogCursorByWs.set(wsSlug, maxNs);

        // Flush per-client ring buffers
        for (const client of this.clients.values()) {
          if (client.workspaceSlug !== wsSlug) continue;
          const { items, dropped } = client.logBuffer.drain();
          if (dropped > 0) {
            this.writeEvent(client, "dropped", { stream: "logs", count: dropped });
          }
          if (items.length > 0) {
            this.writeEvent(client, "logs", { logs: items, cursor_ns: maxNs.toString() });
          }
        }
      } catch {
        // Loki down -> metrics & incidents remain unaffected
      }
    }
  }

  async buildPipelineHealth(): Promise<PipelineHealth> {
    const [drops, activeFaults, pgOk, promOk, lokiOk, scrapeLag] = await Promise.all([
      fetchCollectorDropCounters(),
      fetchActiveFaults(),
      pool.query("SELECT 1").then(() => true).catch(() => false),
      fetch(`${env.PROMETHEUS_URL}/-/ready`, { signal: AbortSignal.timeout(1200) })
        .then((r) => r.ok)
        .catch(() => false),
      fetch(`${env.LOKI_URL}/ready`, { signal: AbortSignal.timeout(1200) })
        .then((r) => r.ok)
        .catch(() => false),
      promInstantQuery("time() - max(timestamp(http_server_requests_total))")
        .then((res) => {
          const v = Number(res[0]?.value?.[1]);
          return Number.isFinite(v) && v >= 0 ? Number(v.toFixed(1)) : null;
        })
        .catch(() => null),
    ]);

    const status =
      pgOk && promOk && lokiOk && this.evaluatorStats.status !== "eval_error"
        ? "healthy"
        : "degraded";

    return {
      status,
      collectorDroppedMetrics: drops.droppedMetrics,
      collectorDroppedLogs: drops.droppedLogs,
      prometheusReachable: promOk,
      lokiReachable: lokiOk,
      postgresReachable: pgOk,
      scrapeLagSeconds: scrapeLag,
      activeSseClients: this.clients.size,
      evaluatorLastTickMs: this.evaluatorStats.lastTickMs,
      evaluatorStatus: this.evaluatorStats.status,
      activeFaults,
      checkedAt: new Date().toISOString(),
    };
  }

  private async broadcastPipelineHealth(): Promise<void> {
    if (this.clients.size === 0) return;
    const health = await this.buildPipelineHealth();
    for (const client of this.clients.values()) {
      this.writeEvent(client, "pipeline", health);
    }
  }
}

export const streamHub = new StreamHub();
