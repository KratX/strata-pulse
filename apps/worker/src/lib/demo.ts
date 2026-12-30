import { and, count, eq } from "drizzle-orm";
import { LATENCY_HISTOGRAM_BUCKETS_SEC, type Environment, type Region } from "@stratapulse/contracts";
import type { WorkerDb } from "../db.js";
import { alertRules, incidents, probeResults, probes, services, workspaces } from "../db.js";
import type { WorkerEnv } from "../env.js";
import { grafanaLokiPush } from "./grafana.js";
import { redactLogBody } from "./redact.js";

export interface DemoServiceSpec {
  name: string;
  slug: string;
  environment: Environment;
  region: Region;
  tags: string[];
  baseLatencyMs: number;
  baseRps: number;
  baseErrPct: number;
  blipRate: number;
}

export const DEMO_INTERNAL_HOST = "demo.stratapulse.internal";

export const DEMO_SERVICE_SPECS: DemoServiceSpec[] = [
  {
    name: "Edge API Gateway",
    slug: "api-gateway",
    environment: "prod",
    region: "us-east",
    tags: ["edge", "tier-0"],
    baseLatencyMs: 42,
    baseRps: 185,
    baseErrPct: 0.18,
    blipRate: 0.02,
  },
  {
    name: "Auth Service",
    slug: "auth-service",
    environment: "prod",
    region: "us-west",
    tags: ["auth", "tier-0"],
    baseLatencyMs: 68,
    baseRps: 94,
    baseErrPct: 0.25,
    blipRate: 0.03,
  },
  {
    name: "Checkout API",
    slug: "checkout-api",
    environment: "prod",
    region: "eu-central",
    tags: ["payments", "tier-1"],
    baseLatencyMs: 124,
    baseRps: 56,
    baseErrPct: 0.85,
    blipRate: 0.09,
  },
  {
    name: "Billing Worker",
    slug: "billing-worker",
    environment: "prod",
    region: "ap-south",
    tags: ["async", "tier-1"],
    baseLatencyMs: 158,
    baseRps: 28,
    baseErrPct: 0.35,
    blipRate: 0.04,
  },
];

function pseudoRand(seed: number): number {
  // Deterministic avalanche hash (well-distributed unlike raw Math.sin)
  let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 0x1_0000_0000;
}

export function isSyntheticDemoEndpoint(endpoint: string): boolean {
  return endpoint.includes(DEMO_INTERNAL_HOST);
}

export function synthesizeDemoPoint(
  tSec: number,
  region?: Region,
  serviceSlug?: string
): { p50: number; p95: number; p99: number; rps: number; errorRate: number } {
  const active = DEMO_SERVICE_SPECS.filter((s) => {
    if (serviceSlug && s.slug !== serviceSlug) return false;
    if (region && s.region !== region) return false;
    return true;
  });
  const specs = active.length > 0 ? active : DEMO_SERVICE_SPECS;

  const totalRps = specs.reduce((acc, s) => acc + s.baseRps, 0);
  const avgLat = specs.reduce((acc, s) => acc + s.baseLatencyMs, 0) / specs.length;
  const avgErr = specs.reduce((acc, s) => acc + s.baseErrPct, 0) / specs.length;

  const wave = 1 + 0.14 * Math.sin(tSec / 180) + 0.05 * Math.cos(tSec / 53);
  const spike = Math.exp(-Math.pow(((tSec % 900) - 420) / 70, 2));
  // Smooth continuous jitter (no sudden ±12% cliff jumps between 15s buckets)
  const noise = 0.03 * Math.sin(tSec / 23) + 0.02 * Math.cos(tSec / 11);

  const p50 = Number(Math.max(12, avgLat * (0.72 + 0.18 * spike + noise * 0.5) * wave).toFixed(2));
  const p95 = Number(Math.max(p50 * 1.4, avgLat * (1.85 + 0.95 * spike + noise)).toFixed(2));
  const p99 = Number(Math.max(p95 * 1.25, avgLat * (2.65 + 1.4 * spike + noise * 1.2)).toFixed(2));
  const rps = Number(Math.max(1, totalRps * (0.9 + 0.22 * Math.sin(tSec / 240) + noise * 0.4)).toFixed(2));
  const errPct = Math.max(0.02, avgErr * (0.85 + 1.6 * spike + Math.abs(noise)));
  const errorRate = Number((errPct / 100).toFixed(5));

  return { p50, p95, p99, rps, errorRate };
}

