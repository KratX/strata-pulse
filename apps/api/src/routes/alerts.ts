import type { FastifyInstance } from "fastify";
import { and, count, desc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  AlertMetricSchema,
  AlertOperatorSchema,
  AlertSeveritySchema,
  FREE_TIER_QUOTAS,
  IncidentStatusSchema,
  type Incident,
} from "@stratapulse/contracts";
import { db } from "../db/index.js";
import { alertRules, incidents, services } from "../db/schema.js";
import { recordAuditEvent } from "../lib/audit.js";
import { requireAuth, requireCsrfAndOrigin, requireRole } from "../middleware/auth.js";
import { streamHub } from "../streams/hub.js";

const CreateAlertRuleSchema = z.object({
  serviceId: z.string().uuid(),
  name: z.string().min(3).max(120),
  metric: AlertMetricSchema,
  aggregation: z.string().min(1).max(64).default("avg_over_time"),
  operator: AlertOperatorSchema,
  threshold: z.number().finite(),
  windowSeconds: z.number().int().min(15).max(3600).default(30),
  forDurationSeconds: z.number().int().min(0).max(1800).default(0),
  resolveForDurationSeconds: z.number().int().min(0).max(1800).default(30),
  severity: AlertSeveritySchema,
  enabled: z.boolean().default(true),
});

const PatchAlertRuleSchema = CreateAlertRuleSchema.partial().omit({ serviceId: true });

function toIncidentDto(row: typeof incidents.$inferSelect): Incident {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    serviceId: row.serviceId,
    alertRuleId: row.alertRuleId,
    ruleSnapshot: row.ruleSnapshotJson,
    region: row.region,
    dedupKey: row.dedupKey,
    severity: row.severity,
    status: row.status,
    summary: row.summary,
    startedAt: row.startedAt.toISOString(),
    lastSeenAt: row.lastSeenAt.toISOString(),
    acknowledgedAt: row.acknowledgedAt ? row.acknowledgedAt.toISOString() : null,
    acknowledgedBy: row.acknowledgedBy,
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
  };
}

