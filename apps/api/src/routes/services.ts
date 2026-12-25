import type { FastifyInstance } from "fastify";
import { and, count, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import {
  EnvironmentSchema,
  FREE_TIER_QUOTAS,
  RegionSchema,
} from "@stratapulse/contracts";
import { db } from "../db/index.js";
import { incidents, probes, services } from "../db/schema.js";
import { recordAuditEvent } from "../lib/audit.js";
import { env } from "../config.js";
import { buildProbeAvailabilityPromql } from "../lib/query-builders.js";
import { validateProbeUrl } from "../lib/ssrf-guard.js";
import { fetchActiveFaults, promInstantQuery } from "../lib/telemetry-clients.js";
import { requireAuth, requireCsrfAndOrigin, requireRole } from "../middleware/auth.js";

const CreateServiceSchema = z.object({
  name: z.string().trim().min(2).max(80),
  slug: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[a-z0-9-]+$/, "Slug must use lowercase letters, numbers, and hyphens"),
  environment: EnvironmentSchema.default("prod"),
  tags: z.array(z.string().trim().min(1).max(24)).max(8).default([]),
});

const CreateProbeSchema = z.object({
  serviceId: z.string().uuid(),
  region: RegionSchema,
  endpoint: z.string().url(),
  method: z.enum(["GET", "HEAD"]).default("GET"),
  intervalSeconds: z.number().int().min(5).max(300).default(10),
  timeoutMs: z.number().int().min(200).max(10_000).default(1500),
  expectedStatus: z.number().int().min(100).max(599).default(200),
  enabled: z.boolean().default(true),
});

const PatchProbeSchema = CreateProbeSchema.partial().omit({ serviceId: true });