export function generateDemoMetricsSeries(opts: {
  rangeSec: number;
  stepSec: number;
  endSec: number;
  region?: Region;
  service?: string;
}) {
  const startSec = opts.endSec - opts.rangeSec;
  const step = Math.max(15, opts.stepSec);
  const p50: Array<{ t: number; v: number }> = [];
  const p95: Array<{ t: number; v: number }> = [];
  const p99: Array<{ t: number; v: number }> = [];
  const rps: Array<{ t: number; v: number }> = [];
  const errorRate: Array<{ t: number; v: number }> = [];

  for (let t = Math.ceil(startSec / step) * step; t <= opts.endSec; t += step) {
    const pt = synthesizeDemoPoint(t, opts.region, opts.service);
    p50.push({ t, v: pt.p50 });
    p95.push({ t, v: pt.p95 });
    p99.push({ t, v: pt.p99 });
    rps.push({ t, v: pt.rps });
    errorRate.push({ t, v: pt.errorRate });
  }

  // Synthesize realistic non-cumulative latency distribution matching the current p50/p95
  const latest = p50[p50.length - 1]?.v ?? 60;
  const scale = Math.max(1, rps[rps.length - 1]?.v ?? 120) * Math.min(30, opts.rangeSec / 60);
  const weights = [0.02, 0.04, 0.14, 0.28, 0.26, 0.14, 0.06, 0.03, 0.02, 0.008, 0.002];
  const centerShift = latest > 110 ? 2 : latest > 75 ? 1 : 0;

  const histogram = [
    ...LATENCY_HISTOGRAM_BUCKETS_SEC.map((b) => ({
      label: b < 1 ? `${Math.round(b * 1000)}ms` : `${b}s`,
      le: String(b),
      count: 0,
    })),
    { label: ">5s", le: "+Inf", count: 0 },
  ];

  const bucketSeed = Math.floor(opts.endSec / 15);
  for (let i = 0; i < histogram.length; i += 1) {
    const wIdx = Math.max(0, Math.min(weights.length - 1, i - centerShift));
    const jitter = 0.92 + pseudoRand(bucketSeed + i * 7) * 0.16;
    histogram[i]!.count = Math.max(0, Math.round(scale * weights[wIdx]! * jitter));
  }

  return { p50, p95, p99, rps, errorRate, histogram };
}

function buildDemoCheck(spec: DemoServiceSpec, tsMs: number) {
  const minuteBucket = Math.floor(tsMs / 60_000);
  const r = pseudoRand(minuteBucket * 31 + spec.baseLatencyMs);
  const isFailure = r < spec.blipRate;
  const isSlow = !isFailure && r < spec.blipRate * 2.5;
  const wave = 1 + 0.14 * Math.sin(tsMs / 180_000);
  const durationMs = Math.round(
    isFailure
      ? spec.baseLatencyMs * 3.8 + r * 600
      : isSlow
        ? spec.baseLatencyMs * 2.1 + r * 140
        : spec.baseLatencyMs * wave * (0.82 + r * 0.36)
  );
  const statusCode = isFailure ? (spec.slug === "checkout-api" ? 503 : 504) : 200;
  return {
    ok: !isFailure,
    statusCode,
    durationMs: Math.max(12, durationMs),
    errorMessage: isFailure ? `Expected HTTP 200, got ${statusCode}` : null,
  };
}

/**
 * Ensures the `demo` workspace has realistic services, probes, alert rules,
 * sample incidents, historical sparkline checks, and live Loki logs.
 * Never touches non-demo user workspaces.
 */
