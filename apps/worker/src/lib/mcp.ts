import { and, desc, eq, gt, inArray } from "drizzle-orm";
import { z } from "zod";
import {
  EnvironmentSchema,
  IncidentStatusSchema,
  LATENCY_HISTOGRAM_BUCKETS_SEC,
  RegionSchema,
  SeveritySchema,
  TIME_RANGE_SECONDS,
  TimeRangeSchema,
  calculatePromqlStepSeconds,
} from "@stratapulse/contracts";
import type { WorkerEnv } from "../env.js";
import type { WorkerDb } from "../db.js";
import {
  alertRules,
  alertSilences,
  auditEvents,
  incidents,
  probeResults,
  probes,
  services,
} from "../db.js";
import {
  generateDemoMetricsSeries,
  isSyntheticDemoEndpoint,
} from "./demo.js";
import {
  grafanaCheckReachable,
  grafanaLokiQuery,
  grafanaPromQuery,
  grafanaPromRangeQuery,
} from "./grafana.js";
import { logqlForTenant, selector } from "./queries.js";
import { validateProbeUrlEdge } from "./ssrf.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SERVICE_SLUG_RE = /^[a-z0-9-]{1,64}$/;

export const MCP_PROTOCOL_VERSION = "2025-03-26";

export interface McpTenant {
  workspaceId: string;
  workspaceSlug: string;
  workspaceName: string;
  isDemo: boolean;
  apiKeyId: string;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    openWorldHint?: boolean;
  };
  inputSchema: Record<string, unknown>;
}

export const MCP_TOOLS: McpToolDefinition[] = [
  {
    name: "get_workspace_status",
    description:
      "Get an overall health summary for this StrataPulse workspace, including active incidents, service statuses, and Prometheus/Loki reachability.",
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "list_services",
    description:
      "List all monitored services in this workspace with their status, 24h availability, active incident count, and latest check latency.",
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "list_probes",
    description:
      "List all regional HTTP/HTTPS uptime probes in this workspace along with their latest check result and recent history.",
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "get_latency_metrics",
    description:
      "Query p50/p95/p99 latency time series and an 11-bucket latency histogram for this workspace.",
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        env: { type: "string", enum: ["prod", "staging"], default: "prod" },
        range: { type: "string", enum: ["15m", "1h", "6h", "24h"], default: "15m" },
        region: { type: "string", enum: ["us-east", "us-west", "eu-central", "ap-south"] },
        service: { type: "string", description: "Service slug (e.g. api-gateway)" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_throughput_metrics",
    description:
      "Query request throughput (req/s) and 5xx error rate time series for this workspace.",
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        env: { type: "string", enum: ["prod", "staging"], default: "prod" },
        range: { type: "string", enum: ["15m", "1h", "6h", "24h"], default: "15m" },
        region: { type: "string", enum: ["us-east", "us-west", "eu-central", "ap-south"] },
        service: { type: "string", description: "Service slug (e.g. api-gateway)" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "query_logs",
    description:
      "Query redacted structured JSON logs from Loki for this workspace. Supports filtering by env, range, service, region, severity, and substring search.",
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        env: { type: "string", enum: ["prod", "staging"], default: "prod" },
        range: { type: "string", enum: ["15m", "1h", "6h", "24h"], default: "15m" },
        region: { type: "string", enum: ["us-east", "us-west", "eu-central", "ap-south"] },
        service: { type: "string", description: "Service slug (e.g. api-gateway)" },
        severity: { type: "string", enum: ["debug", "info", "warn", "error"] },
        q: { type: "string", description: "Optional substring search inside log messages" },
        limit: { type: "integer", minimum: 1, maximum: 200, default: 50 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "list_incidents",
    description:
      "List incidents in this workspace, optionally filtered by status (open, acknowledged, resolved).",
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "string", enum: ["open", "acknowledged", "resolved"] },
        limit: { type: "integer", minimum: 1, maximum: 100, default: 25 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "list_alert_rules",
    description:
      "List configured alert rules, their thresholds, current FSM state (ok/pending/firing/resolving), and last evaluation status.",
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "list_silences",
    description: "List active maintenance windows (alert silences) in this workspace.",
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "run_probe_now",
    description:
      "Execute an immediate SSRF-guarded HTTP/HTTPS check for a probe ID in this workspace and record the result.",
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        probeId: { type: "string", description: "UUID of the probe to run" },
      },
      required: ["probeId"],
      additionalProperties: false,
    },
  },
  {
    name: "acknowledge_incident",
    description: "Acknowledge an open incident in this workspace.",
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        incidentId: { type: "string", description: "UUID of the open incident to acknowledge" },
      },
      required: ["incidentId"],
      additionalProperties: false,
    },
  },
  {
    name: "create_silence",
    description:
      "Create a maintenance window (alert silence) that mutes webhook notifications for a service or the whole workspace.",
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        serviceId: { type: "string", description: "Optional service UUID (omit to silence all services)" },
        reason: { type: "string", minLength: 2, maxLength: 160, default: "Scheduled maintenance" },
        durationMinutes: { type: "integer", minimum: 5, maximum: 10080, default: 60 },
      },
      additionalProperties: false,
    },
  },
];

