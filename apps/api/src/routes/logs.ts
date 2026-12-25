import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  EnvironmentSchema,
  RegionSchema,
  SeveritySchema,
  TIME_RANGE_SECONDS,
  TimeRangeSchema,
} from "@stratapulse/contracts";
import { env } from "../config.js";
import { queryCache } from "../lib/cache.js";
import { buildTenantLogql } from "../lib/query-builders.js";
import { lokiRangeQuery } from "../lib/telemetry-clients.js";
import { requireAuth } from "../middleware/auth.js";

const LogsQuerySchema = z.object({
  env: EnvironmentSchema.default("prod"),
  range: TimeRangeSchema.default("15m"),
  service: z.string().max(64).regex(/^[a-z0-9-]*$/).optional(),
  region: RegionSchema.optional(),
  severity: SeveritySchema.optional(),
  q: z.string().max(128).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(250).default(100),
  cursor: z.string().regex(/^\d+$/).optional(),
});

export async function logRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/logs", { preHandler: [requireAuth] }, async (request, reply) => {
    const user = request.sessionUser!;
    const parsed = LogsQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: "validation_error", issues: parsed.error.issues });
    }

    const { env: environment, range, service, region, severity, q, from, to, limit, cursor } = parsed.data;
    const rangeMs = TIME_RANGE_SECONDS[range] * 1000;
    const endMs = cursor
      ? Number(BigInt(cursor) / 1_000_000n)
      : to
        ? new Date(to).getTime()
        : Date.now();
    const rawStartMs = from ? new Date(from).getTime() : endMs - rangeMs;
    const startMs = rawStartMs < endMs ? rawStartMs : endMs - rangeMs;

    const endNs = cursor ? (BigInt(cursor) - 1n).toString() : (BigInt(endMs) * 1_000_000n).toString();
    const startNs = (BigInt(Math.max(0, startMs)) * 1_000_000n).toString();

    const logql = buildTenantLogql({
      workspaceSlug: user.workspaceSlug,
      environment,
      service: service || undefined,
      region,
      severity,
      search: q,
    });

    try {
      const bucketKey = Math.floor(endMs / 2000);
      const cacheKey = `logs|${user.workspaceSlug}|${logql}|${limit}|${cursor ?? bucketKey}`;
      return await queryCache.getOrLoad(cacheKey, 2000, async () => {
        const logs = await lokiRangeQuery(
          logql,
          startNs,
          endNs,
          limit,
          "BACKWARD",
          env.LOKI_TENANT_ID
        );
        const nextCursor = logs.length === limit ? logs[logs.length - 1]?.ts_ns ?? null : null;
        return {
          status: logs.length === 0 ? "no_data" : "ok",
          logs,
          nextCursor,
          fetchedAt: new Date().toISOString(),
        };
      });
    } catch {
      return reply.code(503).send({
        status: "unavailable",
        message: "Log store unavailable — metrics unaffected",
        logs: [],
        nextCursor: null,
      });
    }
  });
}