export async function serviceRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/services", { preHandler: [requireAuth] }, async (request) => {
    const user = request.sessionUser!;
    const [svcRows, activeIncidents, activeFaults] = await Promise.all([
      db.select().from(services).where(eq(services.workspaceId, user.workspaceId)),
      db
        .select()
        .from(incidents)
        .where(
          and(
            eq(incidents.workspaceId, user.workspaceId),
            inArray(incidents.status, ["open", "acknowledged"])
          )
        ),
      fetchActiveFaults(),
    ]);

    const probeMap = new Map<string, number>();
    let promUp = true;
    try {
      const [prodVec, stagingVec] = await Promise.all([
        promInstantQuery(
          buildProbeAvailabilityPromql({ workspaceSlug: user.workspaceSlug, environment: "prod" }, 300)
        ),
        promInstantQuery(
          buildProbeAvailabilityPromql({ workspaceSlug: user.workspaceSlug, environment: "staging" }, 300)
        ),
      ]);
      for (const [envName, vec] of [
        ["prod", prodVec],
        ["staging", stagingVec],
      ] as const) {
        for (const s of vec) {
          const svcSlug = s.metric.service;
          const val = Number(s.value[1]);
          if (svcSlug && Number.isFinite(val)) {
            const key = `${envName}:${svcSlug}`;
            const prev = probeMap.get(key);
            probeMap.set(key, prev === undefined ? val : Math.min(prev, val));
          }
        }
      }
    } catch {
      promUp = false;
    }

    const result = svcRows.map((svc) => {
      const svcIncidents = activeIncidents.filter((i) => i.serviceId === svc.id);
      const hasCritical = svcIncidents.some((i) => i.severity === "critical");
      const avail = probeMap.get(`${svc.environment}:${svc.slug}`) ?? null;

      let status: "healthy" | "degraded" | "firing" | "stale" | "no_data" = "healthy";
      if (!promUp) status = "stale";
      else if (hasCritical || svcIncidents.length > 0) status = "firing";
      else if (avail !== null && avail < 0.99) status = "degraded";
      else if (avail === null) status = "no_data";

      return {
        id: svc.id,
        name: svc.name,
        slug: svc.slug,
        environment: svc.environment,
        tags: svc.tags,
        status,
        activeIncidents: svcIncidents.length,
        availability: avail !== null ? Number(avail.toFixed(4)) : null,
        lastUpdatedAt: new Date().toISOString(),
      };
    });

    return { services: result, activeFaults };
  });

  app.get("/api/services/:id/health", { preHandler: [requireAuth] }, async (request, reply) => {
    const user = request.sessionUser!;
    const idSchema = z.object({ id: z.string().uuid() });
    const parsed = idSchema.safeParse(request.params);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_id" });

    const svc = (
      await db
        .select()
        .from(services)
        .where(and(eq(services.id, parsed.data.id), eq(services.workspaceId, user.workspaceId)))
        .limit(1)
    )[0];
    if (!svc) return reply.code(404).send({ error: "not_found" });

    const [svcProbes, svcIncidents] = await Promise.all([
      db
        .select()
        .from(probes)
        .where(and(eq(probes.serviceId, svc.id), eq(probes.workspaceId, user.workspaceId))),
      db
        .select()
        .from(incidents)
        .where(
          and(
            eq(incidents.serviceId, svc.id),
            eq(incidents.workspaceId, user.workspaceId),
            inArray(incidents.status, ["open", "acknowledged"])
          )
        ),
    ]);

    return { service: svc, probes: svcProbes, activeIncidents: svcIncidents };
  });

  app.post(
    "/api/services",
    { preHandler: [requireRole("admin"), requireCsrfAndOrigin] },
    async (request, reply) => {
      const user = request.sessionUser!;
      const parsed = CreateServiceSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: "validation_error",
          message: parsed.error.issues[0]?.message ?? "Invalid service input",
        });
      }

      const cnt = (
        await db
          .select({ value: count() })
          .from(services)
          .where(eq(services.workspaceId, user.workspaceId))
      )[0]?.value ?? 0;

      if (cnt >= FREE_TIER_QUOTAS.maxServices) {
        return reply.code(409).send({
          error: "quota_exceeded",
          message: `Free Forever plan limit reached (${FREE_TIER_QUOTAS.maxServices} services).`,
        });
      }

      try {
        const [created] = await db
          .insert(services)
          .values({
            workspaceId: user.workspaceId,
            name: parsed.data.name,
            slug: parsed.data.slug,
            environment: parsed.data.environment,
            tags: parsed.data.tags,
          })
          .returning();

        await recordAuditEvent({
          workspaceId: user.workspaceId,
          actorType: "user",
          actorUserId: user.id,
          action: "service.created",
          resourceType: "service",
          resourceId: created?.id ?? null,
          metadata: { slug: parsed.data.slug, environment: parsed.data.environment },
        });
        return reply.code(201).send({ service: created });
      } catch {
        return reply.code(409).send({
          error: "duplicate_service",
          message: `Service '${parsed.data.slug}' already exists in ${parsed.data.environment}.`,
        });
      }
    }
  );

  app.delete(
    "/api/services/:id",
    { preHandler: [requireRole("admin"), requireCsrfAndOrigin] },
    async (request, reply) => {
      const user = request.sessionUser!;
      const idParsed = z.object({ id: z.string().uuid() }).safeParse(request.params);
      if (!idParsed.success) return reply.code(400).send({ error: "invalid_id" });

      const [deleted] = await db
        .delete(services)
        .where(and(eq(services.id, idParsed.data.id), eq(services.workspaceId, user.workspaceId)))
        .returning();
      if (!deleted) return reply.code(404).send({ error: "not_found" });

      await recordAuditEvent({
        workspaceId: user.workspaceId,
        actorType: "user",
        actorUserId: user.id,
        action: "service.deleted",
        resourceType: "service",
        resourceId: deleted.id,
        metadata: { slug: deleted.slug },
      });
      return { ok: true };
    }
  );

  app.get("/api/probes", { preHandler: [requireAuth] }, async (request) => {
    const user = request.sessionUser!;
    const rows = await db
      .select()
      .from(probes)
      .where(eq(probes.workspaceId, user.workspaceId));
    return { probes: rows };
  });

  app.post(
    "/api/probes",
    { preHandler: [requireRole("admin"), requireCsrfAndOrigin] },
    async (request, reply) => {
      const user = request.sessionUser!;
      const parsed = CreateProbeSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "validation_error", issues: parsed.error.issues });
      }
      const ssrf = await validateProbeUrl(parsed.data.endpoint, {
        allowInternalHosts: env.ALLOW_INTERNAL_PROBES,
      });
      if (!ssrf.ok) {
        return reply.code(400).send({ error: "invalid_probe_url", message: ssrf.reason });
      }
      const probeCount =
        (
          await db
            .select({ value: count() })
            .from(probes)
            .where(eq(probes.workspaceId, user.workspaceId))
        )[0]?.value ?? 0;
      if (probeCount >= FREE_TIER_QUOTAS.maxProbes) {
        return reply.code(409).send({
          error: "quota_exceeded",
          message: `Free Forever plan limit reached (${FREE_TIER_QUOTAS.maxProbes} probes).`,
        });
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

      const [created] = await db
        .insert(probes)
        .values({ ...parsed.data, workspaceId: user.workspaceId })
        .returning();

      await recordAuditEvent({
        workspaceId: user.workspaceId,
        actorType: "user",
        actorUserId: user.id,
        action: "probe.created",
        resourceType: "probe",
        resourceId: created?.id ?? null,
        metadata: { region: parsed.data.region, endpoint: parsed.data.endpoint },
      });

      return reply.code(201).send({ probe: created });
    }
  );

  app.patch(
    "/api/probes/:id",
    { preHandler: [requireRole("admin"), requireCsrfAndOrigin] },
    async (request, reply) => {
      const user = request.sessionUser!;
      const idParsed = z.object({ id: z.string().uuid() }).safeParse(request.params);
      const bodyParsed = PatchProbeSchema.safeParse(request.body);
      if (!idParsed.success || !bodyParsed.success) {
        return reply.code(400).send({ error: "validation_error" });
      }
      if (bodyParsed.data.endpoint) {
        const ssrf = await validateProbeUrl(bodyParsed.data.endpoint, {
          allowInternalHosts: env.ALLOW_INTERNAL_PROBES,
        });
        if (!ssrf.ok) {
          return reply.code(400).send({ error: "invalid_probe_url", message: ssrf.reason });
        }
      }

      const [updated] = await db
        .update(probes)
        .set(bodyParsed.data)
        .where(and(eq(probes.id, idParsed.data.id), eq(probes.workspaceId, user.workspaceId)))
        .returning();
      if (!updated) return reply.code(404).send({ error: "not_found" });

      await recordAuditEvent({
        workspaceId: user.workspaceId,
        actorType: "user",
        actorUserId: user.id,
        action: "probe.updated",
        resourceType: "probe",
        resourceId: updated.id,
        metadata: bodyParsed.data,
      });

      return { probe: updated };
    }
  );

  app.delete(
    "/api/probes/:id",
    { preHandler: [requireRole("admin"), requireCsrfAndOrigin] },
    async (request, reply) => {
      const user = request.sessionUser!;
      const idParsed = z.object({ id: z.string().uuid() }).safeParse(request.params);
      if (!idParsed.success) return reply.code(400).send({ error: "invalid_id" });

      const [deleted] = await db
        .delete(probes)
        .where(and(eq(probes.id, idParsed.data.id), eq(probes.workspaceId, user.workspaceId)))
        .returning();
      if (!deleted) return reply.code(404).send({ error: "not_found" });

      await recordAuditEvent({
        workspaceId: user.workspaceId,
        actorType: "user",
        actorUserId: user.id,
        action: "probe.deleted",
        resourceType: "probe",
        resourceId: deleted.id,
      });

      return { ok: true };
    }
  );
}
