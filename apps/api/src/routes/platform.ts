import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  DemoFaultRequestSchema,
  StreamQuerySchema,
  TimeRangeSchema,
} from "@stratapulse/contracts";
import { env } from "../config.js";
import { db } from "../db/index.js";
import { auditEvents, dashboardPrefs } from "../db/schema.js";
import { recordAuditEvent } from "../lib/audit.js";
import { triggerRemoteFault } from "../lib/telemetry-clients.js";
import { requireAuth, requireCsrfAndOrigin, requireRole } from "../middleware/auth.js";
import { streamHub } from "../streams/hub.js";

const FAULT_COOLDOWN_MS = 60_000;
const lastFaultTriggerByWs = new Map<string, number>();

const PrefsSchema = z.object({
  layoutJson: z.record(z.unknown()).default({}),
  defaultTimeRange: TimeRangeSchema.default("15m"),
});

export async function platformRoutes(app: FastifyInstance): Promise<void> {
  // Single multiplexed SSE stream per browser tab (avoids HTTP/1.1 6-socket exhaustion)
  app.get("/api/stream", { preHandler: [requireAuth] }, async (request, reply) => {
    const user = request.sessionUser!;
    const parsed = StreamQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: "validation_error", issues: parsed.error.issues });
    }

    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });

    const unregister = streamHub.addClient(
      {
        id: crypto.randomUUID(),
        workspaceId: user.workspaceId,
        workspaceSlug: user.workspaceSlug,
        environment: parsed.data.env,
        range: parsed.data.range,
        region: parsed.data.region,
        service: parsed.data.service || undefined,
        severity: parsed.data.severity,
        reply: raw,
      },
      parsed.data.since_ns
    );

    request.raw.on("close", () => {
      unregister();
    });
  });

  // Self-observability ("Observe the Observer")
  app.get("/api/pipeline/health", { preHandler: [requireAuth] }, async () => {
    return streamHub.buildPipelineHealth();
  });

  app.get(
    "/api/audit-events",
    { preHandler: [requireRole("admin")] },
    async (request, reply) => {
      const user = request.sessionUser!;
      const q = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) }).safeParse(request.query);
      if (!q.success) return reply.code(400).send({ error: "validation_error" });

      const rows = await db
        .select()
        .from(auditEvents)
        .where(eq(auditEvents.workspaceId, user.workspaceId))
        .orderBy(desc(auditEvents.createdAt))
        .limit(q.data.limit);
      return { events: rows };
    }
  );

  app.get("/api/prefs", { preHandler: [requireAuth] }, async (request) => {
    const user = request.sessionUser!;
    const row = (
      await db
        .select()
        .from(dashboardPrefs)
        .where(
          and(
            eq(dashboardPrefs.userId, user.id),
            eq(dashboardPrefs.workspaceId, user.workspaceId)
          )
        )
        .limit(1)
    )[0];
    return {
      prefs: row ?? { layoutJson: {}, defaultTimeRange: "15m" },
    };
  });

  app.put(
    "/api/prefs",
    { preHandler: [requireAuth, requireCsrfAndOrigin] },
    async (request, reply) => {
      const user = request.sessionUser!;
      const parsed = PrefsSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: "validation_error" });

      const now = new Date();
      await db
        .insert(dashboardPrefs)
        .values({
          userId: user.id,
          workspaceId: user.workspaceId,
          layoutJson: parsed.data.layoutJson,
          defaultTimeRange: parsed.data.defaultTimeRange,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [dashboardPrefs.userId, dashboardPrefs.workspaceId],
          set: {
            layoutJson: parsed.data.layoutJson,
            defaultTimeRange: parsed.data.defaultTimeRange,
            updatedAt: now,
          },
        });
      return { ok: true };
    }
  );

  // Demo fault trigger: allowed for admins OR demo sandbox visitors when DEMO_FAULT_ENABLED=true
  // Strictly scoped to demo workspace + 60s server-side cooldown
  app.post(
    "/api/demo/fault",
    { preHandler: [requireAuth, requireCsrfAndOrigin] },
    async (request, reply) => {
      const user = request.sessionUser!;
      const allowed =
        user.role === "admin" || (env.DEMO_FAULT_ENABLED && user.isDemo);
      if (!allowed) {
        return reply.code(403).send({
          error: "forbidden",
          message: "Fault injection requires admin role or enabled demo sandbox",
        });
      }

      const parsed = DemoFaultRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "validation_error", issues: parsed.error.issues });
      }

      // Rate-limit demo visitors to 1 fault per 60s
      if (user.role !== "admin") {
        const last = lastFaultTriggerByWs.get(user.workspaceId) ?? 0;
        const remainingMs = FAULT_COOLDOWN_MS - (Date.now() - last);
        if (remainingMs > 0) {
          return reply.code(429).send({
            error: "rate_limited",
            message: `Demo fault cooldown active (${Math.ceil(remainingMs / 1000)}s remaining)`,
            retryAfterSeconds: Math.ceil(remainingMs / 1000),
          });
        }
      }

      try {
        const result = await triggerRemoteFault(parsed.data);
        lastFaultTriggerByWs.set(user.workspaceId, Date.now());
        await recordAuditEvent({
          workspaceId: user.workspaceId,
          actorType: "user",
          actorUserId: user.id,
          action: "demo.fault_injected",
          resourceType: "region",
          metadata: parsed.data,
        });
        return result;
      } catch {
        return reply.code(503).send({
          error: "prober_unavailable",
          message: "Regional prober control plane is unreachable",
        });
      }
    }
  );
}
