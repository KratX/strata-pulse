import type { FastifyReply, FastifyRequest } from "fastify";
import { and, eq, gt } from "drizzle-orm";
import type { SessionUser, WorkspaceRole } from "@stratapulse/contracts";
import { db } from "../db/index.js";
import { sessions, users, workspaceMembers, workspaces } from "../db/schema.js";
import { env, isAllowedOrigin } from "../config.js";
import { hashToken, timingSafeStringEqual } from "../lib/crypto.js";

declare module "fastify" {
  interface FastifyRequest {
    sessionUser?: SessionUser;
    sessionId?: string;
  }
}

const ROLE_RANK: Record<WorkspaceRole, number> = {
  viewer: 1,
  operator: 2,
  admin: 3,
};

export async function loadSession(request: FastifyRequest): Promise<SessionUser | null> {
  const rawToken = request.cookies[env.SESSION_COOKIE_NAME];
  if (!rawToken) return null;

  const tokenHash = hashToken(rawToken);
  const now = new Date();

  const rows = await db
    .select({
      sessionId: sessions.id,
      userId: users.id,
      email: users.email,
      workspaceId: workspaces.id,
      workspaceSlug: workspaces.slug,
      workspaceName: workspaces.name,
      role: workspaceMembers.role,
      isDemo: sessions.isDemo,
      csrfToken: sessions.csrfToken,
      expiresAt: sessions.expiresAt,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .innerJoin(workspaces, eq(sessions.workspaceId, workspaces.id))
    .innerJoin(
      workspaceMembers,
      and(
        eq(workspaceMembers.workspaceId, sessions.workspaceId),
        eq(workspaceMembers.userId, sessions.userId)
      )
    )
    .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, now)))
    .limit(1);

  const row = rows[0];
  if (!row) return null;

  request.sessionId = row.sessionId;
  const sessionUser: SessionUser = {
    id: row.userId,
    email: row.email,
    workspaceId: row.workspaceId,
    workspaceSlug: row.workspaceSlug,
    workspaceName: row.workspaceName,
    role: row.role,
    isDemo: row.isDemo,
    csrfToken: row.csrfToken,
    expiresAt: row.expiresAt.toISOString(),
  };
  request.sessionUser = sessionUser;
  return sessionUser;
}

export async function requireAuth(
  request: FastifyRequest,
  reply: FastifyReply
): Promise<void> {
  const user = await loadSession(request);
  if (!user) {
    reply.code(401).send({ error: "unauthorized", message: "Authentication required" });
  }
}

export function requireRole(minRole: WorkspaceRole) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = request.sessionUser ?? (await loadSession(request));
    if (!user) {
      reply.code(401).send({ error: "unauthorized", message: "Authentication required" });
      return;
    }
    if (ROLE_RANK[user.role] < ROLE_RANK[minRole]) {
      reply.code(403).send({
        error: "forbidden",
        message: `Requires '${minRole}' role or higher`,
      });
    }
  };
}

export async function requireCsrfAndOrigin(
  request: FastifyRequest,
  reply: FastifyReply
): Promise<void> {
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return;

  const origin = request.headers.origin;
  if (!isAllowedOrigin(origin)) {
    reply.code(403).send({ error: "invalid_origin", message: "Origin mismatch" });
    return;
  }

  const user = request.sessionUser;
  if (!user) {
    reply.code(401).send({ error: "unauthorized" });
    return;
  }

  const csrfHeader = request.headers["x-csrf-token"];
  if (typeof csrfHeader !== "string" || !timingSafeStringEqual(csrfHeader, user.csrfToken)) {
    reply.code(403).send({ error: "invalid_csrf", message: "Missing or invalid CSRF token" });
  }
}