const MetricsArgsSchema = z.object({
  env: EnvironmentSchema.default("prod"),
  range: TimeRangeSchema.default("15m"),
  region: RegionSchema.optional(),
  service: z.string().regex(SERVICE_SLUG_RE).optional(),
});

const LogsArgsSchema = MetricsArgsSchema.extend({
  severity: SeveritySchema.optional(),
  q: z.string().max(200).optional(),
  limit: z.number().int().min(1).max(200).default(50),
});

const IncidentsArgsSchema = z.object({
  status: IncidentStatusSchema.optional(),
  limit: z.number().int().min(1).max(100).default(25),
});

const RunProbeArgsSchema = z.object({
  probeId: z.string().regex(UUID_RE, "probeId must be a valid UUID"),
});

const AckIncidentArgsSchema = z.object({
  incidentId: z.string().regex(UUID_RE, "incidentId must be a valid UUID"),
});

const CreateSilenceArgsSchema = z.object({
  serviceId: z.string().regex(UUID_RE, "serviceId must be a valid UUID").optional(),
  reason: z.string().trim().min(2).max(160).default("Scheduled maintenance"),
  durationMinutes: z.number().int().min(5).max(7 * 24 * 60).default(60),
});

async function loadServicesSummary(db: WorkerDb, workspaceId: string) {
  const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const [svcRows, activeInc] = await Promise.all([
    db.select().from(services).where(eq(services.workspaceId, workspaceId)),
    db
      .select()
      .from(incidents)
      .where(and(eq(incidents.workspaceId, workspaceId), inArray(incidents.status, ["open", "acknowledged"]))),
  ]);

  const perService = await Promise.all(
    svcRows.map(async (s) => {
      const rows = await db
        .select()
        .from(probeResults)
        .where(
          and(
            eq(probeResults.workspaceId, workspaceId),
            eq(probeResults.serviceId, s.id),
            gt(probeResults.checkedAt, since24h)
          )
        )
        .orderBy(desc(probeResults.checkedAt))
        .limit(48)
        .catch(() => [] as Array<typeof probeResults.$inferSelect>);
      return [s.id, rows] as const;
    })
  );
  const bySvc = new Map(perService);

  return svcRows.map((s) => {
    const incCount = activeInc.filter((i) => i.serviceId === s.id).length;
    const rows = bySvc.get(s.id) ?? [];
    const availability =
      rows.length > 0 ? Number((rows.filter((r) => r.ok).length / rows.length).toFixed(4)) : null;
    const latest = rows[0] ?? null;
    const status =
      incCount > 0
        ? "firing"
        : availability !== null
          ? availability < 0.99
            ? "degraded"
            : "healthy"
          : "no_data";
    return {
      id: s.id,
      name: s.name,
      slug: s.slug,
      environment: s.environment,
      tags: s.tags,
      status,
      activeIncidents: incCount,
      availability,
      lastLatencyMs: latest?.durationMs ?? null,
      lastCheckedAt: latest?.checkedAt.toISOString() ?? null,
    };
  });
}

