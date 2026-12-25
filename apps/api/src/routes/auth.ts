import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { and, eq } from "drizzle-orm";
import {
  LoginRequestSchema,
  SignupRequestSchema,
  type SessionUser,
} from "@stratapulse/contracts";
import { env, isAllowedOrigin } from "../config.js";
import { db } from "../db/index.js";
import {
  apiKeys,
  auditEvents,
  dashboardPrefs,
  sessions,
  users,
  workspaceMembers,
  workspaces,
} from "../db/schema.js";
import {
  generateApiKey,
  generateOpaqueToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from "../lib/crypto.js";
import { requireAuth, requireCsrfAndOrigin } from "../middleware/auth.js";
import { createRateLimiter } from "../middleware/rate-limit.js";

const authRateLimit = createRateLimiter({ max: 20, windowMs: 60_000, keyPrefix: "auth" });
const signupRateLimit = createRateLimiter({ max: 10, windowMs: 60 * 60_000, keyPrefix: "signup" });

function slugifyWorkspace(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  const suffix = crypto.randomBytes(3).toString("hex");
  return `${base || "workspace"}-${suffix}`;
}

function cookieOptions(expiresAt: Date) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  };
}

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post("/api/auth/signup", { preHandler: [signupRateLimit] }, async (request, reply) => {
    const origin = request.headers.origin;
    if (!isAllowedOrigin(origin)) {
      return reply.code(403).send({ error: "invalid_origin", message: "Origin mismatch" });
    }

    const parsed = SignupRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: "validation_error",
        message: parsed.error.issues[0]?.message ?? "Invalid signup input",
        issues: parsed.error.issues,
      });
    }

    const normalizedEmail = parsed.data.email.trim().toLowerCase();
    const existing = (
      await db.select({ id: users.id }).from(users).where(eq(users.email, normalizedEmail)).limit(1)
    )[0];
    if (existing) {
      return reply.code(409).send({
        error: "email_exists",
        message: "An account with that email already exists. Please sign in instead.",
      });
    }

    const slug = slugifyWorkspace(parsed.data.workspaceName);
    const starterKey = generateApiKey();
    const rawSessionToken = generateOpaqueToken();
    const csrfToken = generateOpaqueToken();
    const expiresAt = new Date(Date.now() + env.SESSION_TTL_HOURS * 60 * 60 * 1000);

    const created = await db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({
          email: normalizedEmail,
          passwordHash: hashPassword(parsed.data.password),
        })
        .returning({ id: users.id, email: users.email });
      if (!user) throw new Error("Failed to create user");

      const [ws] = await tx
        .insert(workspaces)
        .values({
          name: parsed.data.workspaceName.trim(),
          slug,
          isDemo: false,
        })
        .returning();
      if (!ws) throw new Error("Failed to create workspace");

      await tx.insert(workspaceMembers).values({
        workspaceId: ws.id,
        userId: user.id,
        role: "admin",
      });

      await tx.insert(dashboardPrefs).values({
        userId: user.id,
        workspaceId: ws.id,
        layoutJson: { density: "comfortable" },
        defaultTimeRange: "15m",
      });

      await tx.insert(apiKeys).values({
        workspaceId: ws.id,
        name: "Default Ingest Key",
        keyPrefix: starterKey.prefix,
        keyHash: starterKey.hash,
        createdBy: user.id,
      });

      await tx.insert(sessions).values({
        userId: user.id,
        workspaceId: ws.id,
        tokenHash: hashToken(rawSessionToken),
        csrfToken,
        isDemo: false,
        expiresAt,
      });

      await tx.insert(auditEvents).values({
        workspaceId: ws.id,
        actorType: "user",
        actorUserId: user.id,
        action: "workspace.created",
        resourceType: "workspace",
        resourceId: ws.id,
        metadataJson: { source: "self-serve", slug: ws.slug },
      });

      return { user, ws };
    });

    reply.setCookie(env.SESSION_COOKIE_NAME, rawSessionToken, cookieOptions(expiresAt));

    const sessionUser: SessionUser = {
      id: created.user.id,
      email: created.user.email,
      workspaceId: created.ws.id,
      workspaceSlug: created.ws.slug,
      workspaceName: created.ws.name,
      role: "admin",
      isDemo: false,
      csrfToken,
      expiresAt: expiresAt.toISOString(),
    };

    return reply.code(201).send({
      user: sessionUser,
      starterApiKey: {
        name: "Default Ingest Key",
        prefix: starterKey.prefix,
        key: starterKey.plaintext,
      },
    });
  });

  app.post("/api/auth/login", { preHandler: [authRateLimit] }, async (request, reply) => {
    const origin = request.headers.origin;
    if (!isAllowedOrigin(origin)) {
      return reply.code(403).send({ error: "invalid_origin", message: "Origin mismatch" });
    }

    const parsed = LoginRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "validation_error", issues: parsed.error.issues });
    }

    const userRow = (
      await db
        .select()
        .from(users)
        .where(eq(users.email, parsed.data.email.trim().toLowerCase()))
        .limit(1)
    )[0];
    if (!userRow || !verifyPassword(parsed.data.password, userRow.passwordHash)) {
      return reply.code(401).send({ error: "invalid_credentials", message: "Invalid email or password" });
    }

    const membership = (
      await db
        .select({
          workspaceId: workspaces.id,
          workspaceSlug: workspaces.slug,
          workspaceName: workspaces.name,
          role: workspaceMembers.role,
        })
        .from(workspaceMembers)
        .innerJoin(workspaces, eq(workspaceMembers.workspaceId, workspaces.id))
        .where(eq(workspaceMembers.userId, userRow.id))
        .limit(1)
    )[0];

    if (!membership) {
      return reply.code(403).send({ error: "no_workspace", message: "No workspace membership found" });
    }

    const rawToken = generateOpaqueToken();
    const csrfToken = generateOpaqueToken();
    const expiresAt = new Date(Date.now() + env.SESSION_TTL_HOURS * 60 * 60 * 1000);

    await db.insert(sessions).values({
      userId: userRow.id,
      workspaceId: membership.workspaceId,
      tokenHash: hashToken(rawToken),
      csrfToken,
      isDemo: false,
      expiresAt,
    });

    reply.setCookie(env.SESSION_COOKIE_NAME, rawToken, cookieOptions(expiresAt));

    const sessionUser: SessionUser = {
      id: userRow.id,
      email: userRow.email,
      workspaceId: membership.workspaceId,
      workspaceSlug: membership.workspaceSlug,
      workspaceName: membership.workspaceName,
      role: membership.role,
      isDemo: false,
      csrfToken,
      expiresAt: expiresAt.toISOString(),
    };
    return { user: sessionUser };
  });

  app.post("/api/auth/demo", async (request, reply) => {
    if (!env.DEMO_MODE) {
      return reply.code(404).send({ error: "demo_disabled", message: "Demo mode is disabled" });
    }

    const origin = request.headers.origin;
    if (!isAllowedOrigin(origin)) {
      return reply.code(403).send({ error: "invalid_origin", message: "Origin mismatch" });
    }

    const demoWs = (
      await db.select().from(workspaces).where(eq(workspaces.isDemo, true)).limit(1)
    )[0];
    const demoUser = (
      await db.select().from(users).where(eq(users.email, "demo@stratapulse.local")).limit(1)
    )[0];

    if (!demoWs || !demoUser) {
      return reply.code(503).send({ error: "demo_unseeded", message: "Demo workspace not seeded" });
    }

    const member = (
      await db
        .select()
        .from(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.workspaceId, demoWs.id),
            eq(workspaceMembers.userId, demoUser.id)
          )
        )
        .limit(1)
    )[0];

    if (!member) {
      return reply.code(503).send({ error: "demo_unseeded", message: "Demo membership missing" });
    }

    const rawToken = generateOpaqueToken();
    const csrfToken = generateOpaqueToken();
    const expiresAt = new Date(Date.now() + env.DEMO_SESSION_TTL_HOURS * 60 * 60 * 1000);

    await db.insert(sessions).values({
      userId: demoUser.id,
      workspaceId: demoWs.id,
      tokenHash: hashToken(rawToken),
      csrfToken,
      isDemo: true,
      expiresAt,
    });

    reply.setCookie(env.SESSION_COOKIE_NAME, rawToken, cookieOptions(expiresAt));

    const sessionUser: SessionUser = {
      id: demoUser.id,
      email: demoUser.email,
      workspaceId: demoWs.id,
      workspaceSlug: demoWs.slug,
      workspaceName: demoWs.name,
      role: member.role,
      isDemo: true,
      csrfToken,
      expiresAt: expiresAt.toISOString(),
    };
    return { user: sessionUser };
  });

  app.post(
    "/api/auth/logout",
    { preHandler: [requireAuth, requireCsrfAndOrigin] },
    async (request, reply) => {
      if (request.sessionId) {
        await db.delete(sessions).where(eq(sessions.id, request.sessionId));
      }
      reply.clearCookie(env.SESSION_COOKIE_NAME, { path: "/" });
      return { ok: true };
    }
  );

  app.get("/api/auth/me", { preHandler: [requireAuth] }, async (request) => {
    return { user: request.sessionUser };
  });
}
