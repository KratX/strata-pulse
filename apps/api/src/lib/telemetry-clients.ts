import type { Environment, LogEntry, Region, Severity } from "@stratapulse/contracts";
import { env } from "../config.js";

export interface PromVectorSample {
  metric: Record<string, string>;
  value: [number, string];
}

export interface PromMatrixSeries {
  metric: Record<string, string>;
  values: Array<[number, string]>;
}

export async function promInstantQuery(query: string): Promise<PromVectorSample[]> {
  const url = `${env.PROMETHEUS_URL}/api/v1/query?query=${encodeURIComponent(query)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
  if (!res.ok) {
    throw new Error(`Prometheus query HTTP ${res.status}`);
  }
  const json = (await res.json()) as {
    status: string;
    data?: { result?: PromVectorSample[] };
  };
  if (json.status !== "success") {
    throw new Error(`Prometheus query failed: ${json.status}`);
  }
  return json.data?.result ?? [];
}

export async function promRangeQuery(
  query: string,
  startSec: number,
  endSec: number,
  stepSec: number
): Promise<PromMatrixSeries[]> {
  const url =
    `${env.PROMETHEUS_URL}/api/v1/query_range?query=${encodeURIComponent(query)}` +
    `&start=${startSec}&end=${endSec}&step=${stepSec}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
  if (!res.ok) {
    throw new Error(`Prometheus range query HTTP ${res.status}`);
  }
  const json = (await res.json()) as {
    status: string;
    data?: { result?: PromMatrixSeries[] };
  };
  if (json.status !== "success") {
    throw new Error(`Prometheus range query failed: ${json.status}`);
  }
  return json.data?.result ?? [];
}

export interface LokiRawResult {
  stream: Record<string, string>;
  values: Array<[string, string]>;
}

export async function lokiRangeQuery(
  logql: string,
  startNs: string,
  endNs: string,
  limit: number,
  direction: "FORWARD" | "BACKWARD" = "BACKWARD",
  tenantId: string = env.LOKI_TENANT_ID
): Promise<LogEntry[]> {
  const url =
    `${env.LOKI_URL}/loki/api/v1/query_range?query=${encodeURIComponent(logql)}` +
    `&start=${startNs}&end=${endNs}&limit=${limit}&direction=${direction}`;
  const res = await fetch(url, {
    headers: { "X-Scope-OrgID": tenantId },
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) {
    throw new Error(`Loki query HTTP ${res.status}`);
  }
  const json = (await res.json()) as {
    status: string;
    data?: { result?: LokiRawResult[] };
  };
  const entries: LogEntry[] = [];
  for (const s of json.data?.result ?? []) {
    const meta = s.stream;
    for (const [tsNs, line] of s.values) {
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(line) as Record<string, unknown>;
      } catch {
        parsed = { msg: line };
      }

      let nsBig: bigint;
      try {
        nsBig = BigInt(tsNs);
      } catch {
        continue;
      }
      const rawTs = typeof parsed.ts === "string" ? parsed.ts : null;
      const isoTs =
        rawTs ?? new Date(Number(nsBig / 1_000_000n)).toISOString();

      entries.push({
        event_id:
          typeof parsed.event_id === "string"
            ? parsed.event_id
            : `${tsNs}-${line.slice(0, 12)}`,
        ts: isoTs,
        ts_ns: tsNs,
        service: meta.service ?? String(parsed.service ?? "unknown"),
        environment: (meta.environment === "staging" ? "staging" : "prod") as Environment,
        region: (["us-east", "us-west", "eu-central", "ap-south"].includes(meta.region ?? "")
          ? meta.region
          : "us-east") as Region,
        severity: (["debug", "info", "warn", "error"].includes(
          (meta.severity ?? meta.severity_text ?? "info").toLowerCase()
        )
          ? (meta.severity ?? meta.severity_text ?? "info").toLowerCase()
          : "info") as Severity,
        msg: typeof parsed.msg === "string" ? parsed.msg : line,
        request_id: typeof parsed.request_id === "string" ? parsed.request_id : undefined,
        duration_ms: typeof parsed.duration_ms === "number" ? parsed.duration_ms : undefined,
        status: typeof parsed.status === "number" ? parsed.status : undefined,
        probe_id: typeof parsed.probe_id === "string" ? parsed.probe_id : undefined,
        source: typeof parsed.source === "string" ? parsed.source : undefined,
        ...(typeof parsed.authorization === "string"
          ? { authorization: parsed.authorization }
          : {}),
      } as LogEntry);
    }
  }

  entries.sort((a, b) => {
    const ta = BigInt(a.ts_ns);
    const tb = BigInt(b.ts_ns);
    if (ta === tb) return 0;
    return direction === "BACKWARD" ? (tb > ta ? 1 : -1) : ta > tb ? 1 : -1;
  });
  return entries.slice(0, limit);
}

/** Scrapes OTel Collector internal Prometheus metrics (:8888/metrics) for Pipeline Health. */
export async function fetchCollectorDropCounters(): Promise<{
  droppedMetrics: number | null;
  droppedLogs: number | null;
}> {
  try {
    const res = await fetch(env.OTEL_METRICS_URL, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return { droppedMetrics: null, droppedLogs: null };
    const text = await res.text();
    let droppedMetrics = 0;
    let droppedLogs = 0;
    for (const line of text.split("\n")) {
      if (line.startsWith("#")) continue;
      if (line.startsWith("otelcol_processor_dropped_metric_points")) {
        const val = Number(line.trim().split(/\s+/).pop());
        if (Number.isFinite(val)) droppedMetrics += val;
      } else if (line.startsWith("otelcol_processor_dropped_log_records")) {
        const val = Number(line.trim().split(/\s+/).pop());
        if (Number.isFinite(val)) droppedLogs += val;
      }
    }
    return { droppedMetrics, droppedLogs };
  } catch {
    return { droppedMetrics: null, droppedLogs: null };
  }
}

export async function fetchActiveFaults(): Promise<
  Array<{ region: Region; mode: string; expiresAt: string }>
> {
  const base = process.env.PROBER_CONTROL_URL ?? "http://127.0.0.1:4400";
  try {
    const res = await fetch(`${base}/control/faults`, { signal: AbortSignal.timeout(800) });
    if (!res.ok) return [];
    const json = (await res.json()) as {
      faults?: Array<{ region: Region; mode: string; expiresAt: string }>;
    };
    return json.faults ?? [];
  } catch {
    return [];
  }
}

export async function triggerRemoteFault(payload: {
  region: Region;
  mode: "timeout" | "error_503" | "latency_spike" | "clear";
  durationSeconds?: number;
}): Promise<{ ok: boolean; faults: Array<{ region: Region; mode: string; expiresAt: string }> }> {
  const base = process.env.PROBER_CONTROL_URL ?? "http://127.0.0.1:4400";
  const res = await fetch(`${base}/control/fault`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(2000),
  });
  if (!res.ok) {
    throw new Error(`Prober fault control HTTP ${res.status}`);
  }
  return (await res.json()) as {
    ok: boolean;
    faults: Array<{ region: Region; mode: string; expiresAt: string }>;
  };
}