export async function executeMcpTool(
  db: WorkerDb,
  env: WorkerEnv,
  tenant: McpTenant,
  name: string,
  rawArgs: unknown
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; error: string }> {
  const args = rawArgs && typeof rawArgs === "object" ? rawArgs : {};

  switch (name) {
    case "get_workspace_status": {
      const [serviceList, activeIncidents, graf] = await Promise.all([
        loadServicesSummary(db, tenant.workspaceId),
        db
          .select({
            id: incidents.id,
            severity: incidents.severity,
            status: incidents.status,
            summary: incidents.summary,
            startedAt: incidents.startedAt,
          })
          .from(incidents)
          .where(
            and(
              eq(incidents.workspaceId, tenant.workspaceId),
              inArray(incidents.status, ["open", "acknowledged"])
            )
          )
          .orderBy(desc(incidents.startedAt))
          .limit(20),
        grafanaCheckReachable(env),
      ]);
      const hasCritical = activeIncidents.some((i) => i.severity === "critical");
      const hasWarning = activeIncidents.some((i) => i.severity === "warning");
      const hasOutage = serviceList.some((s) => s.availability !== null && s.availability < 0.9);
      const hasDegraded = serviceList.some((s) => s.status === "degraded" || s.status === "firing");
      const overall =
        hasCritical || hasOutage ? "major_outage" : hasWarning || hasDegraded ? "degraded" : "operational";
      return {
        ok: true,
        data: {
          workspace: { name: tenant.workspaceName, slug: tenant.workspaceSlug, isDemo: tenant.isDemo },
          overall,
          services: serviceList,
          activeIncidents: activeIncidents.map((i) => ({
            ...i,
            startedAt: i.startedAt.toISOString(),
          })),
          pipeline: {
            postgres: "up",
            prometheus: graf.prometheus ? "up" : "down",
            loki: graf.loki ? "up" : "down",
          },
          checkedAt: new Date().toISOString(),
        },
      };
    }

    case "list_services": {
      const list = await loadServicesSummary(db, tenant.workspaceId);
      return { ok: true, data: { services: list } };
    }

    case "list_probes": {
      const probeRows = await db.select().from(probes).where(eq(probes.workspaceId, tenant.workspaceId));
      const perProbe = await Promise.all(
        probeRows.map(async (p) => {
          const rows = await db
            .select()
            .from(probeResults)
            .where(and(eq(probeResults.workspaceId, tenant.workspaceId), eq(probeResults.probeId, p.id)))
            .orderBy(desc(probeResults.checkedAt))
            .limit(10)
            .catch(() => [] as Array<typeof probeResults.$inferSelect>);
          return [p.id, rows] as const;
        })
      );
      const byProbe = new Map(perProbe);
      return {
        ok: true,
        data: {
          probes: probeRows.map((p) => {
            const rows = byProbe.get(p.id) ?? [];
            const latest = rows[0] ?? null;
            return {
              id: p.id,
              serviceId: p.serviceId,
              region: p.region,
              endpoint: p.endpoint,
              method: p.method,
              intervalSeconds: p.intervalSeconds,
              timeoutMs: p.timeoutMs,
              expectedStatus: p.expectedStatus,
              enabled: p.enabled,
              lastCheck: latest
                ? {
                    ok: latest.ok,
                    statusCode: latest.statusCode,
                    durationMs: latest.durationMs,
                    errorMessage: latest.errorMessage,
                    checkedAt: latest.checkedAt.toISOString(),
                  }
                : null,
              recentPassRate:
                rows.length > 0 ? Number((rows.filter((r) => r.ok).length / rows.length).toFixed(4)) : null,
            };
          }),
        },
      };
    }

    case "get_latency_metrics": {
      const parsed = MetricsArgsSchema.safeParse(args);
      if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid arguments" };
      const { env: environment, range, region, service } = parsed.data;
      const rangeSec = TIME_RANGE_SECONDS[range];
      const stepSec = calculatePromqlStepSeconds(rangeSec, { minStepSeconds: 15, targetPoints: 120 });
      const endSec = Math.floor(Date.now() / 1000);
      const startSec = endSec - rangeSec;
      const sel = selector({ workspace_id: tenant.workspaceSlug, environment, region, service });
      const mapVals = (arr: Array<{ values: Array<[number, string]> }>) =>
        (arr[0]?.values ?? []).map(([t, s]) => ({
          t,
          v: Number.isFinite(Number(s)) ? Number(Number(s).toFixed(3)) : null,
        }));

      try {
        const [p50, p95, p99, hist] = await Promise.all([
          grafanaPromRangeQuery(env, `histogram_quantile(0.50, sum by (le) (rate(http_server_request_duration_seconds_bucket${sel}[5m]))) * 1000`, startSec, endSec, stepSec),
          grafanaPromRangeQuery(env, `histogram_quantile(0.95, sum by (le) (rate(http_server_request_duration_seconds_bucket${sel}[5m]))) * 1000`, startSec, endSec, stepSec),
          grafanaPromRangeQuery(env, `histogram_quantile(0.99, sum by (le) (rate(http_server_request_duration_seconds_bucket${sel}[5m]))) * 1000`, startSec, endSec, stepSec),
          grafanaPromQuery(env, `sum by (le) (increase(http_server_request_duration_seconds_bucket${sel}[${rangeSec}s]))`).catch(() => []),
        ]);
        if (p50.length === 0 && tenant.isDemo && environment === "prod") {
          const synth = generateDemoMetricsSeries({ rangeSec, stepSec, endSec, region, service });
          return {
            ok: true,
            data: {
              status: "ok",
              source: "demo-synthetic",
              range,
              stepSeconds: stepSec,
              latest: {
                p50_ms: synth.p50[synth.p50.length - 1]?.v ?? null,
                p95_ms: synth.p95[synth.p95.length - 1]?.v ?? null,
                p99_ms: synth.p99[synth.p99.length - 1]?.v ?? null,
              },
              series: { p50: synth.p50.slice(-30), p95: synth.p95.slice(-30), p99: synth.p99.slice(-30) },
              histogram: synth.histogram,
            },
          };
        }
        const cumByLe = new Map<string, number>();
        for (const row of hist) {
          const le = row.metric.le;
          const val = Number(row.value?.[1]);
          if (le !== undefined && Number.isFinite(val)) cumByLe.set(le, val);
        }
        let prev = 0;
        const histogram = LATENCY_HISTOGRAM_BUCKETS_SEC.map((b) => {
          const key = String(b);
          const cum = cumByLe.get(key) ?? prev;
          const delta = Math.max(0, Math.round(cum - prev));
          prev = Math.max(prev, cum);
          return { label: b < 1 ? `${Math.round(b * 1000)}ms` : `${b}s`, le: key, count: delta };
        });
        const inf = cumByLe.get("+Inf") ?? prev;
        histogram.push({ label: ">5s", le: "+Inf", count: Math.max(0, Math.round(inf - prev)) });
        const s50 = mapVals(p50);
        const s95 = mapVals(p95);
        const s99 = mapVals(p99);
        return {
          ok: true,
          data: {
            status: s50.length === 0 ? "no_data" : "ok",
            source: "live",
            range,
            stepSeconds: stepSec,
            latest: {
              p50_ms: s50[s50.length - 1]?.v ?? null,
              p95_ms: s95[s95.length - 1]?.v ?? null,
              p99_ms: s99[s99.length - 1]?.v ?? null,
            },
            series: { p50: s50.slice(-30), p95: s95.slice(-30), p99: s99.slice(-30) },
            histogram,
          },
        };
      } catch (err) {
        if (tenant.isDemo && environment === "prod") {
          const synth = generateDemoMetricsSeries({ rangeSec, stepSec, endSec, region, service });
          return {
            ok: true,
            data: {
              status: "ok",
              source: "demo-synthetic",
              range,
              stepSeconds: stepSec,
              latest: {
                p50_ms: synth.p50[synth.p50.length - 1]?.v ?? null,
                p95_ms: synth.p95[synth.p95.length - 1]?.v ?? null,
                p99_ms: synth.p99[synth.p99.length - 1]?.v ?? null,
              },
              series: { p50: synth.p50.slice(-30), p95: synth.p95.slice(-30), p99: synth.p99.slice(-30) },
              histogram: synth.histogram,
            },
          };
        }
        return { ok: false, error: err instanceof Error ? err.message : "Prometheus unavailable" };
      }
    }

    case "get_throughput_metrics": {
      const parsed = MetricsArgsSchema.safeParse(args);
      if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid arguments" };
      const { env: environment, range, region, service } = parsed.data;
      const rangeSec = TIME_RANGE_SECONDS[range];
      const stepSec = calculatePromqlStepSeconds(rangeSec, { minStepSeconds: 15, targetPoints: 120 });
      const endSec = Math.floor(Date.now() / 1000);
      const startSec = endSec - rangeSec;
      const sel = selector({ workspace_id: tenant.workspaceSlug, environment, region, service });
      const errSel = selector({ workspace_id: tenant.workspaceSlug, environment, region, service, status_class: "5xx" });
      const mapVals = (arr: Array<{ values: Array<[number, string]> }>) =>
        (arr[0]?.values ?? []).map(([t, s]) => ({
          t,
          v: Number.isFinite(Number(s)) ? Number(Number(s).toFixed(4)) : null,
        }));

      try {
        const [rps, errRate] = await Promise.all([
          grafanaPromRangeQuery(env, `sum(rate(http_server_requests_total${sel}[1m]))`, startSec, endSec, stepSec),
          grafanaPromRangeQuery(env, `(sum(rate(http_server_requests_total${errSel}[1m])) or vector(0)) / clamp_min(sum(rate(http_server_requests_total${sel}[1m])), 0.001)`, startSec, endSec, stepSec),
        ]);
        if (rps.length === 0 && tenant.isDemo && environment === "prod") {
          const synth = generateDemoMetricsSeries({ rangeSec, stepSec, endSec, region, service });
          return {
            ok: true,
            data: {
              status: "ok",
              source: "demo-synthetic",
              range,
              stepSeconds: stepSec,
              latest: {
                rps: synth.rps[synth.rps.length - 1]?.v ?? null,
                error_rate: synth.errorRate[synth.errorRate.length - 1]?.v ?? null,
              },
              series: { rps: synth.rps.slice(-30), errorRate: synth.errorRate.slice(-30) },
            },
          };
        }
        const sRps = mapVals(rps);
        const sErr = mapVals(errRate);
        return {
          ok: true,
          data: {
            status: sRps.length === 0 ? "no_data" : "ok",
            source: "live",
            range,
            stepSeconds: stepSec,
            latest: {
              rps: sRps[sRps.length - 1]?.v ?? null,
              error_rate: sErr[sErr.length - 1]?.v ?? null,
            },
            series: { rps: sRps.slice(-30), errorRate: sErr.slice(-30) },
          },
        };
      } catch (err) {
        if (tenant.isDemo && environment === "prod") {
          const synth = generateDemoMetricsSeries({ rangeSec, stepSec, endSec, region, service });
          return {
            ok: true,
            data: {
              status: "ok",
              source: "demo-synthetic",
              range,
              stepSeconds: stepSec,
              latest: {
                rps: synth.rps[synth.rps.length - 1]?.v ?? null,
                error_rate: synth.errorRate[synth.errorRate.length - 1]?.v ?? null,
              },
              series: { rps: synth.rps.slice(-30), errorRate: synth.errorRate.slice(-30) },
            },
          };
        }
        return { ok: false, error: err instanceof Error ? err.message : "Prometheus unavailable" };
      }
    }

    case "query_logs": {
      const parsed = LogsArgsSchema.safeParse(args);
      if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid arguments" };
      const { env: environment, range, region, service, severity, q, limit } = parsed.data;
      const toMs = Date.now();
      const fromMs = toMs - TIME_RANGE_SECONDS[range] * 1000;
      const startNs = (BigInt(fromMs) * 1_000_000n).toString();
      const endNs = (BigInt(toMs) * 1_000_000n).toString();
      const logql = logqlForTenant({
        workspaceSlug: tenant.workspaceSlug,
        environment,
        service,
        region,
        severity,
        search: q,
      });
      try {
        const logs = await grafanaLokiQuery(env, logql, startNs, endNs, limit);
        return {
          ok: true,
          data: { status: logs.length === 0 ? "no_data" : "ok", count: logs.length, logs },
        };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : "Loki unavailable" };
      }
    }

    case "list_incidents": {
      const parsed = IncidentsArgsSchema.safeParse(args);
      if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid arguments" };
      const rows = await db
        .select()
        .from(incidents)
        .where(
          parsed.data.status
            ? and(eq(incidents.workspaceId, tenant.workspaceId), eq(incidents.status, parsed.data.status))
            : eq(incidents.workspaceId, tenant.workspaceId)
        )
        .orderBy(desc(incidents.startedAt))
        .limit(parsed.data.limit);
      return {
        ok: true,
        data: {
          incidents: rows.map((i) => ({
            id: i.id,
            serviceId: i.serviceId,
            region: i.region,
            severity: i.severity,
            status: i.status,
            summary: i.summary,
            startedAt: i.startedAt.toISOString(),
            acknowledgedAt: i.acknowledgedAt ? i.acknowledgedAt.toISOString() : null,
            resolvedAt: i.resolvedAt ? i.resolvedAt.toISOString() : null,
          })),
        },
      };
    }

    case "list_alert_rules": {
      const rows = await db
        .select()
        .from(alertRules)
        .where(eq(alertRules.workspaceId, tenant.workspaceId))
        .orderBy(desc(alertRules.createdAt));
      return {
        ok: true,
        data: {
          rules: rows.map((r) => ({
            id: r.id,
            serviceId: r.serviceId,
            name: r.name,
            metric: r.metric,
            operator: r.operator,
            threshold: r.threshold,
            windowSeconds: r.windowSeconds,
            severity: r.severity,
            enabled: r.enabled,
            state: r.state,
            lastEvalStatus: r.lastEvalStatus,
            lastEvaluatedAt: r.lastEvaluatedAt ? r.lastEvaluatedAt.toISOString() : null,
          })),
        },
      };
    }

    case "list_silences": {
      const rows = await db
        .select({
          id: alertSilences.id,
          serviceId: alertSilences.serviceId,
          serviceName: services.name,
          reason: alertSilences.reason,
          startsAt: alertSilences.startsAt,
          endsAt: alertSilences.endsAt,
        })
        .from(alertSilences)
        .leftJoin(services, eq(alertSilences.serviceId, services.id))
        .where(and(eq(alertSilences.workspaceId, tenant.workspaceId), gt(alertSilences.endsAt, new Date())))
        .orderBy(desc(alertSilences.endsAt))
        .limit(50)
        .catch(() => []);
      return {
        ok: true,
        data: {
          silences: rows.map((s) => ({
            ...s,
            startsAt: s.startsAt.toISOString(),
            endsAt: s.endsAt.toISOString(),
          })),
        },
      };
    }

    case "run_probe_now": {
      const parsed = RunProbeArgsSchema.safeParse(args);
      if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid probeId" };
      const probe = (
        await db
          .select()
          .from(probes)
          .where(and(eq(probes.id, parsed.data.probeId), eq(probes.workspaceId, tenant.workspaceId)))
          .limit(1)
      )[0];
      if (!probe) return { ok: false, error: "Probe not found in this workspace." };

      const checkedAt = new Date();
      if (isSyntheticDemoEndpoint(probe.endpoint)) {
        const durationMs = 45 + Math.floor(Math.random() * 65);
        await db
          .insert(probeResults)
          .values({
            workspaceId: probe.workspaceId,
            serviceId: probe.serviceId,
            probeId: probe.id,
            region: probe.region,
            ok: true,
            statusCode: 200,
            durationMs,
            errorMessage: null,
            checkedAt,
          })
          .catch(() => {});
        return {
          ok: true,
          data: {
            probeId: probe.id,
            ok: true,
            statusCode: 200,
            durationMs,
            errorMessage: null,
            simulated: true,
            checkedAt: checkedAt.toISOString(),
          },
        };
      }

      const ssrf = validateProbeUrlEdge(probe.endpoint);
      let ok = false;
      let statusCode = 0;
      let durationMs = 0;
      let errorMessage: string | null = null;
      if (!ssrf.ok) {
        errorMessage = `Blocked by SSRF policy: ${ssrf.reason}`;
      } else {
        const t0 = performance.now();
        try {
          const res = await fetch(probe.endpoint, {
            method: probe.method,
            redirect: "manual",
            signal: AbortSignal.timeout(Math.min(5000, probe.timeoutMs)),
            headers: { "User-Agent": "StrataPulse-EdgeProber/1.0" },
          });
          durationMs = Math.max(0, Math.round(performance.now() - t0));
          statusCode = res.status;
          ok = res.status === probe.expectedStatus;
          if (!ok) errorMessage = `Expected HTTP ${probe.expectedStatus}, got ${res.status}`;
          await res.body?.cancel().catch(() => {});
        } catch (err) {
          durationMs = Math.max(0, Math.round(performance.now() - t0));
          errorMessage = err instanceof Error ? err.message : "Probe request failed";
        }
      }

      await db
        .insert(probeResults)
        .values({
          workspaceId: probe.workspaceId,
          serviceId: probe.serviceId,
          probeId: probe.id,
          region: probe.region,
          ok,
          statusCode,
          durationMs,
          errorMessage,
          checkedAt,
        })
        .catch(() => {});

      return {
        ok: true,
        data: { probeId: probe.id, ok, statusCode, durationMs, errorMessage, checkedAt: checkedAt.toISOString() },
      };
    }

    case "acknowledge_incident": {
      const parsed = AckIncidentArgsSchema.safeParse(args);
      if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid incidentId" };
      const now = new Date();
      const [updated] = await db
        .update(incidents)
        .set({ status: "acknowledged", acknowledgedAt: now })
        .where(
          and(
            eq(incidents.id, parsed.data.incidentId),
            eq(incidents.workspaceId, tenant.workspaceId),
            eq(incidents.status, "open")
          )
        )
        .returning();
      if (!updated) return { ok: false, error: "Open incident not found in this workspace." };
      await db
        .insert(auditEvents)
        .values({
          workspaceId: tenant.workspaceId,
          actorType: "system",
          actorUserId: null,
          action: "incident.acknowledged",
          resourceType: "incident",
          resourceId: updated.id,
          metadataJson: { source: "mcp", apiKeyId: tenant.apiKeyId },
        })
        .catch(() => {});
      return {
        ok: true,
        data: {
          incident: {
            id: updated.id,
            status: updated.status,
            summary: updated.summary,
            acknowledgedAt: updated.acknowledgedAt?.toISOString() ?? now.toISOString(),
          },
        },
      };
    }

    case "create_silence": {
      const parsed = CreateSilenceArgsSchema.safeParse(args);
      if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid arguments" };
      if (parsed.data.serviceId) {
        const svc = (
          await db
            .select({ id: services.id })
            .from(services)
            .where(and(eq(services.id, parsed.data.serviceId), eq(services.workspaceId, tenant.workspaceId)))
            .limit(1)
        )[0];
        if (!svc) return { ok: false, error: "Service not found in this workspace." };
      }
      const startsAt = new Date();
      const endsAt = new Date(startsAt.getTime() + parsed.data.durationMinutes * 60_000);
      const [created] = await db
        .insert(alertSilences)
        .values({
          workspaceId: tenant.workspaceId,
          serviceId: parsed.data.serviceId ?? null,
          reason: parsed.data.reason,
          startsAt,
          endsAt,
          createdBy: null,
        })
        .returning();
      if (!created) return { ok: false, error: "Could not create maintenance window." };
      await db
        .insert(auditEvents)
        .values({
          workspaceId: tenant.workspaceId,
          actorType: "system",
          actorUserId: null,
          action: "silence.created",
          resourceType: "silence",
          resourceId: created.id,
          metadataJson: { source: "mcp", apiKeyId: tenant.apiKeyId, durationMinutes: parsed.data.durationMinutes },
        })
        .catch(() => {});
      return {
        ok: true,
        data: {
          silence: {
            id: created.id,
            serviceId: created.serviceId,
            reason: created.reason,
            startsAt: created.startsAt.toISOString(),
            endsAt: created.endsAt.toISOString(),
          },
        },
      };
    }

    default:
      return { ok: false, error: `Unknown tool: ${name}` };
  }
}

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export async function handleMcpRpcMessage(
  db: WorkerDb,
  env: WorkerEnv,
  tenant: McpTenant,
  msg: JsonRpcRequest
): Promise<Record<string, unknown> | null> {
  if (!msg || typeof msg !== "object" || Array.isArray(msg)) {
    return { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid JSON-RPC 2.0 request" } };
  }
  const id = msg.id ?? null;
  const method = typeof msg.method === "string" ? msg.method : "";
  const isNotification = msg.id === undefined || method.startsWith("notifications/");

  if (msg.jsonrpc !== "2.0" || !method) {
    if (isNotification) return null;
    return { jsonrpc: "2.0", id, error: { code: -32600, message: "Invalid JSON-RPC 2.0 request" } };
  }

  if (method === "notifications/initialized" || method.startsWith("notifications/")) {
    return null;
  }

  if (method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  if (method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "stratapulse-mcp", version: "0.1.0" },
        instructions:
          "Query services, regional probes, latency/throughput metrics, redacted logs, incidents, alert rules, and silences for this StrataPulse workspace, or trigger run_probe_now, acknowledge_incident, and create_silence.",
      },
    };
  }

  if (method === "tools/list") {
    return { jsonrpc: "2.0", id, result: { tools: MCP_TOOLS } };
  }

  if (method === "tools/call") {
    const toolName = typeof msg.params?.name === "string" ? msg.params.name : "";
    if (!toolName) {
      return { jsonrpc: "2.0", id, error: { code: -32602, message: "Missing params.name" } };
    }
    const result = await executeMcpTool(db, env, tenant, toolName, msg.params?.arguments);
    if (!result.ok) {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: result.error }],
          isError: true,
        },
      };
    }
    return {
      jsonrpc: "2.0",
      id,
      result: {
        content: [{ type: "text", text: JSON.stringify(result.data, null, 2) }],
        structuredContent: result.data,
        isError: false,
      },
    };
  }

  return { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } };
}
