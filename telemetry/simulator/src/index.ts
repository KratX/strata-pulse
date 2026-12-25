import crypto from "node:crypto";
import {
  LATENCY_HISTOGRAM_BUCKETS_SEC,
  REGIONS,
  type Region,
  type Severity,
} from "@stratapulse/contracts";

/** Deterministic PRNG (Mulberry32) so benchmarks and demo screenshots are reproducible. */
function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const OTEL_HTTP_ENDPOINT = process.env.OTEL_HTTP_ENDPOINT ?? "http://127.0.0.1:4318";
const SIM_SEED = Number(process.env.SIM_SEED ?? 42);
const WORKSPACE_ID = process.env.WORKSPACE_SLUG ?? "demo";
const ENVIRONMENT = "prod";
const TICK_MS = Number(process.env.SIM_TICK_MS ?? 2000);
const LOG_RATE_PER_TICK = Number(process.env.SIM_LOGS_PER_TICK ?? 12);
const FAULT_STATUS_URL = process.env.TARGET_CONTROL_URL ?? "http://127.0.0.1:4400/control/faults";

const SERVICES = [
  { slug: "api-gateway", baseRps: 140, baseLatencyMs: 42, baseErrRate: 0.008 },
  { slug: "auth-service", baseRps: 65, baseLatencyMs: 28, baseErrRate: 0.004 },
  { slug: "billing-worker", baseRps: 30, baseLatencyMs: 95, baseErrRate: 0.012 },
  { slug: "ingest-pipeline", baseRps: 110, baseLatencyMs: 55, baseErrRate: 0.006 },
] as const;

const REGION_FACTOR: Record<Region, number> = {
  "us-east": 0.9,
  "us-west": 1.05,
  "eu-central": 1.15,
  "ap-south": 1.35,
};

type OtlpAttr = { key: string; value: { stringValue?: string; intValue?: string; doubleValue?: number } };

function strAttr(key: string, value: string): OtlpAttr {
  return { key, value: { stringValue: value } };
}

function nowNano(): string {
  return `${BigInt(Date.now()) * 1_000_000n}`;
}

interface CounterState {
  counts: Map<string, number>;
  histograms: Map<string, { count: number; sum: number; bucketCounts: number[] }>;
}

const state: CounterState = {
  counts: new Map(),
  histograms: new Map(),
};
const startTimeNano = nowNano();
const rng = createRng(SIM_SEED);

function sampleLatencySec(meanMs: number): number {
  // Log-normal-ish tail so p50/p95/p99 spread realistically
  const u = Math.max(0.0001, rng());
  const tail = rng() < 0.04 ? 2.5 + rng() * 4.5 : 1;
  const ms = meanMs * (0.45 + Math.pow(-Math.log(u), 0.85) * 0.75) * tail;
  return Math.max(0.002, Math.min(4.9, ms / 1000));
}

function recordHistogram(key: string, sampleSec: number): void {
  let entry = state.histograms.get(key);
  if (!entry) {
    entry = {
      count: 0,
      sum: 0,
      bucketCounts: new Array(LATENCY_HISTOGRAM_BUCKETS_SEC.length + 1).fill(0),
    };
    state.histograms.set(key, entry);
  }
  entry.count += 1;
  entry.sum += sampleSec;
  let placed = false;
  for (let i = 0; i < LATENCY_HISTOGRAM_BUCKETS_SEC.length; i += 1) {
    const bound = LATENCY_HISTOGRAM_BUCKETS_SEC[i];
    if (bound !== undefined && sampleSec <= bound) {
      entry.bucketCounts[i] = (entry.bucketCounts[i] ?? 0) + 1;
      placed = true;
      break;
    }
  }
  if (!placed) {
    const last = LATENCY_HISTOGRAM_BUCKETS_SEC.length;
    entry.bucketCounts[last] = (entry.bucketCounts[last] ?? 0) + 1;
  }
}

interface ActiveFault {
  region: Region;
  mode: "timeout" | "error_503" | "latency_spike";
  expiresAt: string;
}

async function fetchActiveFaults(): Promise<Map<Region, ActiveFault>> {
  const map = new Map<Region, ActiveFault>();
  try {
    const res = await fetch(FAULT_STATUS_URL, { signal: AbortSignal.timeout(500) });
    if (!res.ok) return map;
    const data = (await res.json()) as { faults?: ActiveFault[] };
    for (const f of data.faults ?? []) {
      map.set(f.region, f);
    }
  } catch {
    // Prober control plane optional if simulator runs standalone
  }
  return map;
}

