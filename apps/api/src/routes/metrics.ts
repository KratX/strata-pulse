import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  EnvironmentSchema,
  LATENCY_HISTOGRAM_BUCKETS_SEC,
  RegionSchema,
  TIME_RANGE_SECONDS,
  TimeRangeSchema,
  calculatePromqlStepSeconds,
} from "@stratapulse/contracts";
import { queryCache } from "../lib/cache.js";
import {
  buildErrorRatioPromql,
  buildLatencyHistogramSnapshotPromql,
  buildLatencyPercentilePromql,
  buildProbeAvailabilityPromql,
  buildRequestRatePromql,
} from "../lib/query-builders.js";
import { promInstantQuery, promRangeQuery } from "../lib/telemetry-clients.js";
import { requireAuth } from "../middleware/auth.js";

const MetricsQuerySchema = z.object({
  env: EnvironmentSchema.default("prod"),
  range: TimeRangeSchema.default("15m"),
  region: RegionSchema.optional(),
  service: z.string().max(64).regex(/^[a-z0-9-]*$/).optional(),
});

function parseSeries(
  raw: Array<{ values: Array<[number, string]> }>
): Array<{ t: number; v: number | null }> {
  const first = raw[0];
  if (!first) return [];
  return first.values.map(([t, s]) => {
    const n = Number(s);
    return { t, v: Number.isFinite(n) ? Number(n.toFixed(4)) : null };
  });
}

export async function metricsRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/metrics/latency", { preHandler: [requireAuth] }, async (request, reply) => {
    const user = request.sessionUser!;
    const parsed = MetricsQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: "validation_error", issues: parsed.error.issues });
    }

    const { env: environment, range, region, service } = parsed.data;
    const rangeSec = TIME_RANGE_SECONDS[range];
    const stepSec = calculatePromqlStepSeconds(rangeSec, { minStepSeconds: 5, targetPoints: 600 });
    const endSec = Math.floor(Date.now() / 1000);
    const startSec = endSec - rangeSec;
    const bucketKey = Math.floor(endSec / 5);
    const cacheKey = `lat|${user.workspaceSlug}|${environment}|${range}|${region ?? ""}|${service ?? ""}|${bucketKey}`;

    try {
      return await queryCache.getOrLoad(cacheKey, 3000, async () => {
        const scope = {
          workspaceSlug: user.workspaceSlug,
          environment,
          region,
          service: service || undefined,
        };
        const [p50, p95, p99, hist] = await Promise.all([
          promRangeQuery(buildLatencyPercentilePromql(scope, 0.5, rangeSec), startSec, endSec, stepSec),
          promRangeQuery(buildLatencyPercentilePromql(scope, 0.95, rangeSec), startSec, endSec, stepSec),
          promRangeQuery(buildLatencyPercentilePromql(scope, 0.99, rangeSec), startSec, endSec, stepSec),
          promInstantQuery(buildLatencyHistogramSnapshotPromql(scope, rangeSec)),
        ]);

        // Convert cumulative Prometheus histogram buckets to non-cumulative bar counts
        const cumulative = new Map<string, number>();
        for (const s of hist) {
          const le = s.metric.le;
          const v = Number(s.value[1]);
          if (le && Number.isFinite(v)) cumulative.set(le, Math.max(0, v));
        }

        const buckets: Array<{ label: string; le: string; count: number }> = [];
        let prev = 0;
        for (const bound of LATENCY_HISTOGRAM_BUCKETS_SEC) {
          const key = String(bound);
          const cum = cumulative.get(key) ?? prev;
          const count = Math.max(0, Math.round(cum - prev));
          prev = Math.max(prev, cum);
          buckets.push({
            label: bound < 1 ? `${Math.round(bound * 1000)}ms` : `${bound}s`,
            le: key,
            count,
          });
        }
        const inf = cumulative.get("+Inf") ?? prev;
        buckets.push({
          label: ">5s",
          le: "+Inf",
          count: Math.max(0, Math.round(inf - prev)),
        });

        return {
          status: p50.length === 0 ? "no_data" : "ok",
          range,
          stepSeconds: stepSec,
          series: {
            p50: parseSeries(p50),
            p95: parseSeries(p95),
            p99: parseSeries(p99),
          },
          histogram: buckets,
          fetchedAt: new Date().toISOString(),
        };
      });
    } catch {
      return reply.code(503).send({
        status: "unavailable",
        message: "Metrics store unavailable",
      });
    }
  });

  app.get("/api/metrics/throughput", { preHandler: [requireAuth] }, async (request, reply) => {
    const user = request.sessionUser!;
    const parsed = MetricsQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: "validation_error", issues: parsed.error.issues });
    }

    const { env: environment, range, region, service } = parsed.data;
    const rangeSec = TIME_RANGE_SECONDS[range];
    const stepSec = calculatePromqlStepSeconds(rangeSec, { minStepSeconds: 5, targetPoints: 600 });
    const endSec = Math.floor(Date.now() / 1000);
    const startSec = endSec - rangeSec;
    const bucketKey = Math.floor(endSec / 5);
    const cacheKey = `thr|${user.workspaceSlug}|${environment}|${range}|${region ?? ""}|${service ?? ""}|${bucketKey}`;

    try {
      return await queryCache.getOrLoad(cacheKey, 3000, async () => {
        const scope = {
          workspaceSlug: user.workspaceSlug,
          environment,
          region,
          service: service || undefined,
        };
        const [rps, errRatio] = await Promise.all([
          promRangeQuery(buildRequestRatePromql(scope), startSec, endSec, stepSec),
          promRangeQuery(buildErrorRatioPromql(scope), startSec, endSec, stepSec),
        ]);

        return {
          status: rps.length === 0 ? "no_data" : "ok",
          range,
          stepSeconds: stepSec,
          series: {
            rps: parseSeries(rps),
            errorRate: parseSeries(errRatio),
          },
          fetchedAt: new Date().toISOString(),
        };
      });
    } catch {
      return reply.code(503).send({
        status: "unavailable",
        message: "Metrics store unavailable",
      });
    }
  });

  app.get("/api/metrics/availability", { preHandler: [requireAuth] }, async (request, reply) => {
    const user = request.sessionUser!;
    const parsed = MetricsQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: "validation_error", issues: parsed.error.issues });
    }
    const { env: environment, range, region, service } = parsed.data;
    const rangeSec = TIME_RANGE_SECONDS[range];
    try {
      const vec = await promInstantQuery(
        `avg by (region) (${buildProbeAvailabilityPromql(
          { workspaceSlug: user.workspaceSlug, environment, region, service: service || undefined },
          rangeSec
        )})`
      );
      if (vec.length === 0) {
        return { status: "no_data", range, overall: null, byRegion: [] };
      }
      const byRegion = vec.map((s) => ({
        region: s.metric.region ?? "unknown",
        availability: Number(Number(s.value[1]).toFixed(4)),
      }));
      const overall =
        byRegion.reduce((acc, r) => acc + r.availability, 0) / byRegion.length;
      return {
        status: "ok",
        range,
        overall: Number(overall.toFixed(4)),
        byRegion,
        fetchedAt: new Date().toISOString(),
      };
    } catch {
      return reply.code(503).send({ status: "unavailable", message: "Metrics store unavailable" });
    }
  });
}
