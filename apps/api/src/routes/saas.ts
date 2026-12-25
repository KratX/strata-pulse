import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { and, count, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import {
  FREE_TIER_QUOTAS,
  LATENCY_HISTOGRAM_BUCKETS_SEC,
  WorkspaceRoleSchema,
} from "@stratapulse/contracts";
import { env } from "../config.js";
import { db } from "../db/index.js";
import {
  alertRules,
  apiKeys,
  probes,
  services,
  users,
  workspaceMembers,
  workspaces,
} from "../db/schema.js";
import { recordAuditEvent } from "../lib/audit.js";
import { generateApiKey, hashPassword, hashToken } from "../lib/crypto.js";
import { requireAuth, requireCsrfAndOrigin, requireRole } from "../middleware/auth.js";
import { createRateLimiter } from "../middleware/rate-limit.js";

const ingestRateLimit = createRateLimiter({
  max: 300,
  windowMs: 60_000,
  keyPrefix: "ingest",
  keyFn: (req) => {
    const auth = typeof req.headers.authorization === "string" ? req.headers.authorization : "";
    const rawKey = auth.toLowerCase().startsWith("bearer ")
      ? auth.slice(7).trim()
      : typeof req.headers["x-api-key"] === "string"
        ? req.headers["x-api-key"].trim()
        : "";
    if (rawKey.startsWith("sp_live_")) {
      return `key:${hashToken(rawKey).slice(0, 24)}`;
    }
    return `ip:${req.ip}`;
  },
});

const UpdateWorkspaceSchema = z.object({
  name: z.string().trim().min(2).max(60),
});

const CreateApiKeySchema = z.object({
  name: z.string().trim().min(2).max(60),
});

const AddMemberSchema = z.object({
  email: z.string().email(),
  role: WorkspaceRoleSchema,
  password: z.string().min(8).max(128).optional(),
});

const UpdateMemberRoleSchema = z.object({
  role: WorkspaceRoleSchema,
});

function forceWorkspaceAttr(
  attrs: Array<{ key: string; value: Record<string, unknown> }> | undefined,
  workspaceSlug: string
) {
  const cleaned = (attrs ?? []).filter((a) => a.key !== "workspace_id");
  cleaned.push({ key: "workspace_id", value: { stringValue: workspaceSlug } });
  return cleaned;
}

/** Stamps authenticated tenant workspace_id into OTLP metrics/logs so clients cannot spoof tenants. */
function enforceOtlpWorkspace(payload: Record<string, unknown>, workspaceSlug: string, kind: "metrics" | "logs"): void {
  if (kind === "metrics" && Array.isArray(payload.resourceMetrics)) {
    for (const rm of payload.resourceMetrics as Array<Record<string, unknown>>) {
      const resource = (rm.resource ?? {}) as Record<string, unknown>;
      resource.attributes = forceWorkspaceAttr(
        resource.attributes as Array<{ key: string; value: Record<string, unknown> }> | undefined,
        workspaceSlug
      );
      rm.resource = resource;
      if (Array.isArray(rm.scopeMetrics)) {
        for (const sm of rm.scopeMetrics as Array<Record<string, unknown>>) {
          if (Array.isArray(sm.metrics)) {
            for (const m of sm.metrics as Array<Record<string, unknown>>) {
              for (const key of ["gauge", "sum", "histogram"]) {
                const body = m[key] as { dataPoints?: Array<Record<string, unknown>> } | undefined;
                if (body?.dataPoints) {
                  for (const dp of body.dataPoints) {
                    dp.attributes = forceWorkspaceAttr(
                      dp.attributes as Array<{ key: string; value: Record<string, unknown> }> | undefined,
                      workspaceSlug
                    );
                  }
                }
              }
            }
          }
        }
      }
    }
  } else if (kind === "logs" && Array.isArray(payload.resourceLogs)) {
    for (const rl of payload.resourceLogs as Array<Record<string, unknown>>) {
      const resource = (rl.resource ?? {}) as Record<string, unknown>;
      resource.attributes = forceWorkspaceAttr(
        resource.attributes as Array<{ key: string; value: Record<string, unknown> }> | undefined,
        workspaceSlug
      );
      rl.resource = resource;
      if (Array.isArray(rl.scopeLogs)) {
        for (const sl of rl.scopeLogs as Array<Record<string, unknown>>) {
          if (Array.isArray(sl.logRecords)) {
            for (const lr of sl.logRecords as Array<Record<string, unknown>>) {
              lr.attributes = forceWorkspaceAttr(
                lr.attributes as Array<{ key: string; value: Record<string, unknown> }> | undefined,
                workspaceSlug
              );
            }
          }
        }
      }
    }
  }
}

async function authenticateIngestKey(headers: Record<string, unknown>) {
  const auth = typeof headers.authorization === "string" ? headers.authorization : "";
  const apiKeyHeader = typeof headers["x-api-key"] === "string" ? headers["x-api-key"] : "";
  const rawKey = auth.toLowerCase().startsWith("bearer ")
    ? auth.slice(7).trim()
    : apiKeyHeader.trim();
  if (!rawKey || !rawKey.startsWith("sp_live_")) return null;

  const keyHash = hashToken(rawKey);
  const row = (
    await db
      .select({
        keyId: apiKeys.id,
        workspaceId: workspaces.id,
        workspaceSlug: workspaces.slug,
      })
      .from(apiKeys)
      .innerJoin(workspaces, eq(apiKeys.workspaceId, workspaces.id))
      .where(and(eq(apiKeys.keyHash, keyHash), isNull(apiKeys.revokedAt)))
      .limit(1)
  )[0];
  return row ?? null;
}

export async function saasRoutes(app: FastifyInstance): Promise<void> {
  // Workspace metadata + live usage counters vs Free Forever quotas
  app.get("/api/workspace", { preHandler: [requireAuth] }, async (request) => {
    const user = request.sessionUser!;
    const [ws, svcCnt, prbCnt, ruleCnt, keyCnt, memCnt] = await Promise.all([
      db.select().from(workspaces).where(eq(workspaces.id, user.workspaceId)).limit(1),
      db.select({ value: count() }).from(services).where(eq(services.workspaceId, user.workspaceId)),
      db.select({ value: count() }).from(probes).where(eq(probes.workspaceId, user.workspaceId)),
      db.select({ value: count() }).from(alertRules).where(eq(alertRules.workspaceId, user.workspaceId)),
      db
        .select({ value: count() })
        .from(apiKeys)
        .where(and(eq(apiKeys.workspaceId, user.workspaceId), isNull(apiKeys.revokedAt))),
      db
        .select({ value: count() })
        .from(workspaceMembers)
        .where(eq(workspaceMembers.workspaceId, user.workspaceId)),
    ]);

    return {
      workspace: ws[0] ?? null,
      plan: FREE_TIER_QUOTAS,
      usage: {
        services: svcCnt[0]?.value ?? 0,
        probes: prbCnt[0]?.value ?? 0,
        alertRules: ruleCnt[0]?.value ?? 0,
        apiKeys: keyCnt[0]?.value ?? 0,
        members: memCnt[0]?.value ?? 0,
      },
    };
  });

  app.patch(
    "/api/workspace",
    { preHandler: [requireRole("admin"), requireCsrfAndOrigin] },
    async (request, reply) => {
      const user = request.sessionUser!;
      const parsed = UpdateWorkspaceSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "validation_error", issues: parsed.error.issues });
      }
      const [updated] = await db
        .update(workspaces)
        .set({ name: parsed.data.name })
        .where(eq(workspaces.id, user.workspaceId))
        .returning();

      await recordAuditEvent({
        workspaceId: user.workspaceId,
        actorType: "user",
        actorUserId: user.id,
        action: "workspace.updated",
        resourceType: "workspace",
        resourceId: user.workspaceId,
        metadata: { name: parsed.data.name },
      });
      return { workspace: updated };
    }
  );

  // API Keys (SHA-256 hash stored, plaintext returned ONCE on creation)
  app.get("/api/api-keys", { preHandler: [requireRole("operator")] }, async (request) => {
    const user = request.sessionUser!;
    const rows = await db
      .select({
        id: apiKeys.id,
        name: apiKeys.name,
        keyPrefix: apiKeys.keyPrefix,
        lastUsedAt: apiKeys.lastUsedAt,
        revokedAt: apiKeys.revokedAt,
        createdAt: apiKeys.createdAt,
      })
      .from(apiKeys)
      .where(eq(apiKeys.workspaceId, user.workspaceId))
      .orderBy(desc(apiKeys.createdAt));
    return { apiKeys: rows };
  });

  app.post(
    "/api/api-keys",
    { preHandler: [requireRole("admin"), requireCsrfAndOrigin] },
    async (request, reply) => {
      const user = request.sessionUser!;
      const parsed = CreateApiKeySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "validation_error", issues: parsed.error.issues });
      }

      const activeCount =
        (
          await db
            .select({ value: count() })
            .from(apiKeys)
            .where(and(eq(apiKeys.workspaceId, user.workspaceId), isNull(apiKeys.revokedAt)))
        )[0]?.value ?? 0;

      if (activeCount >= FREE_TIER_QUOTAS.maxApiKeys) {
        return reply.code(409).send({
          error: "quota_exceeded",
          message: `Free Forever plan limit reached (${FREE_TIER_QUOTAS.maxApiKeys} active API keys).`,
        });
      }

      const generated = generateApiKey();
      const [created] = await db
        .insert(apiKeys)
        .values({
          workspaceId: user.workspaceId,
          name: parsed.data.name,
          keyPrefix: generated.prefix,
          keyHash: generated.hash,
          createdBy: user.id,
        })
        .returning({
          id: apiKeys.id,
          name: apiKeys.name,
          keyPrefix: apiKeys.keyPrefix,
          createdAt: apiKeys.createdAt,
        });

      await recordAuditEvent({
        workspaceId: user.workspaceId,
        actorType: "user",
        actorUserId: user.id,
        action: "api_key.created",
        resourceType: "api_key",
        resourceId: created?.id ?? null,
        metadata: { name: parsed.data.name, prefix: generated.prefix },
      });

      return reply.code(201).send({
        apiKey: created,
        plaintextKey: generated.plaintext,
      });
    }
  );

  app.delete(
    "/api/api-keys/:id",
    { preHandler: [requireRole("admin"), requireCsrfAndOrigin] },
    async (request, reply) => {
      const user = request.sessionUser!;
      const idParsed = z.object({ id: z.string().uuid() }).safeParse(request.params);
      if (!idParsed.success) return reply.code(400).send({ error: "invalid_id" });

      const [revoked] = await db
        .update(apiKeys)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(apiKeys.id, idParsed.data.id),
            eq(apiKeys.workspaceId, user.workspaceId),
            isNull(apiKeys.revokedAt)
          )
        )
        .returning({ id: apiKeys.id, name: apiKeys.name });

      if (!revoked) return reply.code(404).send({ error: "not_found" });

      await recordAuditEvent({
        workspaceId: user.workspaceId,
        actorType: "user",
        actorUserId: user.id,
        action: "api_key.revoked",
        resourceType: "api_key",
        resourceId: revoked.id,
        metadata: { name: revoked.name },
      });
      return { ok: true };
    }
  );

  // Team members
  app.get("/api/members", { preHandler: [requireAuth] }, async (request) => {
    const user = request.sessionUser!;
    const rows = await db
      .select({
        userId: users.id,
        email: users.email,
        role: workspaceMembers.role,
        joinedAt: workspaceMembers.createdAt,
      })
      .from(workspaceMembers)
      .innerJoin(users, eq(workspaceMembers.userId, users.id))
      .where(eq(workspaceMembers.workspaceId, user.workspaceId));
    return { members: rows };
  });

  app.post(
    "/api/members",
    { preHandler: [requireRole("admin"), requireCsrfAndOrigin] },
    async (request, reply) => {
      const user = request.sessionUser!;
      const parsed = AddMemberSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: "validation_error",
          message: parsed.error.issues[0]?.message ?? "Invalid member payload",
        });
      }

      const email = parsed.data.email.trim().toLowerCase();
      let targetUser = (await db.select().from(users).where(eq(users.email, email)).limit(1))[0];
      const existingMember = targetUser
        ? (
            await db
              .select({ userId: workspaceMembers.userId })
              .from(workspaceMembers)
              .where(
                and(
                  eq(workspaceMembers.workspaceId, user.workspaceId),
                  eq(workspaceMembers.userId, targetUser.id)
                )
              )
              .limit(1)
          )[0]
        : undefined;

      if (!existingMember) {
        const memCount =
          (
            await db
              .select({ value: count() })
              .from(workspaceMembers)
              .where(eq(workspaceMembers.workspaceId, user.workspaceId))
          )[0]?.value ?? 0;

        if (memCount >= FREE_TIER_QUOTAS.maxMembers) {
          return reply.code(409).send({
            error: "quota_exceeded",
            message: `Workspace limit reached (${FREE_TIER_QUOTAS.maxMembers} members).`,
          });
        }
      }

      if (!targetUser) {
        if (!parsed.data.password) {
          return reply.code(400).send({
            error: "password_required",
            message: "Provide a temporary password (min 8 chars) to create a new teammate account.",
          });
        }
        [targetUser] = await db
          .insert(users)
          .values({ email, passwordHash: hashPassword(parsed.data.password) })
          .returning();
      }
      if (!targetUser) return reply.code(500).send({ error: "user_create_failed" });

      await db
        .insert(workspaceMembers)
        .values({
          workspaceId: user.workspaceId,
          userId: targetUser.id,
          role: parsed.data.role,
        })
        .onConflictDoUpdate({
          target: [workspaceMembers.workspaceId, workspaceMembers.userId],
          set: { role: parsed.data.role },
        });

      await recordAuditEvent({
        workspaceId: user.workspaceId,
        actorType: "user",
        actorUserId: user.id,
        action: "member.added",
        resourceType: "user",
        resourceId: targetUser.id,
        metadata: { email, role: parsed.data.role },
      });

      return reply.code(201).send({
        member: { userId: targetUser.id, email: targetUser.email, role: parsed.data.role },
      });
    }
  );

  app.patch(
    "/api/members/:userId",
    { preHandler: [requireRole("admin"), requireCsrfAndOrigin] },
    async (request, reply) => {
      const user = request.sessionUser!;
      const idParsed = z.object({ userId: z.string().uuid() }).safeParse(request.params);
      const bodyParsed = UpdateMemberRoleSchema.safeParse(request.body);
      if (!idParsed.success || !bodyParsed.success) {
        return reply.code(400).send({ error: "validation_error" });
      }
      if (idParsed.data.userId === user.id && bodyParsed.data.role !== "admin") {
        return reply.code(400).send({
          error: "self_demotion_blocked",
          message: "You cannot demote your own admin role.",
        });
      }

      const [updated] = await db
        .update(workspaceMembers)
        .set({ role: bodyParsed.data.role })
        .where(
          and(
            eq(workspaceMembers.workspaceId, user.workspaceId),
            eq(workspaceMembers.userId, idParsed.data.userId)
          )
        )
        .returning();
      if (!updated) return reply.code(404).send({ error: "not_found" });

      await recordAuditEvent({
        workspaceId: user.workspaceId,
        actorType: "user",
        actorUserId: user.id,
        action: "member.role_updated",
        resourceType: "user",
        resourceId: idParsed.data.userId,
        metadata: { role: bodyParsed.data.role },
      });
      return { member: updated };
    }
  );

  app.delete(
    "/api/members/:userId",
    { preHandler: [requireRole("admin"), requireCsrfAndOrigin] },
    async (request, reply) => {
      const user = request.sessionUser!;
      const idParsed = z.object({ userId: z.string().uuid() }).safeParse(request.params);
      if (!idParsed.success) return reply.code(400).send({ error: "invalid_id" });
      if (idParsed.data.userId === user.id) {
        return reply.code(400).send({
          error: "self_remove_blocked",
          message: "You cannot remove yourself from the workspace.",
        });
      }

      const [deleted] = await db
        .delete(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.workspaceId, user.workspaceId),
            eq(workspaceMembers.userId, idParsed.data.userId)
          )
        )
        .returning();
      if (!deleted) return reply.code(404).send({ error: "not_found" });

      await recordAuditEvent({
        workspaceId: user.workspaceId,
        actorType: "user",
        actorUserId: user.id,
        action: "member.removed",
        resourceType: "user",
        resourceId: idParsed.data.userId,
      });
      return { ok: true };
    }
  );

  // Onboarding helper: send one real OTLP metric + log (incl. redacted secret) into current workspace
  app.post(
    "/api/onboarding/sample",
    { preHandler: [requireRole("operator"), requireCsrfAndOrigin] },
    async (request, reply) => {
      const user = request.sessionUser!;
      const nowNano = `${BigInt(Date.now()) * 1_000_000n}`;
      const wsSlug = user.workspaceSlug;

      const str = (k: string, v: string) => ({ key: k, value: { stringValue: v } });
      const metricsPayload = {
        resourceMetrics: [
          {
            resource: { attributes: [str("service.name", "stratapulse-onboarding")] },
            scopeMetrics: [
              {
                scope: { name: "stratapulse.onboarding", version: "0.1.0" },
                metrics: [
                  {
                    name: "http_server_requests_total",
                    unit: "1",
                    sum: {
                      aggregationTemporality: 2,
                      isMonotonic: true,
                      dataPoints: [
                        {
                          attributes: [
                            str("workspace_id", wsSlug),
                            str("service", "starter-app"),
                            str("environment", "prod"),
                            str("region", "us-east"),
                            str("status_class", "2xx"),
                          ],
                          startTimeUnixNano: nowNano,
                          timeUnixNano: nowNano,
                          asInt: "12",
                        },
                      ],
                    },
                  },
                  {
                    name: "http_server_request_duration_seconds",
                    unit: "s",
                    histogram: {
                      aggregationTemporality: 2,
                      dataPoints: [
                        {
                          attributes: [
                            str("workspace_id", wsSlug),
                            str("service", "starter-app"),
                            str("environment", "prod"),
                            str("region", "us-east"),
                            str("status_class", "2xx"),
                          ],
                          startTimeUnixNano: nowNano,
                          timeUnixNano: nowNano,
                          count: "12",
                          sum: 0.42,
                          bucketCounts: ["0", "2", "4", "4", "2", "0", "0", "0", "0", "0", "0"],
                          explicitBounds: [...LATENCY_HISTOGRAM_BUCKETS_SEC],
                        },
                      ],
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
                str("service.name", "stratapulse-onboarding"),
                str("workspace_id", wsSlug),
                str("environment", "prod"),
              ],
            },
            scopeLogs: [
              {
                scope: { name: "stratapulse.onboarding", version: "0.1.0" },
                logRecords: [
                  {
                    timeUnixNano: nowNano,
                    severityNumber: 9,
                    severityText: "info",
                    body: {
                      stringValue: JSON.stringify({
                        ts: new Date().toISOString(),
                        event_id: `evt_${crypto.randomBytes(6).toString("hex")}`,
                        msg: "Welcome to StrataPulse — sample OTLP event ingested",
                        duration_ms: 35,
                        status: 200,
                        source: "onboarding",
                        authorization: "Bearer sample_secret_auto_redacted",
                      }),
                    },
                    attributes: [
                      str("workspace_id", wsSlug),
                      str("service", "starter-app"),
                      str("environment", "prod"),
                      str("region", "us-east"),
                      str("severity", "info"),
                    ],
                  },
                ],
              },
            ],
          },
        ],
      };

      const [mRes, lRes] = await Promise.all([
        fetch(`${env.OTEL_HTTP_URL}/v1/metrics`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(metricsPayload),
          signal: AbortSignal.timeout(3000),
        }),
        fetch(`${env.OTEL_HTTP_URL}/v1/logs`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(logsPayload),
          signal: AbortSignal.timeout(3000),
        }),
      ]);

      if (!mRes.ok || !lRes.ok) {
        return reply.code(502).send({
          error: "collector_error",
          message: "OTel Collector rejected sample payload.",
        });
      }

      return { ok: true, workspaceSlug: wsSlug };
    }
  );

  // Public API-key-authenticated multi-tenant OTLP/HTTP ingestion proxy
  for (const kind of ["metrics", "logs"] as const) {
    app.post(`/api/ingest/${kind}`, { preHandler: [ingestRateLimit] }, async (request, reply) => {
      const authKey = await authenticateIngestKey(request.headers as Record<string, unknown>);
      if (!authKey) {
        return reply.code(401).send({
          error: "invalid_api_key",
          message: "Provide a valid active API key via 'Authorization: Bearer sp_live_...' or 'X-API-Key'.",
        });
      }

      const body = request.body;
      if (!body || typeof body !== "object") {
        return reply.code(400).send({ error: "invalid_payload", message: "Expected OTLP JSON object." });
      }

      // Overwrite workspace_id strictly from the authenticated API key (prevents tenant spoofing)
      enforceOtlpWorkspace(body as Record<string, unknown>, authKey.workspaceSlug, kind);

      const upstream = await fetch(`${env.OTEL_HTTP_URL}/v1/${kind}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(4000),
      });

      await db
        .update(apiKeys)
        .set({ lastUsedAt: new Date() })
        .where(eq(apiKeys.id, authKey.keyId));

      if (!upstream.ok) {
        return reply.code(502).send({
          error: "upstream_rejected",
          status: upstream.status,
        });
      }

      return reply.code(202).send({ accepted: true, workspace: authKey.workspaceSlug });
    });
  }
}