export async function seedAndTickDemoTelemetry(
  db: WorkerDb,
  env: WorkerEnv,
  now: Date
): Promise<{ ok: boolean; seededServices: number; pushedLogs: number }> {
  const demoWs = (
    await db.select().from(workspaces).where(eq(workspaces.isDemo, true)).limit(1)
  )[0];
  if (!demoWs) return { ok: false, seededServices: 0, pushedLogs: 0 };

  // 1. Ensure 4 demo services exist
  const existingSvcs = await db
    .select()
    .from(services)
    .where(eq(services.workspaceId, demoWs.id));
  const svcBySlug = new Map(existingSvcs.map((s) => [s.slug, s]));

  for (const spec of DEMO_SERVICE_SPECS) {
    if (svcBySlug.has(spec.slug)) continue;
    const [created] = await db
      .insert(services)
      .values({
        workspaceId: demoWs.id,
        name: spec.name,
        slug: spec.slug,
        environment: spec.environment,
        tags: spec.tags,
      })
      .onConflictDoNothing()
      .returning();
    if (created) svcBySlug.set(created.slug, created);
  }

  // Re-fetch in case of concurrent insert
  const allDemoSvcs = await db
    .select()
    .from(services)
    .where(eq(services.workspaceId, demoWs.id));
  for (const s of allDemoSvcs) svcBySlug.set(s.slug, s);

  // 2. Ensure 4 synthetic regional demo probes exist
  const existingProbes = await db
    .select()
    .from(probes)
    .where(eq(probes.workspaceId, demoWs.id));
  const probeByServiceId = new Map(existingProbes.map((p) => [p.serviceId, p]));

  for (const spec of DEMO_SERVICE_SPECS) {
    const svc = svcBySlug.get(spec.slug);
    if (!svc || probeByServiceId.has(svc.id)) continue;
    const [created] = await db
      .insert(probes)
      .values({
        workspaceId: demoWs.id,
        serviceId: svc.id,
        region: spec.region,
        endpoint: `https://${DEMO_INTERNAL_HOST}/${spec.slug}/health`,
        method: "GET",
        intervalSeconds: 60,
        timeoutMs: 1500,
        expectedStatus: 200,
        enabled: true,
      })
      .returning();
    if (created) probeByServiceId.set(svc.id, created);
  }

  // 3. Ensure 2 alert rules & 2 sample incidents (1 open warning, 1 resolved historical)
  const existingRuleCnt =
    (
      await db
        .select({ value: count() })
        .from(alertRules)
        .where(eq(alertRules.workspaceId, demoWs.id))
    )[0]?.value ?? 0;

  let checkoutRuleId: string | null = null;
  const checkoutSvc = svcBySlug.get("checkout-api");
  const gwSvc = svcBySlug.get("api-gateway");

  if (existingRuleCnt === 0 && checkoutSvc && gwSvc) {
    const [r1] = await db
      .insert(alertRules)
      .values({
        workspaceId: demoWs.id,
        serviceId: checkoutSvc.id,
        name: "Checkout API p95 latency > 220ms",
        metric: "p95_latency_ms",
        aggregation: "histogram_quantile",
        operator: "gt",
        threshold: 220,
        windowSeconds: 300,
        forDurationSeconds: 60,
        resolveForDurationSeconds: 120,
        severity: "warning",
        enabled: true,
        state: "firing",
        lastEvalStatus: "ok",
        lastEvaluatedAt: now,
      })
      .returning();
    checkoutRuleId = r1?.id ?? null;

    await db.insert(alertRules).values({
      workspaceId: demoWs.id,
      serviceId: gwSvc.id,
      name: "Edge Gateway availability < 99%",
      metric: "probe_availability",
      aggregation: "avg_over_time",
      operator: "lt",
      threshold: 0.99,
      windowSeconds: 300,
      forDurationSeconds: 30,
      resolveForDurationSeconds: 60,
      severity: "critical",
      enabled: true,
      state: "ok",
      lastEvalStatus: "ok",
      lastEvaluatedAt: now,
    });
  }

  const existingIncCnt =
    (
      await db
        .select({ value: count() })
        .from(incidents)
        .where(eq(incidents.workspaceId, demoWs.id))
    )[0]?.value ?? 0;

  if (existingIncCnt === 0 && checkoutSvc && gwSvc) {
    const startedOpen = new Date(now.getTime() - 18 * 60_000);
    const startedResolved = new Date(now.getTime() - 140 * 60_000);
    const endedResolved = new Date(now.getTime() - 122 * 60_000);
    await db
      .insert(incidents)
      .values([
        {
          workspaceId: demoWs.id,
          serviceId: checkoutSvc.id,
          alertRuleId: checkoutRuleId,
          ruleSnapshotJson: {
            ruleName: "Checkout API p95 latency > 220ms",
            metric: "p95_latency_ms",
            threshold: 220,
            observed: 268.4,
            source: "demo-seed",
          },
          region: "eu-central",
          dedupKey: "demo:checkout-api:eu-central:p95",
          severity: "warning",
          status: "open",
          summary: "Checkout API [eu-central]: elevated p95 latency (268 ms > 220 ms)",
          startedAt: startedOpen,
          lastSeenAt: now,
        },
        {
          workspaceId: demoWs.id,
          serviceId: gwSvc.id,
          alertRuleId: null,
          ruleSnapshotJson: {
            ruleName: "Edge Gateway availability < 99%",
            metric: "probe_availability",
            threshold: 0.99,
            observed: 0.96,
            source: "demo-seed",
          },
          region: "us-east",
          dedupKey: "demo:api-gateway:us-east:resolved-1",
          severity: "critical",
          status: "resolved",
          summary: "Edge API Gateway [us-east]: brief 504 spike resolved",
          startedAt: startedResolved,
          lastSeenAt: endedResolved,
          resolvedAt: endedResolved,
        },
      ])
      .onConflictDoNothing();
  }

  // 4. Insert live probe_results (backfill 24 historical minutes on first run)
  const existingResultCnt =
    (
      await db
        .select({ value: count() })
        .from(probeResults)
        .where(eq(probeResults.workspaceId, demoWs.id))
    )[0]?.value ?? 0;

  const resultRows: Array<typeof probeResults.$inferInsert> = [];
  const minutesToWrite = existingResultCnt < 12 ? 24 : 1;

  for (let m = minutesToWrite - 1; m >= 0; m -= 1) {
    const checkDate = new Date(now.getTime() - m * 60_000);
    for (const spec of DEMO_SERVICE_SPECS) {
      const svc = svcBySlug.get(spec.slug);
      const prb = svc ? probeByServiceId.get(svc.id) : undefined;
      if (!svc || !prb) continue;
      const sample = buildDemoCheck(spec, checkDate.getTime());
      resultRows.push({
        workspaceId: demoWs.id,
        serviceId: svc.id,
        probeId: prb.id,
        region: spec.region,
        ok: sample.ok,
        statusCode: sample.statusCode,
        durationMs: sample.durationMs,
        errorMessage: sample.errorMessage,
        checkedAt: checkDate,
      });
    }
  }

  if (resultRows.length > 0) {
    await db.insert(probeResults).values(resultRows).catch(() => {});
  }

  // 5. Push realistic structured JSON logs to Grafana Cloud Loki for `demo`
  const logStreams: Array<{ stream: Record<string, string>; values: Array<[string, string]> }> = [];
  const nowMs = now.getTime();
  const sampleMessages: Record<string, Array<{ sev: "info" | "warn" | "error"; msg: string; status: number }>> = {
    "api-gateway": [
      { sev: "info", msg: "GET /v1/health forwarded cleanly", status: 200 },
      { sev: "info", msg: "POST /v1/orders routed to checkout-api", status: 200 },
      { sev: "warn", msg: "Edge cache miss triggered origin fetch", status: 200 },
    ],
    "auth-service": [
      { sev: "info", msg: "Session token verified (HMAC ok)", status: 200 },
      { sev: "warn", msg: "Rate limit nearing threshold for client bucket", status: 429 },
    ],
    "checkout-api": [
      { sev: "warn", msg: "Payment gateway handshake slower than baseline", status: 200 },
      { sev: "error", msg: "Upstream payment provider returned 503", status: 503 },
    ],
    "billing-worker": [
      { sev: "info", msg: "Processed scheduled invoice sync batch", status: 200 },
    ],
  };

  for (let i = 0; i < DEMO_SERVICE_SPECS.length; i += 1) {
    const spec = DEMO_SERVICE_SPECS[i]!;
    const pool = sampleMessages[spec.slug] ?? sampleMessages["api-gateway"]!;
    const pick = pool[(Math.floor(nowMs / 60_000) + i) % pool.length]!;
    const tsMs = nowMs - i * 2500;
    const tsNs = (BigInt(tsMs) * 1_000_000n).toString();
    const rawBody = JSON.stringify({
      ts: new Date(tsMs).toISOString(),
      event_id: `evt_demo_${Math.floor(tsMs / 1000)}_${i}`,
      msg: pick.msg,
      status: pick.status,
      duration_ms: buildDemoCheck(spec, tsMs).durationMs,
      request_id: `req_${crypto.randomUUID().slice(0, 8)}`,
      source: "demo-generator",
      ...(i === 1 ? { authorization: "Bearer demo_secret_redacted_before_store" } : {}),
    });

    logStreams.push({
      stream: {
        workspace_id: demoWs.slug,
        service: spec.slug,
        environment: spec.environment,
        region: spec.region,
        severity: pick.sev,
      },
      values: [[tsNs, redactLogBody(rawBody)]],
    });
  }

  let pushedLogs = 0;
  if (logStreams.length > 0) {
    const ok = await grafanaLokiPush(env, logStreams).catch(() => false);
    if (ok) pushedLogs = logStreams.length;
  }

  return { ok: true, seededServices: svcBySlug.size, pushedLogs };
}