export async function alertRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/alert-rules", { preHandler: [requireAuth] }, async (request) => {
    const user = request.sessionUser!;
    const rows = await db
      .select()
      .from(alertRules)
      .where(eq(alertRules.workspaceId, user.workspaceId))
      .orderBy(desc(alertRules.createdAt));
    return { rules: rows };
  });

  app.post(
    "/api/alert-rules",
    { preHandler: [requireRole("admin"), requireCsrfAndOrigin] },
    async (request, reply) => {
      const user = request.sessionUser!;
      const parsed = CreateAlertRuleSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "validation_error", issues: parsed.error.issues });
      }
      const svc = (
        await db
          .select({ id: services.id })
          .from(services)
          .where(
            and(eq(services.id, parsed.data.serviceId), eq(services.workspaceId, user.workspaceId))
          )
          .limit(1)
      )[0];
      if (!svc) return reply.code(404).send({ error: "service_not_found" });

      const ruleCount =
        (
          await db
            .select({ value: count() })
            .from(alertRules)
            .where(eq(alertRules.workspaceId, user.workspaceId))
        )[0]?.value ?? 0;
      if (ruleCount >= FREE_TIER_QUOTAS.maxAlertRules) {
        return reply.code(409).send({
          error: "quota_exceeded",
          message: `Workspace limit reached (${FREE_TIER_QUOTAS.maxAlertRules} alert rules).`,
        });
      }

      const [created] = await db
        .insert(alertRules)
        .values({ ...parsed.data, workspaceId: user.workspaceId })
        .returning();

      await recordAuditEvent({
        workspaceId: user.workspaceId,
        actorType: "user",
        actorUserId: user.id,
        action: "alert_rule.created",
        resourceType: "alert_rule",
        resourceId: created?.id ?? null,
        metadata: { name: parsed.data.name, metric: parsed.data.metric },
      });

      return reply.code(201).send({ rule: created });
    }
  );

  app.patch(
    "/api/alert-rules/:id",
    { preHandler: [requireRole("admin"), requireCsrfAndOrigin] },
    async (request, reply) => {
      const user = request.sessionUser!;
      const idParsed = z.object({ id: z.string().uuid() }).safeParse(request.params);
      const bodyParsed = PatchAlertRuleSchema.safeParse(request.body);
      if (!idParsed.success || !bodyParsed.success) {
        return reply.code(400).send({ error: "validation_error" });
      }
      const [updated] = await db
        .update(alertRules)
        .set({ ...bodyParsed.data, updatedAt: new Date() })
        .where(
          and(eq(alertRules.id, idParsed.data.id), eq(alertRules.workspaceId, user.workspaceId))
        )
        .returning();
      if (!updated) return reply.code(404).send({ error: "not_found" });

      await recordAuditEvent({
        workspaceId: user.workspaceId,
        actorType: "user",
        actorUserId: user.id,
        action: "alert_rule.updated",
        resourceType: "alert_rule",
        resourceId: updated.id,
        metadata: bodyParsed.data,
      });

      return { rule: updated };
    }
  );

  app.delete(
    "/api/alert-rules/:id",
    { preHandler: [requireRole("admin"), requireCsrfAndOrigin] },
    async (request, reply) => {
      const user = request.sessionUser!;
      const idParsed = z.object({ id: z.string().uuid() }).safeParse(request.params);
      if (!idParsed.success) return reply.code(400).send({ error: "invalid_id" });

      const [deleted] = await db
        .delete(alertRules)
        .where(
          and(eq(alertRules.id, idParsed.data.id), eq(alertRules.workspaceId, user.workspaceId))
        )
        .returning();
      if (!deleted) return reply.code(404).send({ error: "not_found" });

      await recordAuditEvent({
        workspaceId: user.workspaceId,
        actorType: "user",
        actorUserId: user.id,
        action: "alert_rule.deleted",
        resourceType: "alert_rule",
        resourceId: deleted.id,
        metadata: { name: deleted.name },
      });

      return { ok: true };
    }
  );

  app.get("/api/incidents", { preHandler: [requireAuth] }, async (request, reply) => {
    const user = request.sessionUser!;
    const qParsed = z
      .object({
        status: IncidentStatusSchema.optional(),
        limit: z.coerce.number().int().min(1).max(100).default(50),
      })
      .safeParse(request.query);
    if (!qParsed.success) return reply.code(400).send({ error: "validation_error" });

    const whereClause = qParsed.data.status
      ? and(eq(incidents.workspaceId, user.workspaceId), eq(incidents.status, qParsed.data.status))
      : eq(incidents.workspaceId, user.workspaceId);

    const rows = await db
      .select()
      .from(incidents)
      .where(whereClause)
      .orderBy(desc(incidents.startedAt))
      .limit(qParsed.data.limit);

    return { incidents: rows.map(toIncidentDto) };
  });

  app.get("/api/incidents/:id", { preHandler: [requireAuth] }, async (request, reply) => {
    const user = request.sessionUser!;
    const idParsed = z.object({ id: z.string().uuid() }).safeParse(request.params);
    if (!idParsed.success) return reply.code(400).send({ error: "invalid_id" });

    const row = (
      await db
        .select()
        .from(incidents)
        .where(and(eq(incidents.id, idParsed.data.id), eq(incidents.workspaceId, user.workspaceId)))
        .limit(1)
    )[0];
    if (!row) return reply.code(404).send({ error: "not_found" });
    return { incident: toIncidentDto(row) };
  });

  app.post(
    "/api/incidents/:id/acknowledge",
    { preHandler: [requireRole("operator"), requireCsrfAndOrigin] },
    async (request, reply) => {
      const user = request.sessionUser!;
      const idParsed = z.object({ id: z.string().uuid() }).safeParse(request.params);
      if (!idParsed.success) return reply.code(400).send({ error: "invalid_id" });

      const now = new Date();
      const [updated] = await db
        .update(incidents)
        .set({ status: "acknowledged", acknowledgedAt: now, acknowledgedBy: user.id })
        .where(
          and(
            eq(incidents.id, idParsed.data.id),
            eq(incidents.workspaceId, user.workspaceId),
            eq(incidents.status, "open")
          )
        )
        .returning();

      if (!updated) {
        return reply.code(404).send({ error: "not_found_or_already_handled" });
      }

      await recordAuditEvent({
        workspaceId: user.workspaceId,
        actorType: "user",
        actorUserId: user.id,
        action: "incident.acknowledged",
        resourceType: "incident",
        resourceId: updated.id,
      });

      const dto = toIncidentDto(updated);
      streamHub.broadcastIncident(user.workspaceId, "acknowledged", dto);
      return { incident: dto };
    }
  );
}
