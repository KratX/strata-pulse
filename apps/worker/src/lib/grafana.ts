import type { Environment, LogEntry, Region, Severity } from "@stratapulse/contracts";
import type { WorkerEnv } from "../env.js";

function basicAuth(user: string, token: string): string {
  return `Basic ${btoa(`${user}:${token}`)}`;
}

export async function grafanaPromQuery(env: WorkerEnv, query: string) {
  const base = env.GRAFANA_PROM_URL.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/v1/query?query=${encodeURIComponent(query)}`, {
    headers: { Authorization: basicAuth(env.GRAFANA_PROM_USER, env.GRAFANA_PROM_TOKEN) },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`Grafana Prom query HTTP ${res.status}`);
  const json = (await res.json()) as {
    status: string;
    data?: { result?: Array<{ metric: Record<string, string>; value: [number, string] }> };
  };
  return json.data?.result ?? [];
}

export async function grafanaPromRangeQuery(
  env: WorkerEnv,
  query: string,
  startSec: number,
  endSec: number,
  stepSec: number
) {
  const base = env.GRAFANA_PROM_URL.replace(/\/+$/, "");
  const url = `${base}/api/v1/query_range?query=${encodeURIComponent(query)}&start=${startSec}&end=${endSec}&step=${stepSec}`;
  const res = await fetch(url, {
    headers: { Authorization: basicAuth(env.GRAFANA_PROM_USER, env.GRAFANA_PROM_TOKEN) },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`Grafana Prom range HTTP ${res.status}`);
  const json = (await res.json()) as {
    status: string;
    data?: { result?: Array<{ metric: Record<string, string>; values: Array<[number, string]> }> };
  };
  return json.data?.result ?? [];
}

export async function grafanaLokiQuery(
  env: WorkerEnv,
  logql: string,
  startNs: string,
  endNs: string,
  limit: number
): Promise<LogEntry[]> {
  const base = env.GRAFANA_LOKI_URL.replace(/\/+$/, "");
  const url = `${base}/loki/api/v1/query_range?query=${encodeURIComponent(logql)}&start=${startNs}&end=${endNs}&limit=${limit}&direction=BACKWARD`;
  const res = await fetch(url, {
    headers: { Authorization: basicAuth(env.GRAFANA_LOKI_USER, env.GRAFANA_LOKI_TOKEN) },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`Grafana Loki query HTTP ${res.status}`);
  const json = (await res.json()) as {
    data?: { result?: Array<{ stream: Record<string, string>; values: Array<[string, string]> }> };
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
      const isoTs =
        typeof parsed.ts === "string"
          ? parsed.ts
          : new Date(Number(BigInt(tsNs) / 1_000_000n)).toISOString();
      entries.push({
        event_id: typeof parsed.event_id === "string" ? parsed.event_id : `${tsNs}-${line.slice(0, 12)}`,
        ts: isoTs,
        ts_ns: tsNs,
        service: meta.service ?? String(parsed.service ?? "unknown"),
        environment: (meta.environment === "staging" ? "staging" : "prod") as Environment,
        region: (["us-east", "us-west", "eu-central", "ap-south"].includes(meta.region ?? "")
          ? meta.region
          : "us-east") as Region,
        severity: (["debug", "info", "warn", "error"].includes((meta.severity ?? "info").toLowerCase())
          ? (meta.severity ?? "info").toLowerCase()
          : "info") as Severity,
        msg: typeof parsed.msg === "string" ? parsed.msg : line,
        duration_ms: typeof parsed.duration_ms === "number" ? parsed.duration_ms : undefined,
        status: typeof parsed.status === "number" ? parsed.status : undefined,
        probe_id: typeof parsed.probe_id === "string" ? parsed.probe_id : undefined,
        source: typeof parsed.source === "string" ? parsed.source : undefined,
      });
    }
  }
  entries.sort((a, b) => {
    const ta = BigInt(a.ts_ns);
    const tb = BigInt(b.ts_ns);
    return tb > ta ? 1 : tb < ta ? -1 : 0;
  });
  return entries.slice(0, limit);
}

/** Pushes redacted structured logs directly to Grafana Cloud Loki `/loki/api/v1/push`. */
export async function grafanaLokiPush(
  env: WorkerEnv,
  streams: Array<{ stream: Record<string, string>; values: Array<[string, string]> }>
): Promise<boolean> {
  if (streams.length === 0) return true;
  const base = env.GRAFANA_LOKI_URL.replace(/\/+$/, "");
  const res = await fetch(`${base}/loki/api/v1/push`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: basicAuth(env.GRAFANA_LOKI_USER, env.GRAFANA_LOKI_TOKEN),
    },
    body: JSON.stringify({ streams }),
    signal: AbortSignal.timeout(5000),
  });
  return res.ok;
}

/** Pushes OTLP metrics JSON directly to Grafana Cloud OTLP gateway when configured. */
export async function grafanaOtlpPushMetrics(
  env: WorkerEnv,
  payload: Record<string, unknown>
): Promise<boolean> {
  if (!env.GRAFANA_OTLP_URL || !env.GRAFANA_OTLP_AUTH) return false;
  const base = env.GRAFANA_OTLP_URL.replace(/\/+$/, "");
  const res = await fetch(`${base}/v1/metrics`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Basic ${env.GRAFANA_OTLP_AUTH}`,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(5000),
  });
  return res.ok;
}

export async function grafanaCheckReachable(env: WorkerEnv): Promise<{
  prometheus: boolean;
  loki: boolean;
}> {
  const [prometheus, loki] = await Promise.all([
    grafanaPromQuery(env, "vector(1)").then(() => true).catch(() => false),
    fetch(`${env.GRAFANA_LOKI_URL.replace(/\/+$/, "")}/loki/api/v1/labels`, {
      headers: { Authorization: basicAuth(env.GRAFANA_LOKI_USER, env.GRAFANA_LOKI_TOKEN) },
      signal: AbortSignal.timeout(3000),
    })
      .then((r) => r.ok)
      .catch(() => false),
  ]);
  return { prometheus, loki };
}