async function emitMetricsAndLogs(): Promise<void> {
  const activeFaults = await fetchActiveFaults();
  const timeUnixNano = nowNano();
  const tickSec = TICK_MS / 1000;
  const wave = 1 + 0.18 * Math.sin(Date.now() / 45_000);

  const counterPoints: Array<{
    attributes: OtlpAttr[];
    startTimeUnixNano: string;
    timeUnixNano: string;
    asInt: string;
  }> = [];

  const histogramPoints: Array<{
    attributes: OtlpAttr[];
    startTimeUnixNano: string;
    timeUnixNano: string;
    count: string;
    sum: number;
    bucketCounts: string[];
    explicitBounds: number[];
  }> = [];

  const logRecords: Array<{
    timeUnixNano: string;
    severityNumber: number;
    severityText: string;
    body: { stringValue: string };
    attributes: OtlpAttr[];
  }> = [];

  for (const svc of SERVICES) {
    for (const region of REGIONS) {
      const fault = activeFaults.get(region);
      const rFactor = REGION_FACTOR[region];
      const errBoost =
        fault?.mode === "error_503"
          ? 0.35
          : fault?.mode === "timeout"
            ? 0.28
            : 0;
      const latBoost =
        fault?.mode === "latency_spike"
          ? 6.5
          : fault?.mode === "timeout"
            ? 4.0
            : 1.0;

      const reqs = Math.max(
        1,
        Math.round((svc.baseRps / REGIONS.length) * tickSec * wave * (0.85 + rng() * 0.3))
      );
      const errCount = Math.round(reqs * Math.min(0.95, svc.baseErrRate + errBoost) * (0.6 + rng() * 0.8));
      const clientErrCount = Math.round(reqs * 0.015 * rng());
      const okCount = Math.max(0, reqs - errCount - clientErrCount);

      const classes: Array<[string, number]> = [
        ["2xx", okCount],
        ["4xx", clientErrCount],
        ["5xx", errCount],
      ];

      for (const [statusClass, inc] of classes) {
        if (inc <= 0) continue;
        const cKey = `${svc.slug}|${region}|${statusClass}`;
        const nextTotal = (state.counts.get(cKey) ?? 0) + inc;
        state.counts.set(cKey, nextTotal);

        counterPoints.push({
          attributes: [
            strAttr("workspace_id", WORKSPACE_ID),
            strAttr("service", svc.slug),
            strAttr("environment", ENVIRONMENT),
            strAttr("region", region),
            strAttr("status_class", statusClass),
          ],
          startTimeUnixNano: startTimeNano,
          timeUnixNano,
          asInt: String(nextTotal),
        });
      }

      // Sample latencies into cumulative histogram
      const hKey = `${svc.slug}|${region}`;
      const samplesToDraw = Math.min(20, Math.max(4, Math.round(reqs / 4)));
      for (let s = 0; s < samplesToDraw; s += 1) {
        recordHistogram(hKey, sampleLatencySec(svc.baseLatencyMs * rFactor * latBoost));
      }
      const h = state.histograms.get(hKey)!;
      histogramPoints.push({
        attributes: [
          strAttr("workspace_id", WORKSPACE_ID),
          strAttr("service", svc.slug),
          strAttr("environment", ENVIRONMENT),
          strAttr("region", region),
          strAttr("status_class", errCount > 0 ? "5xx" : "2xx"),
        ],
        startTimeUnixNano: startTimeNano,
        timeUnixNano,
        count: String(h.count),
        sum: Number(h.sum.toFixed(6)),
        bucketCounts: h.bucketCounts.map((c) => String(c)),
        explicitBounds: [...LATENCY_HISTOGRAM_BUCKETS_SEC],
      });
    }
  }

  // Generate structured JSON logs (including occasional synthetic secret headers to prove OTTL redaction!)
  for (let i = 0; i < LOG_RATE_PER_TICK; i += 1) {
    const svc = SERVICES[Math.floor(rng() * SERVICES.length)]!;
    const region = REGIONS[Math.floor(rng() * REGIONS.length)]!;
    const fault = activeFaults.get(region);
    const roll = rng();
    let severity: Severity = "info";
    let status = 200;
    let msg = "Request completed";

    if (fault && roll < 0.45) {
      severity = "error";
      status = fault.mode === "timeout" ? 504 : fault.mode === "error_503" ? 503 : 200;
      msg =
        fault.mode === "timeout"
          ? "Upstream regional timeout exceeded 1500ms"
          : fault.mode === "error_503"
            ? "Upstream returned 503 Service Unavailable"
            : "Severe latency spike detected on regional pool";
    } else if (roll < 0.06) {
      severity = "error";
      status = 502;
      msg = "Upstream connection reset during keep-alive";
    } else if (roll < 0.16) {
      severity = "warn";
      status = 429;
      msg = "Rate limiter nearing workspace burst ceiling";
    } else if (roll < 0.25) {
      severity = "debug";
      msg = "Cache hit on dynamic query key";
    }

    const eventId = `evt_${crypto.randomBytes(6).toString("hex")}`;
    const requestId = `req_${crypto.randomBytes(4).toString("hex")}`;
    const includeSyntheticSecret = i === 0 && svc.slug === "auth-service";

    const jsonBody: Record<string, unknown> = {
      ts: new Date().toISOString(),
      event_id: eventId,
      msg,
      request_id: requestId,
      duration_ms: Math.round(
        svc.baseLatencyMs * REGION_FACTOR[region] * (fault ? 4.2 : 1) * (0.7 + rng() * 0.9)
      ),
      status,
      source: "simulator",
    };

    if (includeSyntheticSecret) {
      // Intentionally emitted as a string header to prove OTel Collector OTTL redacts BEFORE Loki!
      jsonBody.authorization = "Bearer sim_super_secret_token_do_not_persist";
    }

    const sevNum =
      severity === "debug" ? 5 : severity === "info" ? 9 : severity === "warn" ? 13 : 17;

    logRecords.push({
      timeUnixNano,
      severityNumber: sevNum,
      severityText: severity,
      body: { stringValue: JSON.stringify(jsonBody) },
      attributes: [
        strAttr("workspace_id", WORKSPACE_ID),
        strAttr("service", svc.slug),
        strAttr("environment", ENVIRONMENT),
        strAttr("region", region),
        strAttr("severity", severity),
        ...(includeSyntheticSecret
          ? [strAttr("authorization", "Bearer sim_attr_secret_do_not_persist")]
          : []),
      ],
    });
  }

  const metricsPayload = {
    resourceMetrics: [
      {
        resource: {
          attributes: [strAttr("service.name", "stratapulse-simulator")],
        },
        scopeMetrics: [
          {
            scope: { name: "stratapulse.simulator", version: "0.1.0" },
            metrics: [
              {
                name: "http_server_requests_total",
                unit: "1",
                sum: {
                  aggregationTemporality: 2, // CUMULATIVE
                  isMonotonic: true,
                  dataPoints: counterPoints,
                },
              },
              {
                name: "http_server_request_duration_seconds",
                unit: "s",
                histogram: {
                  aggregationTemporality: 2, // CUMULATIVE
                  dataPoints: histogramPoints,
                },
              },
            ],
          },
        ],
      },
    ],
  };

  const logsPayload = {
    resourceLogs: [
      {
        resource: {
          attributes: [
            strAttr("service.name", "stratapulse-simulator"),
            strAttr("workspace_id", WORKSPACE_ID),
            strAttr("environment", ENVIRONMENT),
          ],
        },
        scopeLogs: [
          {
            scope: { name: "stratapulse.simulator", version: "0.1.0" },
            logRecords,
          },
        ],
      },
    ],
  };

  const [mRes, lRes] = await Promise.all([
    fetch(`${OTEL_HTTP_ENDPOINT}/v1/metrics`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(metricsPayload),
      signal: AbortSignal.timeout(3000),
    }),
    fetch(`${OTEL_HTTP_ENDPOINT}/v1/logs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(logsPayload),
      signal: AbortSignal.timeout(3000),
    }),
  ]);

  if (!mRes.ok || !lRes.ok) {
    console.warn(`[simulator] OTLP status metrics=${mRes.status} logs=${lRes.status}`);
  }
}

async function main(): Promise<void> {
  console.log(
    `[simulator] started seed=${SIM_SEED} tick=${TICK_MS}ms otlp=${OTEL_HTTP_ENDPOINT}`
  );
  await emitMetricsAndLogs().catch((e) => console.warn("[simulator] initial tick failed:", e));
  setInterval(() => {
    void emitMetricsAndLogs().catch((e) => console.warn("[simulator] tick failed:", e));
  }, TICK_MS);
}

void main();
