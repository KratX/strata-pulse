import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { and, count, desc, eq, gt, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import {
  AlertMetricSchema,
  AlertOperatorSchema,
  AlertSeveritySchema,
  EnvironmentSchema,
  FREE_TIER_QUOTAS,
  IncidentStatusSchema,
  LATENCY_HISTOGRAM_BUCKETS_SEC,
  LoginRequestSchema,
  NotificationChannelTypeSchema,
  RegionSchema,
  SeveritySchema,
  SignupRequestSchema,
  TIME_RANGE_SECONDS,
  TimeRangeSchema,
  WorkspaceRoleSchema,
  calculatePromqlStepSeconds,
  type SessionUser,
  type WorkspaceRole,
} from "@stratapulse/contracts";
import type { WorkerEnv } from "./env.js";
import { isTrue } from "./env.js";
import {
  alertRules,
  alertSilences,
  apiKeys,
  auditEvents,
  createDb,
  dashboardPrefs,
  incidents,
  notificationChannels,
  notificationDeliveries,
  passwordResetTokens,
  probeResults,
  probes,
  services,
  sessions,
  users,
  workspaceInvites,
  workspaceMembers,
  workspaces,
} from "./db.js";
import {
  generateApiKeyWeb,
  hashPasswordWeb,
  randomToken,
  sha256Hex,
  timingSafeEqualStr,
  verifyPasswordWeb,
} from "./lib/crypto.js";
import {
  grafanaCheckReachable,
  grafanaLokiPush,
  grafanaLokiQuery,
  grafanaOtlpPushMetrics,
  grafanaPromQuery,
  grafanaPromRangeQuery,
} from "./lib/grafana.js";
import { deliverToChannel, maskWebhookUrl } from "./lib/notify.js";
import {
  generateDemoMetricsSeries,
  isSyntheticDemoEndpoint,
  seedAndTickDemoTelemetry,
  synthesizeDemoPoint,
} from "./lib/demo.js";
import { logqlForTenant, selector } from "./lib/queries.js";
import { handleMcpRpcMessage, MCP_PROTOCOL_VERSION, MCP_TOOLS } from "./lib/mcp.js";
import { checkEdgeRateLimit, getClientIp } from "./lib/rate-limit.js";
import { redactAttributes, redactLogBody } from "./lib/redact.js";
import { validateProbeUrlEdge } from "./lib/ssrf.js";
import { runScheduledChecks } from "./cron.js";

function rateLimitResponse(
  c: Context<{ Bindings: WorkerEnv; Variables: AppVars }>,
  key: string,
  limit: number,
  windowMs: number
) {
  const res = checkEdgeRateLimit(key, limit, windowMs);
  if (!res.allowed) {
    c.header("Retry-After", String(res.retryAfterSeconds));
    return c.json(
      {
        error: "rate_limited",
        message: `Too many requests. Try again in ${res.retryAfterSeconds}s.`,
      },
      429
    );
  }
  return null;
}

function normalizedWebOrigin(webOrigin: string): string {
  return webOrigin.replace(/\/+$/, "");
}

async function createAndSetSession(
  c: Context<{ Bindings: WorkerEnv; Variables: AppVars }>,
  db: ReturnType<typeof createDb>,
  userRow: { id: string; email: string },
  membership: { workspaceId: string; workspaceSlug: string; workspaceName: string; role: WorkspaceRole },
  isDemo = false
) {
  const rawToken = randomToken(32);
  const csrfToken = randomToken(24);
  const ttlHours = Number(isDemo ? (c.env.DEMO_SESSION_TTL_HOURS ?? 4) : (c.env.SESSION_TTL_HOURS ?? 24));
  const expiresAt = new Date(Date.now() + ttlHours * 3_600_000);
  await db.insert(sessions).values({
    userId: userRow.id,
    workspaceId: membership.workspaceId,
    tokenHash: await sha256Hex(rawToken),
    csrfToken,
    isDemo,
    expiresAt,
  });
  setCookie(c, c.env.SESSION_COOKIE_NAME ?? "sp_session", rawToken, {
    httpOnly: true,
    sameSite: "Lax",
    secure: c.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
  return {
    id: userRow.id,
    email: userRow.email,
    workspaceId: membership.workspaceId,
    workspaceSlug: membership.workspaceSlug,
    workspaceName: membership.workspaceName,
    role: membership.role,
    isDemo,
    csrfToken,
    expiresAt: expiresAt.toISOString(),
  } satisfies SessionUser;
}

const ROLE_RANK: Record<WorkspaceRole, number> = { viewer: 1, operator: 2, admin: 3 };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SERVICE_SLUG_RE = /^[a-z0-9-]{1,64}$/;
const ALLOWED_REGIONS = new Set(["us-east", "us-west", "eu-central", "ap-south"]);
const ALLOWED_SEVERITIES = new Set(["debug", "info", "warn", "error"]);

function isUuid(v: string): boolean {
  return UUID_RE.test(v);
}

function forceWorkspaceAttr(
  attrs: unknown,
  workspaceSlug: string
) {
  const cleaned = Array.isArray(attrs)
    ? attrs.filter(
        (a): a is { key: string; value: Record<string, unknown> } =>
          Boolean(a && typeof a === "object" && "key" in a && (a as { key?: unknown }).key !== "workspace_id")
      )
    : [];
  cleaned.push({ key: "workspace_id", value: { stringValue: workspaceSlug } });
  return cleaned;
}

function enforceOtlpMetricsWorkspace(payload: Record<string, unknown>, workspaceSlug: string): void {
  if (!Array.isArray(payload.resourceMetrics)) return;
  for (const rawRm of payload.resourceMetrics) {
    if (!rawRm || typeof rawRm !== "object") continue;
    const rm = rawRm as Record<string, unknown>;
    const resource = rm.resource && typeof rm.resource === "object" ? (rm.resource as Record<string, unknown>) : {};
    resource.attributes = forceWorkspaceAttr(resource.attributes, workspaceSlug);
    rm.resource = resource;
    if (!Array.isArray(rm.scopeMetrics)) continue;
    for (const rawSm of rm.scopeMetrics) {
      if (!rawSm || typeof rawSm !== "object") continue;
      const sm = rawSm as Record<string, unknown>;
      if (!Array.isArray(sm.metrics)) continue;
      for (const rawM of sm.metrics) {
        if (!rawM || typeof rawM !== "object") continue;
        const m = rawM as Record<string, unknown>;
        for (const key of ["gauge", "sum", "histogram", "exponentialHistogram", "summary"]) {
          const body = m[key] as { dataPoints?: unknown } | undefined;
          if (!body || typeof body !== "object" || !Array.isArray(body.dataPoints)) continue;
          for (const rawDp of body.dataPoints) {
            if (!rawDp || typeof rawDp !== "object") continue;
            const dp = rawDp as Record<string, unknown>;
            dp.attributes = forceWorkspaceAttr(dp.attributes, workspaceSlug);
          }
        }
      }
    }
  }
}

type AppVars = {
  sessionUser: SessionUser;
  sessionId: string;
};

const app = new Hono<{ Bindings: WorkerEnv; Variables: AppVars }>();

function slugify(name: string): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32);
  return `${base || "workspace"}-${randomToken(3).toLowerCase().replace(/[^a-z0-9]/g, "x")}`;
}

function isUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: unknown; cause?: { code?: unknown } };
  return e.code === "23505" || e.cause?.code === "23505";
}

function isOriginAllowed(origin: string | undefined, webOrigin: string): boolean {
  if (!origin) return true;
  try {
    const a = new URL(origin);
    const b = new URL(webOrigin);
    if (a.origin === b.origin) return true;
    const localPair =
      (a.hostname === "localhost" && b.hostname === "127.0.0.1") ||
      (a.hostname === "127.0.0.1" && b.hostname === "localhost");
    return localPair && a.port === b.port && a.protocol === b.protocol;
  } catch {
    return origin === webOrigin;
  }
}

async function getSession(c: Context<{ Bindings: WorkerEnv; Variables: AppVars }>) {
  const cookieName = c.env.SESSION_COOKIE_NAME ?? "sp_session";
  const raw = getCookie(c, cookieName);
  if (!raw) return null;
  const db = createDb(c.env.DATABASE_URL);
  const tokenHash = await sha256Hex(raw);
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
      and(eq(workspaceMembers.workspaceId, sessions.workspaceId), eq(workspaceMembers.userId, sessions.userId))
    )
    .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, new Date())))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  return {
    sessionId: row.sessionId,
    user: {
      id: row.userId,
      email: row.email,
      workspaceId: row.workspaceId,
      workspaceSlug: row.workspaceSlug,
      workspaceName: row.workspaceName,
      role: row.role,
      isDemo: row.isDemo,
      csrfToken: row.csrfToken,
      expiresAt: row.expiresAt.toISOString(),
    } satisfies SessionUser,
  };
}

function checkCsrf(c: { env: WorkerEnv; req: { header: (k: string) => string | undefined } }, user: SessionUser): boolean {
  if (!isOriginAllowed(c.req.header("origin"), c.env.WEB_ORIGIN)) return false;
  const token = c.req.header("x-csrf-token");
  return typeof token === "string" && timingSafeEqualStr(token, user.csrfToken);
}

// Health & readiness
app.get("/healthz", (c) =>
  c.json({ status: "ok", service: "stratapulse-worker", timestamp: new Date().toISOString() })
);

app.get("/readyz", async (c) => {
  const db = createDb(c.env.DATABASE_URL);
  const [pgOk, graf] = await Promise.all([
    db.select({ id: workspaces.id }).from(workspaces).limit(1).then(() => true).catch(() => false),
    grafanaCheckReachable(c.env),
  ]);
  const status = !pgOk ? "error" : !graf.prometheus || !graf.loki ? "degraded" : "ok";
  return c.json(
    {
      status,
      service: "stratapulse-worker",
      timestamp: new Date().toISOString(),
      checks: {
        postgres: pgOk ? "up" : "down",
        prometheus: graf.prometheus ? "up" : "down",
        loki: graf.loki ? "up" : "down",
      },
    },
    pgOk ? 200 : 503
  );
});

// Auth routes
app.post("/api/auth/signup", async (c) => {
  if (!isOriginAllowed(c.req.header("origin"), c.env.WEB_ORIGIN)) {
    return c.json({ error: "invalid_origin", message: "Origin mismatch" }, 403);
  }
  const limited = rateLimitResponse(c, `signup:${getClientIp(c.req.header.bind(c.req))}`, 10, 60 * 60_000);
  if (limited) return limited;
  const parsed = SignupRequestSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "validation_error", message: parsed.error.issues[0]?.message ?? "Invalid input" }, 400);
  }

  const db = createDb(c.env.DATABASE_URL);
  const email = parsed.data.email.trim().toLowerCase();
  const exists = (await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1))[0];
  if (exists) {
    return c.json({ error: "email_exists", message: "An account with that email already exists." }, 409);
  }

  const slug = slugify(parsed.data.workspaceName);
  const starterKey = await generateApiKeyWeb();
  const rawToken = randomToken(32);
  const csrfToken = randomToken(24);
  const expiresAt = new Date(Date.now() + Number(c.env.SESSION_TTL_HOURS ?? 24) * 3_600_000);

  let createdUser: { id: string; email: string } | undefined;
  try {
    [createdUser] = await db
      .insert(users)
      .values({ email, passwordHash: await hashPasswordWeb(parsed.data.password) })
      .returning({ id: users.id, email: users.email });
  } catch (err) {
    if (isUniqueViolation(err)) {
      return c.json({ error: "email_exists", message: "An account with that email already exists." }, 409);
    }
    return c.json({ error: "signup_failed" }, 500);
  }
  if (!createdUser) return c.json({ error: "signup_failed" }, 500);

  let ws: typeof workspaces.$inferSelect | undefined;
  try {
    [ws] = await db
      .insert(workspaces)
      .values({ name: parsed.data.workspaceName.trim(), slug, isDemo: false })
      .returning();
    if (!ws) throw new Error("workspace_insert_failed");

    await Promise.all([
      db.insert(workspaceMembers).values({ workspaceId: ws.id, userId: createdUser.id, role: "admin" }),
      db.insert(dashboardPrefs).values({ userId: createdUser.id, workspaceId: ws.id, layoutJson: {}, defaultTimeRange: "15m" }),
      db.insert(apiKeys).values({ workspaceId: ws.id, name: "Default Ingest Key", keyPrefix: starterKey.prefix, keyHash: starterKey.hash, createdBy: createdUser.id }),
      db.insert(sessions).values({ userId: createdUser.id, workspaceId: ws.id, tokenHash: await sha256Hex(rawToken), csrfToken, isDemo: false, expiresAt }),
      db.insert(auditEvents).values({ workspaceId: ws.id, actorType: "user", actorUserId: createdUser.id, action: "workspace.created", resourceType: "workspace", resourceId: ws.id, metadataJson: { source: "self-serve" } }),
    ]);
  } catch {
    if (ws) await db.delete(workspaces).where(eq(workspaces.id, ws.id)).catch(() => {});
    await db.delete(users).where(eq(users.id, createdUser.id)).catch(() => {});
    return c.json({ error: "signup_failed", message: "Could not initialize workspace. Please try again." }, 500);
  }

  setCookie(c, c.env.SESSION_COOKIE_NAME ?? "sp_session", rawToken, {
    httpOnly: true,
    sameSite: "Lax",
    secure: c.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });

  return c.json(
    {
      user: {
        id: createdUser.id,
        email: createdUser.email,
        workspaceId: ws.id,
        workspaceSlug: ws.slug,
        workspaceName: ws.name,
        role: "admin",
        isDemo: false,
        csrfToken,
        expiresAt: expiresAt.toISOString(),
      },
      starterApiKey: { name: "Default Ingest Key", prefix: starterKey.prefix, key: starterKey.plaintext },
    },
    201
  );
});

app.post("/api/auth/login", async (c) => {
  if (!isOriginAllowed(c.req.header("origin"), c.env.WEB_ORIGIN)) {
    return c.json({ error: "invalid_origin", message: "Origin mismatch" }, 403);
  }
  const limited = rateLimitResponse(c, `login:${getClientIp(c.req.header.bind(c.req))}`, 20, 60_000);
  if (limited) return limited;
  const parsed = LoginRequestSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "validation_error", message: "Invalid credentials" }, 400);

  const db = createDb(c.env.DATABASE_URL);
  const email = parsed.data.email.trim().toLowerCase();
  const userRow = (await db.select().from(users).where(eq(users.email, email)).limit(1))[0];
  if (!userRow || !(await verifyPasswordWeb(parsed.data.password, userRow.passwordHash))) {
    return c.json({ error: "invalid_credentials", message: "Invalid email or password" }, 401);
  }
  const membership = (
    await db
      .select({ workspaceId: workspaces.id, workspaceSlug: workspaces.slug, workspaceName: workspaces.name, role: workspaceMembers.role })
      .from(workspaceMembers)
      .innerJoin(workspaces, eq(workspaceMembers.workspaceId, workspaces.id))
      .where(eq(workspaceMembers.userId, userRow.id))
      .limit(1)
  )[0];
  if (!membership) return c.json({ error: "no_workspace" }, 403);

  const rawToken = randomToken(32);
  const csrfToken = randomToken(24);
  const expiresAt = new Date(Date.now() + Number(c.env.SESSION_TTL_HOURS ?? 24) * 3_600_000);
  await db.insert(sessions).values({
    userId: userRow.id,
    workspaceId: membership.workspaceId,
    tokenHash: await sha256Hex(rawToken),
    csrfToken,
    isDemo: false,
    expiresAt,
  });

  setCookie(c, c.env.SESSION_COOKIE_NAME ?? "sp_session", rawToken, {
    httpOnly: true,
    sameSite: "Lax",
    secure: c.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });

  return c.json({
    user: {
      id: userRow.id,
      email: userRow.email,
      workspaceId: membership.workspaceId,
      workspaceSlug: membership.workspaceSlug,
      workspaceName: membership.workspaceName,
      role: membership.role,
      isDemo: false,
      csrfToken,
      expiresAt: expiresAt.toISOString(),
    },
  });
});

app.post("/api/auth/demo", async (c) => {
  if (!isTrue(c.env.DEMO_MODE, true)) return c.json({ error: "demo_disabled", message: "Demo mode disabled" }, 404);
  if (!isOriginAllowed(c.req.header("origin"), c.env.WEB_ORIGIN)) {
    return c.json({ error: "invalid_origin", message: "Origin mismatch" }, 403);
  }
  const limited = rateLimitResponse(c, `demo:${getClientIp(c.req.header.bind(c.req))}`, 20, 60_000);
  if (limited) return limited;
  const db = createDb(c.env.DATABASE_URL);
  const demoWs = (await db.select().from(workspaces).where(eq(workspaces.isDemo, true)).limit(1))[0];
  const demoUser = (await db.select().from(users).where(eq(users.email, "demo@stratapulse.local")).limit(1))[0];
  if (!demoWs || !demoUser) return c.json({ error: "demo_unseeded", message: "Demo workspace not seeded" }, 503);

  const member = (
    await db
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(and(eq(workspaceMembers.workspaceId, demoWs.id), eq(workspaceMembers.userId, demoUser.id)))
      .limit(1)
  )[0];
  if (!member) return c.json({ error: "demo_unseeded", message: "Demo membership missing" }, 503);

  const rawToken = randomToken(32);
  const csrfToken = randomToken(24);
  const expiresAt = new Date(Date.now() + Number(c.env.DEMO_SESSION_TTL_HOURS ?? 4) * 3_600_000);
  await db.insert(sessions).values({
    userId: demoUser.id,
    workspaceId: demoWs.id,
    tokenHash: await sha256Hex(rawToken),
    csrfToken,
    isDemo: true,
    expiresAt,
  });

  setCookie(c, c.env.SESSION_COOKIE_NAME ?? "sp_session", rawToken, {
    httpOnly: true,
    sameSite: "Lax",
    secure: c.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });

  const demoSvcCount =
    (
      await db
        .select({ value: count() })
        .from(services)
        .where(eq(services.workspaceId, demoWs.id))
    )[0]?.value ?? 0;
  if (demoSvcCount < 2) {
    await seedAndTickDemoTelemetry(db, c.env, new Date()).catch(() => {});
  }

  return c.json({
    user: {
      id: demoUser.id,
      email: demoUser.email,
      workspaceId: demoWs.id,
      workspaceSlug: demoWs.slug,
      workspaceName: demoWs.name,
      role: member.role,
      isDemo: true,
      csrfToken,
      expiresAt: expiresAt.toISOString(),
    },
  });
});

app.get("/api/auth/me", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  return c.json({ user: sess.user });
});

app.post("/api/auth/logout", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  if (!checkCsrf(c, sess.user)) return c.json({ error: "invalid_csrf" }, 403);
  const db = createDb(c.env.DATABASE_URL);
  await db.delete(sessions).where(eq(sessions.id, sess.sessionId));
  deleteCookie(c, c.env.SESSION_COOKIE_NAME ?? "sp_session", { path: "/" });
  return c.json({ ok: true });
});

// Password reset (anti-enumeration; sends email only when RESEND_API_KEY is configured)
app.post("/api/auth/forgot-password", async (c) => {
  if (!isOriginAllowed(c.req.header("origin"), c.env.WEB_ORIGIN)) {
    return c.json({ error: "invalid_origin", message: "Origin mismatch" }, 403);
  }
  const limited = rateLimitResponse(c, `forgot:${getClientIp(c.req.header.bind(c.req))}`, 5, 15 * 60_000);
  if (limited) return limited;

  const parsed = z.object({ email: z.string().email() }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "validation_error", message: "Enter a valid email address." }, 400);

  const emailConfigured = Boolean(c.env.RESEND_API_KEY && c.env.RESEND_FROM_EMAIL);
  const db = createDb(c.env.DATABASE_URL);
  const email = parsed.data.email.trim().toLowerCase();

  try {
    const userRow = (await db.select({ id: users.id, email: users.email }).from(users).where(eq(users.email, email)).limit(1))[0];
    if (userRow && userRow.email !== "demo@stratapulse.local") {
      const rawToken = randomToken(32);
      const tokenHash = await sha256Hex(rawToken);
      const expiresAt = new Date(Date.now() + 60 * 60_000);
      // Supersede any previous unused reset tokens for this user before issuing a new one.
      await db
        .update(passwordResetTokens)
        .set({ usedAt: new Date() })
        .where(and(eq(passwordResetTokens.userId, userRow.id), isNull(passwordResetTokens.usedAt)));
      await db.insert(passwordResetTokens).values({ userId: userRow.id, tokenHash, expiresAt });

      if (emailConfigured) {
        const resetUrl = `${normalizedWebOrigin(c.env.WEB_ORIGIN)}/reset-password?token=${encodeURIComponent(rawToken)}`;
        await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${c.env.RESEND_API_KEY}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from: c.env.RESEND_FROM_EMAIL,
            to: [userRow.email],
            subject: "Reset your StrataPulse password",
            text: `Reset your password using this link (expires in 1 hour):\n\n${resetUrl}\n\nIf you did not request this, you can safely ignore this email.`,
          }),
          signal: AbortSignal.timeout(5000),
        }).catch(() => {});
      }
    }
  } catch {
    // Always return uniform anti-enumeration response.
  }

  return c.json({
    ok: true,
    emailConfigured,
    message: emailConfigured
      ? "If an account exists for that email, a password reset link has been sent."
      : "Reset email delivery is not configured on this deployment yet (missing RESEND_API_KEY / RESEND_FROM_EMAIL).",
  });
});

app.post("/api/auth/reset-password", async (c) => {
  if (!isOriginAllowed(c.req.header("origin"), c.env.WEB_ORIGIN)) {
    return c.json({ error: "invalid_origin", message: "Origin mismatch" }, 403);
  }
  const limited = rateLimitResponse(c, `reset:${getClientIp(c.req.header.bind(c.req))}`, 10, 15 * 60_000);
  if (limited) return limited;

  const parsed = z
    .object({ token: z.string().min(16).max(200), password: z.string().min(8).max(128) })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "validation_error", message: "Provide a valid reset token and a password of at least 8 characters." }, 400);
  }

  const db = createDb(c.env.DATABASE_URL);
  const tokenHash = await sha256Hex(parsed.data.token.trim());
  const now = new Date();
  const row = (
    await db
      .select()
      .from(passwordResetTokens)
      .where(and(eq(passwordResetTokens.tokenHash, tokenHash), isNull(passwordResetTokens.usedAt), gt(passwordResetTokens.expiresAt, now)))
      .limit(1)
  )[0];
  if (!row) {
    return c.json({ error: "invalid_token", message: "This reset link is invalid or has expired." }, 400);
  }

  const newHash = await hashPasswordWeb(parsed.data.password);
  await db.update(users).set({ passwordHash: newHash }).where(eq(users.id, row.userId));
  // Invalidate ALL unused reset tokens for this user, not just the one consumed.
  await db
    .update(passwordResetTokens)
    .set({ usedAt: now })
    .where(and(eq(passwordResetTokens.userId, row.userId), isNull(passwordResetTokens.usedAt)));
  await db.delete(sessions).where(eq(sessions.userId, row.userId));
  deleteCookie(c, c.env.SESSION_COOKIE_NAME ?? "sp_session", { path: "/" });
  return c.json({ ok: true, message: "Password updated. You can now sign in with your new password." });
});

// Workspace Invites
app.get("/api/invites", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  if (ROLE_RANK[sess.user.role] < ROLE_RANK.admin) return c.json({ error: "forbidden" }, 403);
  const db = createDb(c.env.DATABASE_URL);
  const rows = await db
    .select({
      id: workspaceInvites.id,
      email: workspaceInvites.email,
      role: workspaceInvites.role,
      expiresAt: workspaceInvites.expiresAt,
      acceptedAt: workspaceInvites.acceptedAt,
      createdAt: workspaceInvites.createdAt,
    })
    .from(workspaceInvites)
    .where(eq(workspaceInvites.workspaceId, sess.user.workspaceId))
    .orderBy(desc(workspaceInvites.createdAt))
    .limit(50)
    .catch(() => []);
  return c.json({ invites: rows });
});

app.post("/api/invites", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  if (ROLE_RANK[sess.user.role] < ROLE_RANK.admin || !checkCsrf(c, sess.user)) {
    return c.json({ error: "forbidden" }, 403);
  }
  const parsed = z
    .object({ email: z.string().email(), role: WorkspaceRoleSchema.default("operator") })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "validation_error", message: "Provide a valid email and role." }, 400);

  const db = createDb(c.env.DATABASE_URL);
  const now = new Date();
  const [memCntRow, pendingCntRow] = await Promise.all([
    db.select({ value: count() }).from(workspaceMembers).where(eq(workspaceMembers.workspaceId, sess.user.workspaceId)),
    db
      .select({ value: count() })
      .from(workspaceInvites)
      .where(
        and(
          eq(workspaceInvites.workspaceId, sess.user.workspaceId),
          isNull(workspaceInvites.acceptedAt),
          gt(workspaceInvites.expiresAt, now)
        )
      ),
  ]);
  const memCnt = (memCntRow[0]?.value ?? 0) + (pendingCntRow[0]?.value ?? 0);
  if (memCnt >= FREE_TIER_QUOTAS.maxMembers) {
    return c.json(
      {
        error: "quota_exceeded",
        message: `Workspace limit reached (${FREE_TIER_QUOTAS.maxMembers} members including pending invites).`,
      },
      409
    );
  }

  const rawToken = randomToken(32);
  const tokenHash = await sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + 7 * 24 * 3_600_000);
  const email = parsed.data.email.trim().toLowerCase();

  const [created] = await db
    .insert(workspaceInvites)
    .values({
      workspaceId: sess.user.workspaceId,
      email,
      role: parsed.data.role,
      tokenHash,
      invitedBy: sess.user.id,
      expiresAt,
    })
    .returning({
      id: workspaceInvites.id,
      email: workspaceInvites.email,
      role: workspaceInvites.role,
      expiresAt: workspaceInvites.expiresAt,
      acceptedAt: workspaceInvites.acceptedAt,
      createdAt: workspaceInvites.createdAt,
    });
  if (!created) return c.json({ error: "create_failed" }, 500);

  await db.insert(auditEvents).values({
    workspaceId: sess.user.workspaceId,
    actorType: "user",
    actorUserId: sess.user.id,
    action: "invite.created",
    resourceType: "invite",
    resourceId: created.id,
    metadataJson: { email, role: parsed.data.role },
  });

  const inviteUrl = `${normalizedWebOrigin(c.env.WEB_ORIGIN)}/invite/${encodeURIComponent(rawToken)}`;
  return c.json({ invite: created, inviteUrl }, 201);
});

app.delete("/api/invites/:id", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  if (ROLE_RANK[sess.user.role] < ROLE_RANK.admin || !checkCsrf(c, sess.user)) {
    return c.json({ error: "forbidden" }, 403);
  }
  const id = c.req.param("id");
  if (!isUuid(id)) return c.json({ error: "invalid_id" }, 400);
  const db = createDb(c.env.DATABASE_URL);
  const [del] = await db
    .delete(workspaceInvites)
    .where(and(eq(workspaceInvites.id, id), eq(workspaceInvites.workspaceId, sess.user.workspaceId)))
    .returning();
  return del ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404);
});

app.post("/api/auth/accept-invite", async (c) => {
  if (!isOriginAllowed(c.req.header("origin"), c.env.WEB_ORIGIN)) {
    return c.json({ error: "invalid_origin", message: "Origin mismatch" }, 403);
  }
  const limited = rateLimitResponse(c, `invite:${getClientIp(c.req.header.bind(c.req))}`, 15, 15 * 60_000);
  if (limited) return limited;

  const parsed = z
    .object({ token: z.string().min(16).max(200), password: z.string().min(8).max(128).optional() })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "validation_error", message: "Invalid invite token or password." }, 400);
  }

  const db = createDb(c.env.DATABASE_URL);
  const tokenHash = await sha256Hex(parsed.data.token.trim());
  const now = new Date();
  const inv = (
    await db
      .select({
        id: workspaceInvites.id,
        workspaceId: workspaceInvites.workspaceId,
        workspaceSlug: workspaces.slug,
        workspaceName: workspaces.name,
        email: workspaceInvites.email,
        role: workspaceInvites.role,
      })
      .from(workspaceInvites)
      .innerJoin(workspaces, eq(workspaceInvites.workspaceId, workspaces.id))
      .where(and(eq(workspaceInvites.tokenHash, tokenHash), isNull(workspaceInvites.acceptedAt), gt(workspaceInvites.expiresAt, now)))
      .limit(1)
  )[0];
  if (!inv) {
    return c.json({ error: "invalid_invite", message: "This invite link is invalid, already used, or expired." }, 404);
  }

  let userRow = (await db.select().from(users).where(eq(users.email, inv.email)).limit(1))[0];
  if (!userRow) {
    if (!parsed.data.password) {
      return c.json({ error: "password_required", message: "Choose a password (8+ characters) to finish creating your account." }, 400);
    }
    try {
      [userRow] = await db
        .insert(users)
        .values({ email: inv.email, passwordHash: await hashPasswordWeb(parsed.data.password) })
        .returning();
    } catch (err) {
      if (isUniqueViolation(err)) {
        return c.json({ error: "email_exists", message: "An account already exists for this email. Please sign in or enter your password." }, 409);
      }
      return c.json({ error: "accept_failed" }, 500);
    }
  } else {
    // Existing account: require EITHER a matching authenticated session OR valid password verification
    // so holding an invite URL alone cannot take over another user's account.
    const activeSess = await getSession(c);
    const sameSignedInUser = activeSess?.user.email.toLowerCase() === inv.email.toLowerCase();
    if (!sameSignedInUser) {
      if (!parsed.data.password) {
        return c.json(
          {
            error: "password_required",
            message: "An account already exists for this email. Enter your account password (or sign in first) to accept this invite.",
          },
          401
        );
      }
      const passwordOk = await verifyPasswordWeb(parsed.data.password, userRow.passwordHash);
      if (!passwordOk) {
        return c.json({ error: "invalid_credentials", message: "Incorrect password for the invited account." }, 401);
      }
    }
  }
  if (!userRow) return c.json({ error: "accept_failed" }, 500);

  const alreadyMember = (
    await db
      .select({ userId: workspaceMembers.userId })
      .from(workspaceMembers)
      .where(and(eq(workspaceMembers.workspaceId, inv.workspaceId), eq(workspaceMembers.userId, userRow.id)))
      .limit(1)
  )[0];
  // Claim the invite atomically before inserting membership so concurrent replays cannot both succeed.
  const [claimed] = await db
    .update(workspaceInvites)
    .set({ acceptedAt: now })
    .where(and(eq(workspaceInvites.id, inv.id), isNull(workspaceInvites.acceptedAt)))
    .returning({ id: workspaceInvites.id });
  if (!claimed) {
    return c.json({ error: "invite_already_used", message: "This invite link has already been used." }, 409);
  }

  if (!alreadyMember) {
    const memCnt =
      (await db.select({ value: count() }).from(workspaceMembers).where(eq(workspaceMembers.workspaceId, inv.workspaceId)))[0]
        ?.value ?? 0;
    if (memCnt >= FREE_TIER_QUOTAS.maxMembers) {
      await db.update(workspaceInvites).set({ acceptedAt: null }).where(eq(workspaceInvites.id, inv.id)).catch(() => {});
      return c.json({ error: "quota_exceeded", message: `Workspace limit reached (${FREE_TIER_QUOTAS.maxMembers} members).` }, 409);
    }
  }

  await db
    .insert(workspaceMembers)
    .values({ workspaceId: inv.workspaceId, userId: userRow.id, role: inv.role })
    .onConflictDoUpdate({ target: [workspaceMembers.workspaceId, workspaceMembers.userId], set: { role: inv.role } });

  const sessionUser = await createAndSetSession(
    c,
    db,
    { id: userRow.id, email: userRow.email },
    { workspaceId: inv.workspaceId, workspaceSlug: inv.workspaceSlug, workspaceName: inv.workspaceName, role: inv.role },
    false
  );
  return c.json({ user: sessionUser }, 200);
});

// GitHub OAuth (cleanly returns 501 when GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET are not configured)
app.get("/api/auth/oauth/github", async (c) => {
  const clientId = c.env.GITHUB_CLIENT_ID;
  const clientSecret = c.env.GITHUB_CLIENT_SECRET;
  const configured = Boolean(clientId && clientSecret);
  if (c.req.query("check") === "1") {
    return c.json({ configured });
  }
  if (!configured || !clientId || !clientSecret) {
    return c.json(
      {
        error: "oauth_not_configured",
        message: "GitHub sign-in is not configured on this deployment (set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET secrets on the Worker).",
      },
      501
    );
  }
  const state = randomToken(24);
  setCookie(c, "sp_oauth_state", state, {
    httpOnly: true,
    sameSite: "Lax",
    secure: c.env.NODE_ENV === "production",
    path: "/",
    maxAge: 600,
  });
  const redirectUri = `${normalizedWebOrigin(c.env.WEB_ORIGIN)}/api/auth/oauth/github/callback`;
  const url = new URL("https://github.com/login/oauth/authorize");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("scope", "user:email");
  url.searchParams.set("state", state);
  return c.redirect(url.toString(), 302);
});

app.get("/api/auth/oauth/github/callback", async (c) => {
  const clientId = c.env.GITHUB_CLIENT_ID;
  const clientSecret = c.env.GITHUB_CLIENT_SECRET;
  const webOrigin = normalizedWebOrigin(c.env.WEB_ORIGIN);
  if (!clientId || !clientSecret) {
    return c.json({ error: "oauth_not_configured", message: "GitHub OAuth credentials are not set." }, 501);
  }
  const code = c.req.query("code");
  const state = c.req.query("state");
  const expectedState = getCookie(c, "sp_oauth_state");
  deleteCookie(c, "sp_oauth_state", { path: "/" });
  if (!code || !state || !expectedState || !timingSafeEqualStr(state, expectedState)) {
    return c.redirect(`${webOrigin}/login?error=oauth_state_invalid`, 302);
  }

  try {
    const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: `${webOrigin}/api/auth/oauth/github/callback`,
      }),
      signal: AbortSignal.timeout(5000),
    });
    const tokenData = (await tokenRes.json().catch(() => ({}))) as { access_token?: string };
    if (!tokenData.access_token) {
      return c.redirect(`${webOrigin}/login?error=oauth_token_failed`, 302);
    }

    const emailRes = await fetch("https://api.github.com/user/emails", {
      headers: {
        Authorization: `Bearer ${tokenData.access_token}`,
        Accept: "application/vnd.github+json",
        "User-Agent": "StrataPulse-OAuth/1.0",
      },
      signal: AbortSignal.timeout(5000),
    });
    const emails = (await emailRes.json().catch(() => [])) as Array<{
      email: string;
      primary: boolean;
      verified: boolean;
    }>;
    const primary = emails.find((e) => e.primary && e.verified) ?? emails.find((e) => e.verified);
    if (!primary?.email) {
      return c.redirect(`${webOrigin}/login?error=oauth_no_verified_email`, 302);
    }

    const email = primary.email.trim().toLowerCase();
    const db = createDb(c.env.DATABASE_URL);
    let userRow = (await db.select().from(users).where(eq(users.email, email)).limit(1))[0];
    let membership: { workspaceId: string; workspaceSlug: string; workspaceName: string; role: WorkspaceRole } | undefined;

    if (!userRow) {
      const randomPass = randomToken(32);
      try {
        [userRow] = await db
          .insert(users)
          .values({ email, passwordHash: await hashPasswordWeb(randomPass) })
          .returning();
      } catch {
        return c.redirect(`${webOrigin}/login?error=oauth_signup_failed`, 302);
      }
      if (!userRow) return c.redirect(`${webOrigin}/login?error=oauth_signup_failed`, 302);
      let createdWs: typeof workspaces.$inferSelect | undefined;
      try {
        const wsName = `${email.split("@")[0] ?? "user"}'s Workspace`;
        [createdWs] = await db.insert(workspaces).values({ name: wsName, slug: slugify(wsName), isDemo: false }).returning();
        if (!createdWs) throw new Error("workspace_insert_failed");
        const starterKey = await generateApiKeyWeb();
        await Promise.all([
          db.insert(workspaceMembers).values({ workspaceId: createdWs.id, userId: userRow.id, role: "admin" }),
          db.insert(dashboardPrefs).values({ userId: userRow.id, workspaceId: createdWs.id, layoutJson: {}, defaultTimeRange: "15m" }),
          db.insert(apiKeys).values({ workspaceId: createdWs.id, name: "Default Ingest Key", keyPrefix: starterKey.prefix, keyHash: starterKey.hash, createdBy: userRow.id }),
        ]);
        membership = { workspaceId: createdWs.id, workspaceSlug: createdWs.slug, workspaceName: createdWs.name, role: "admin" };
      } catch {
        if (createdWs) await db.delete(workspaces).where(eq(workspaces.id, createdWs.id)).catch(() => {});
        await db.delete(users).where(eq(users.id, userRow.id)).catch(() => {});
        return c.redirect(`${webOrigin}/login?error=oauth_signup_failed`, 302);
      }
    } else {
      membership = (
        await db
          .select({ workspaceId: workspaces.id, workspaceSlug: workspaces.slug, workspaceName: workspaces.name, role: workspaceMembers.role })
          .from(workspaceMembers)
          .innerJoin(workspaces, eq(workspaceMembers.workspaceId, workspaces.id))
          .where(eq(workspaceMembers.userId, userRow.id))
          .limit(1)
      )[0];
      if (!membership) return c.redirect(`${webOrigin}/login?error=no_workspace`, 302);
    }

    await createAndSetSession(c, db, { id: userRow.id, email: userRow.email }, membership, false);
    return c.redirect(`${webOrigin}/app`, 302);
  } catch {
    return c.redirect(`${webOrigin}/login?error=oauth_failed`, 302);
  }
});

// Public API-key-authenticated multi-tenant ingest proxy (redacts BEFORE Grafana Cloud Loki!)
app.post("/api/ingest/:kind", async (c) => {
  const kind = c.req.param("kind");
  if (kind !== "metrics" && kind !== "logs") return c.json({ error: "not_found" }, 404);
  const auth = c.req.header("authorization") ?? "";
  const rawKey = auth.toLowerCase().startsWith("bearer ")
    ? auth.slice(7).trim()
    : (c.req.header("x-api-key") ?? "").trim();
  if (!rawKey.startsWith("sp_live_")) {
    return c.json({ error: "invalid_api_key", message: "Provide a valid sp_live_ API key." }, 401);
  }

  const keyHash = await sha256Hex(rawKey);
  const limited = rateLimitResponse(c, `ingest:${keyHash.slice(0, 16)}`, 300, 60_000);
  if (limited) return limited;

  const db = createDb(c.env.DATABASE_URL);
  const found = (
    await db
      .select({ keyId: apiKeys.id, workspaceSlug: workspaces.slug })
      .from(apiKeys)
      .innerJoin(workspaces, eq(apiKeys.workspaceId, workspaces.id))
      .where(and(eq(apiKeys.keyHash, keyHash), isNull(apiKeys.revokedAt)))
      .limit(1)
  )[0];
  if (!found) return c.json({ error: "invalid_api_key" }, 401);

  const payload = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!payload || typeof payload !== "object") return c.json({ error: "invalid_payload" }, 400);

  if (kind === "logs" && Array.isArray(payload.resourceLogs)) {
    const MAX_LOG_RECORDS = 500;
    const streams: Array<{ stream: Record<string, string>; values: Array<[string, string]> }> = [];
    for (const rl of payload.resourceLogs as Array<Record<string, unknown>>) {
      const scopeLogs = Array.isArray(rl.scopeLogs) ? (rl.scopeLogs as Array<Record<string, unknown>>) : [];
      for (const sl of scopeLogs) {
        const records = Array.isArray(sl.logRecords) ? (sl.logRecords as Array<Record<string, unknown>>) : [];
        for (const lr of records) {
          if (streams.length >= MAX_LOG_RECORDS) {
            return c.json(
              { error: "payload_too_large", message: `Maximum ${MAX_LOG_RECORDS} log records per request.` },
              413
            );
          }
          const attrs = redactAttributes(lr.attributes as Array<{ key: string; value: Record<string, unknown> }> | undefined);
          const getAttr = (k: string) =>
            String(attrs.find((a) => a.key === k)?.value?.stringValue ?? "");
          const rawBody =
            typeof (lr.body as { stringValue?: string } | undefined)?.stringValue === "string"
              ? (lr.body as { stringValue: string }).stringValue
              : JSON.stringify(lr.body ?? {});
          const safeBody = redactLogBody(rawBody);
          const rawTs = typeof lr.timeUnixNano === "string" ? lr.timeUnixNano.trim() : "";
          // Reject epoch-0 / pre-2001 timestamps that Loki drops anyway.
          const tsNs = /^[1-9]\d{18}$/.test(rawTs) ? rawTs : `${BigInt(Date.now()) * 1_000_000n}`;
          const rawService = getAttr("service").trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
          const rawEnv = getAttr("environment").trim().toLowerCase();
          const rawRegion = getAttr("region").trim().toLowerCase();
          const rawSeverity = (getAttr("severity") || String(lr.severityText ?? "info")).trim().toLowerCase();
          streams.push({
            stream: {
              workspace_id: found.workspaceSlug,
              service: rawService && SERVICE_SLUG_RE.test(rawService) ? rawService : "app",
              environment: rawEnv === "staging" ? "staging" : "prod",
              region: ALLOWED_REGIONS.has(rawRegion) ? rawRegion : "us-east",
              severity: ALLOWED_SEVERITIES.has(rawSeverity) ? rawSeverity : "info",
            },
            values: [[tsNs, safeBody]],
          });
        }
      }
    }
    if (streams.length === 0) {
      return c.json({ error: "empty_payload", message: "No logRecords found in resourceLogs." }, 400);
    }
    const ok = await grafanaLokiPush(c.env, streams);
    await db.update(apiKeys).set({ lastUsedAt: new Date() }).where(eq(apiKeys.id, found.keyId));
    return ok ? c.json({ accepted: true, count: streams.length, workspace: found.workspaceSlug }, 202) : c.json({ error: "loki_push_failed" }, 502);
  }

  enforceOtlpMetricsWorkspace(payload, found.workspaceSlug);
  const ok = await grafanaOtlpPushMetrics(c.env, payload);
  await db.update(apiKeys).set({ lastUsedAt: new Date() }).where(eq(apiKeys.id, found.keyId));
  return ok
    ? c.json({ accepted: true, workspace: found.workspaceSlug }, 202)
    : c.json({ error: "otlp_not_configured", message: "Set GRAFANA_OTLP_URL and GRAFANA_OTLP_AUTH secrets." }, 501);
});

// Single-snapshot SSE endpoint with `retry: 5000` so EventSource auto-polls every 5s on Workers Free!
app.get("/api/stream", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  const envParam = EnvironmentSchema.catch("prod").parse(c.req.query("env"));
  const rangeParam = TimeRangeSchema.catch("15m").parse(c.req.query("range"));
  const regionParam = RegionSchema.optional().catch(undefined).parse(c.req.query("region"));
  const serviceParam = c.req.query("service") || undefined;

  const lines: string[] = [
    "retry: 5000",
    `event: heartbeat\ndata: ${JSON.stringify({ ts: new Date().toISOString() })}\n`,
  ];

  try {
    const sel = selector({
      workspace_id: sess.user.workspaceSlug,
      environment: envParam,
      region: regionParam,
      service: serviceParam,
    });
    const nowSec = Math.floor(Date.now() / 1000);
    const [p95, rps] = await Promise.all([
      grafanaPromQuery(c.env, `histogram_quantile(0.95, sum by (le) (rate(http_server_request_duration_seconds_bucket${sel}[5m]))) * 1000`),
      grafanaPromQuery(c.env, `sum(rate(http_server_requests_total${sel}[1m]))`),
    ]);
    const val = (v: typeof p95) => {
      const n = Number(v[0]?.value?.[1]);
      return Number.isFinite(n) ? Number(n.toFixed(3)) : null;
    };
    const p95Val = val(p95);
    const rpsVal = val(rps);
    if (sess.user.isDemo && envParam === "prod" && p95Val === null && rpsVal === null) {
      // Snap synthetic demo SSE timestamps to 15s grid so they align cleanly with range snapshots
      const alignedSec = Math.floor(nowSec / 15) * 15;
      const synth = synthesizeDemoPoint(alignedSec, regionParam, serviceParam);
      lines.push(
        `event: metrics\ndata: ${JSON.stringify({
          ts: new Date().toISOString(),
          range: rangeParam,
          source: "demo-synthetic",
          points: [
            { metric: "p50_ms", timestamp: alignedSec, value: synth.p50 },
            { metric: "p95_ms", timestamp: alignedSec, value: synth.p95 },
            { metric: "p99_ms", timestamp: alignedSec, value: synth.p99 },
            { metric: "rps", timestamp: alignedSec, value: synth.rps },
            { metric: "error_rate", timestamp: alignedSec, value: synth.errorRate },
          ],
        })}\n`
      );
    } else {
      lines.push(
        `event: metrics\ndata: ${JSON.stringify({
          ts: new Date().toISOString(),
          range: rangeParam,
          points: [
            { metric: "p95_ms", timestamp: nowSec, value: p95Val },
            { metric: "rps", timestamp: nowSec, value: rpsVal },
          ],
        })}\n`
      );
    }
  } catch {
    if (sess.user.isDemo && envParam === "prod") {
      const alignedSec = Math.floor(Math.floor(Date.now() / 1000) / 15) * 15;
      const synth = synthesizeDemoPoint(alignedSec, regionParam, serviceParam);
      lines.push(
        `event: metrics\ndata: ${JSON.stringify({
          ts: new Date().toISOString(),
          range: rangeParam,
          source: "demo-synthetic",
          points: [
            { metric: "p50_ms", timestamp: alignedSec, value: synth.p50 },
            { metric: "p95_ms", timestamp: alignedSec, value: synth.p95 },
            { metric: "p99_ms", timestamp: alignedSec, value: synth.p99 },
            { metric: "rps", timestamp: alignedSec, value: synth.rps },
            { metric: "error_rate", timestamp: alignedSec, value: synth.errorRate },
          ],
        })}\n`
      );
    }
  }

  return new Response(lines.join("\n") + "\n", {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
    },
  });
});

// Services & Probes
app.get("/api/services", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  const db = createDb(c.env.DATABASE_URL);
  const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const [svcRows, activeInc] = await Promise.all([
    db.select().from(services).where(eq(services.workspaceId, sess.user.workspaceId)),
    db.select().from(incidents).where(and(eq(incidents.workspaceId, sess.user.workspaceId), inArray(incidents.status, ["open", "acknowledged"]))),
  ]);

  // Query recent checks per service so high-frequency services never starve quieter ones.
  const perServiceEntries = await Promise.all(
    svcRows.map(async (s) => {
      const rows = await db
        .select()
        .from(probeResults)
        .where(
          and(
            eq(probeResults.workspaceId, sess.user.workspaceId),
            eq(probeResults.serviceId, s.id),
            gt(probeResults.checkedAt, since24h)
          )
        )
        .orderBy(desc(probeResults.checkedAt))
        .limit(48)
        .catch(() => [] as Array<typeof probeResults.$inferSelect>);
      return [s.id, rows] as const;
    })
  );
  const byService = new Map<string, Array<typeof probeResults.$inferSelect>>(perServiceEntries);

  return c.json({
    services: svcRows.map((s) => {
      const incCount = activeInc.filter((i) => i.serviceId === s.id).length;
      const rows = byService.get(s.id) ?? [];
      const availability =
        rows.length > 0 ? Number((rows.filter((r) => r.ok).length / rows.length).toFixed(4)) : null;
      const latest = rows[0] ?? null;
      const history = rows
        .slice(0, 24)
        .reverse()
        .map((r) => ({
          ok: r.ok,
          statusCode: r.statusCode,
          durationMs: r.durationMs,
          region: r.region,
          checkedAt: r.checkedAt.toISOString(),
        }));
      const status =
        incCount > 0
          ? "firing"
          : availability !== null
            ? availability < 0.99
              ? "degraded"
              : "healthy"
            : "no_data";
      return {
        id: s.id,
        name: s.name,
        slug: s.slug,
        environment: s.environment,
        tags: s.tags,
        status,
        activeIncidents: incCount,
        availability,
        lastLatencyMs: latest?.durationMs ?? null,
        lastCheckedAt: latest?.checkedAt.toISOString() ?? null,
        history,
        lastUpdatedAt: new Date().toISOString(),
      };
    }),
    activeFaults: [],
  });
});

app.post("/api/services", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  if (ROLE_RANK[sess.user.role] < ROLE_RANK.admin || !checkCsrf(c, sess.user)) return c.json({ error: "forbidden" }, 403);
  const parsed = z.object({
    name: z.string().trim().min(2).max(80),
    slug: z.string().trim().min(2).max(64).regex(/^[a-z0-9-]+$/),
    environment: EnvironmentSchema.default("prod"),
  }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "validation_error" }, 400);

  const db = createDb(c.env.DATABASE_URL);
  const cnt = (await db.select({ value: count() }).from(services).where(eq(services.workspaceId, sess.user.workspaceId)))[0]?.value ?? 0;
  if (cnt >= FREE_TIER_QUOTAS.maxServices) return c.json({ error: "quota_exceeded", message: `Workspace limit reached (${FREE_TIER_QUOTAS.maxServices} services).` }, 409);
  try {
    const [created] = await db.insert(services).values({ ...parsed.data, workspaceId: sess.user.workspaceId }).returning();
    return c.json({ service: created }, 201);
  } catch (err) {
    if (isUniqueViolation(err)) {
      return c.json({ error: "service_exists", message: `Service "${parsed.data.slug}" already exists in ${parsed.data.environment}.` }, 409);
    }
    return c.json({ error: "create_failed", message: "Could not create service." }, 500);
  }
});

app.delete("/api/services/:id", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  if (ROLE_RANK[sess.user.role] < ROLE_RANK.admin || !checkCsrf(c, sess.user)) return c.json({ error: "forbidden" }, 403);
  const id = c.req.param("id");
  if (!isUuid(id)) return c.json({ error: "invalid_id" }, 400);
  const db = createDb(c.env.DATABASE_URL);
  const [del] = await db.delete(services).where(and(eq(services.id, id), eq(services.workspaceId, sess.user.workspaceId))).returning();
  return del ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404);
});

app.get("/api/probes", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  const db = createDb(c.env.DATABASE_URL);
  const probeRows = await db.select().from(probes).where(eq(probes.workspaceId, sess.user.workspaceId));
  const perProbeEntries = await Promise.all(
    probeRows.map(async (p) => {
      const rows = await db
        .select()
        .from(probeResults)
        .where(and(eq(probeResults.workspaceId, sess.user.workspaceId), eq(probeResults.probeId, p.id)))
        .orderBy(desc(probeResults.checkedAt))
        .limit(16)
        .catch(() => [] as Array<typeof probeResults.$inferSelect>);
      return [p.id, rows] as const;
    })
  );
  const byProbe = new Map<string, Array<typeof probeResults.$inferSelect>>(perProbeEntries);
  return c.json({
    probes: probeRows.map((p) => {
      const rows = byProbe.get(p.id) ?? [];
      const latest = rows[0] ?? null;
      return {
        ...p,
        lastCheck: latest
          ? {
              ok: latest.ok,
              statusCode: latest.statusCode,
              durationMs: latest.durationMs,
              errorMessage: latest.errorMessage,
              checkedAt: latest.checkedAt.toISOString(),
            }
          : null,
        history: rows
          .slice(0, 16)
          .reverse()
          .map((r) => ({
            ok: r.ok,
            statusCode: r.statusCode,
            durationMs: r.durationMs,
            checkedAt: r.checkedAt.toISOString(),
          })),
      };
    }),
  });
});

app.post("/api/probes", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  if (ROLE_RANK[sess.user.role] < ROLE_RANK.admin || !checkCsrf(c, sess.user)) return c.json({ error: "forbidden" }, 403);
  const parsed = z.object({
    serviceId: z.string().uuid(),
    region: RegionSchema,
    endpoint: z.string().url(),
    timeoutMs: z.number().int().min(200).max(5000).default(2500),
  }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "validation_error" }, 400);
  const ssrf = validateProbeUrlEdge(parsed.data.endpoint);
  if (!ssrf.ok) return c.json({ error: "invalid_probe_url", message: ssrf.reason }, 400);
  const db = createDb(c.env.DATABASE_URL);
  const svc = (await db.select({ id: services.id }).from(services).where(and(eq(services.id, parsed.data.serviceId), eq(services.workspaceId, sess.user.workspaceId))).limit(1))[0];
  if (!svc) return c.json({ error: "not_found", message: "Service not found in this workspace." }, 404);
  const prbCnt = (await db.select({ value: count() }).from(probes).where(eq(probes.workspaceId, sess.user.workspaceId)))[0]?.value ?? 0;
  if (prbCnt >= FREE_TIER_QUOTAS.maxProbes) return c.json({ error: "quota_exceeded", message: `Workspace limit reached (${FREE_TIER_QUOTAS.maxProbes} probes).` }, 409);
  const [created] = await db.insert(probes).values({ ...parsed.data, workspaceId: sess.user.workspaceId, intervalSeconds: 60 }).returning();
  return c.json({ probe: created }, 201);
});

app.patch("/api/probes/:id", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  if (ROLE_RANK[sess.user.role] < ROLE_RANK.admin || !checkCsrf(c, sess.user)) return c.json({ error: "forbidden" }, 403);
  const id = c.req.param("id");
  if (!isUuid(id)) return c.json({ error: "invalid_id" }, 400);
  const parsed = z.object({
    enabled: z.boolean().optional(),
    endpoint: z.string().url().optional(),
    timeoutMs: z.number().int().min(200).max(5000).optional(),
  }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "validation_error" }, 400);
  if (parsed.data.endpoint) {
    const ssrf = validateProbeUrlEdge(parsed.data.endpoint);
    if (!ssrf.ok) return c.json({ error: "invalid_probe_url", message: ssrf.reason }, 400);
  }
  const db = createDb(c.env.DATABASE_URL);
  const [updated] = await db
    .update(probes)
    .set(parsed.data)
    .where(and(eq(probes.id, id), eq(probes.workspaceId, sess.user.workspaceId)))
    .returning();
  return updated ? c.json({ probe: updated }) : c.json({ error: "not_found" }, 404);
});

app.post("/api/probes/:id/run", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  if (ROLE_RANK[sess.user.role] < ROLE_RANK.operator || !checkCsrf(c, sess.user)) {
    return c.json({ error: "forbidden" }, 403);
  }
  const limited = rateLimitResponse(c, `probe-run:${sess.user.id}`, 15, 60_000);
  if (limited) return limited;
  const id = c.req.param("id");
  if (!isUuid(id)) return c.json({ error: "invalid_id" }, 400);
  const db = createDb(c.env.DATABASE_URL);
  const probe = (
    await db
      .select()
      .from(probes)
      .where(and(eq(probes.id, id), eq(probes.workspaceId, sess.user.workspaceId)))
      .limit(1)
  )[0];
  if (!probe) return c.json({ error: "not_found" }, 404);

  const checkedAt = new Date();
  if (isSyntheticDemoEndpoint(probe.endpoint)) {
    const durationMs = 45 + Math.floor(Math.random() * 65);
    await db
      .insert(probeResults)
      .values({
        workspaceId: probe.workspaceId,
        serviceId: probe.serviceId,
        probeId: probe.id,
        region: probe.region,
        ok: true,
        statusCode: 200,
        durationMs,
        errorMessage: null,
        checkedAt,
      })
      .catch(() => {});
    return c.json({ ok: true, statusCode: 200, durationMs, errorMessage: null, checkedAt: checkedAt.toISOString() });
  }

  const ssrf = validateProbeUrlEdge(probe.endpoint);
  let ok = false;
  let statusCode = 0;
  let durationMs = 0;
  let errorMessage: string | null = null;

  if (!ssrf.ok) {
    errorMessage = `Blocked by SSRF policy: ${ssrf.reason}`;
  } else {
    const t0 = performance.now();
    try {
      const res = await fetch(probe.endpoint, {
        method: probe.method,
        redirect: "manual",
        signal: AbortSignal.timeout(Math.min(5000, probe.timeoutMs)),
        headers: { "User-Agent": "StrataPulse-EdgeProber/1.0" },
      });
      durationMs = Math.max(0, Math.round(performance.now() - t0));
      statusCode = res.status;
      ok = res.status === probe.expectedStatus;
      if (!ok) errorMessage = `Expected HTTP ${probe.expectedStatus}, got ${res.status}`;
      await res.body?.cancel().catch(() => {});
    } catch (err) {
      durationMs = Math.max(0, Math.round(performance.now() - t0));
      errorMessage = err instanceof Error ? err.message : "Probe request failed";
    }
  }

  await db
    .insert(probeResults)
    .values({
      workspaceId: probe.workspaceId,
      serviceId: probe.serviceId,
      probeId: probe.id,
      region: probe.region,
      ok,
      statusCode,
      durationMs,
      errorMessage,
      checkedAt,
    })
    .catch(() => {});

  return c.json({
    ok,
    statusCode,
    durationMs,
    errorMessage,
    checkedAt: checkedAt.toISOString(),
  });
});

app.delete("/api/probes/:id", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  if (ROLE_RANK[sess.user.role] < ROLE_RANK.admin || !checkCsrf(c, sess.user)) return c.json({ error: "forbidden" }, 403);
  const id = c.req.param("id");
  if (!isUuid(id)) return c.json({ error: "invalid_id" }, 400);
  const db = createDb(c.env.DATABASE_URL);
  const [del] = await db.delete(probes).where(and(eq(probes.id, id), eq(probes.workspaceId, sess.user.workspaceId))).returning();
  return del ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404);
});

// Metrics & Logs
app.get("/api/metrics/latency", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  const range = TimeRangeSchema.catch("15m").parse(c.req.query("range"));
  const environment = EnvironmentSchema.catch("prod").parse(c.req.query("env"));
  const region = RegionSchema.optional().catch(undefined).parse(c.req.query("region"));
  const rawService = c.req.query("service");
  const service = rawService && SERVICE_SLUG_RE.test(rawService) ? rawService : undefined;
  const rangeSec = TIME_RANGE_SECONDS[range];
  const stepSec = calculatePromqlStepSeconds(rangeSec, { minStepSeconds: 15, targetPoints: 600 });
  const endSec = Math.floor(Date.now() / 1000);
  const startSec = endSec - rangeSec;
  const sel = selector({ workspace_id: sess.user.workspaceSlug, environment, region, service });
  const mapVals = (arr: Array<{ values: Array<[number, string]> }>) =>
    (arr[0]?.values ?? []).map(([t, s]) => ({ t, v: Number.isFinite(Number(s)) ? Number(Number(s).toFixed(3)) : null }));

  try {
    const [p50, p95, p99, hist] = await Promise.all([
      grafanaPromRangeQuery(c.env, `histogram_quantile(0.50, sum by (le) (rate(http_server_request_duration_seconds_bucket${sel}[5m]))) * 1000`, startSec, endSec, stepSec),
      grafanaPromRangeQuery(c.env, `histogram_quantile(0.95, sum by (le) (rate(http_server_request_duration_seconds_bucket${sel}[5m]))) * 1000`, startSec, endSec, stepSec),
      grafanaPromRangeQuery(c.env, `histogram_quantile(0.99, sum by (le) (rate(http_server_request_duration_seconds_bucket${sel}[5m]))) * 1000`, startSec, endSec, stepSec),
      grafanaPromQuery(c.env, `sum by (le) (increase(http_server_request_duration_seconds_bucket${sel}[${rangeSec}s]))`).catch(() => []),
    ]);
    const cumByLe = new Map<string, number>();
    for (const row of hist) {
      const le = row.metric.le;
      const val = Number(row.value?.[1]);
      if (le !== undefined && Number.isFinite(val)) cumByLe.set(le, val);
    }
    let prev = 0;
    const histogram = LATENCY_HISTOGRAM_BUCKETS_SEC.map((b) => {
      const key = String(b);
      const cum = cumByLe.get(key) ?? prev;
      const delta = Math.max(0, Math.round(cum - prev));
      prev = Math.max(prev, cum);
      return { label: b < 1 ? `${Math.round(b * 1000)}ms` : `${b}s`, le: key, count: delta };
    });
    const inf = cumByLe.get("+Inf") ?? prev;
    histogram.push({ label: ">5s", le: "+Inf", count: Math.max(0, Math.round(inf - prev)) });
    if (p50.length === 0 && sess.user.isDemo && environment === "prod") {
      const synth = generateDemoMetricsSeries({ rangeSec, stepSec, endSec, region, service });
      return c.json({
        status: "ok",
        source: "demo-synthetic",
        range,
        stepSeconds: stepSec,
        series: { p50: synth.p50, p95: synth.p95, p99: synth.p99 },
        histogram: synth.histogram,
        fetchedAt: new Date().toISOString(),
      });
    }
    return c.json({
      status: p50.length === 0 ? "no_data" : "ok",
      range,
      stepSeconds: stepSec,
      series: { p50: mapVals(p50), p95: mapVals(p95), p99: mapVals(p99) },
      histogram,
      fetchedAt: new Date().toISOString(),
    });
  } catch {
    if (sess.user.isDemo && environment === "prod") {
      const synth = generateDemoMetricsSeries({ rangeSec, stepSec, endSec, region, service });
      return c.json({
        status: "ok",
        source: "demo-synthetic",
        range,
        stepSeconds: stepSec,
        series: { p50: synth.p50, p95: synth.p95, p99: synth.p99 },
        histogram: synth.histogram,
        fetchedAt: new Date().toISOString(),
      });
    }
    return c.json({ status: "unavailable", message: "Grafana Cloud Prometheus unreachable" }, 503);
  }
});

app.get("/api/metrics/throughput", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  const range = TimeRangeSchema.catch("15m").parse(c.req.query("range"));
  const environment = EnvironmentSchema.catch("prod").parse(c.req.query("env"));
  const region = RegionSchema.optional().catch(undefined).parse(c.req.query("region"));
  const rawService = c.req.query("service");
  const service = rawService && SERVICE_SLUG_RE.test(rawService) ? rawService : undefined;
  const rangeSec = TIME_RANGE_SECONDS[range];
  const stepSec = calculatePromqlStepSeconds(rangeSec, { minStepSeconds: 15, targetPoints: 600 });
  const endSec = Math.floor(Date.now() / 1000);
  const startSec = endSec - rangeSec;
  const sel = selector({ workspace_id: sess.user.workspaceSlug, environment, region, service });
  const errSel = selector({ workspace_id: sess.user.workspaceSlug, environment, region, service, status_class: "5xx" });
  const mapVals = (arr: Array<{ values: Array<[number, string]> }>) =>
    (arr[0]?.values ?? []).map(([t, s]) => ({ t, v: Number.isFinite(Number(s)) ? Number(Number(s).toFixed(4)) : null }));

  try {
    const [rps, errRate] = await Promise.all([
      grafanaPromRangeQuery(c.env, `sum(rate(http_server_requests_total${sel}[1m]))`, startSec, endSec, stepSec),
      grafanaPromRangeQuery(c.env, `(sum(rate(http_server_requests_total${errSel}[1m])) or vector(0)) / clamp_min(sum(rate(http_server_requests_total${sel}[1m])), 0.001)`, startSec, endSec, stepSec),
    ]);
    if (rps.length === 0 && sess.user.isDemo && environment === "prod") {
      const synth = generateDemoMetricsSeries({ rangeSec, stepSec, endSec, region, service });
      return c.json({
        status: "ok",
        source: "demo-synthetic",
        range,
        stepSeconds: stepSec,
        series: { rps: synth.rps, errorRate: synth.errorRate },
        fetchedAt: new Date().toISOString(),
      });
    }
    return c.json({ status: rps.length === 0 ? "no_data" : "ok", range, stepSeconds: stepSec, series: { rps: mapVals(rps), errorRate: mapVals(errRate) }, fetchedAt: new Date().toISOString() });
  } catch {
    if (sess.user.isDemo && environment === "prod") {
      const synth = generateDemoMetricsSeries({ rangeSec, stepSec, endSec, region, service });
      return c.json({
        status: "ok",
        source: "demo-synthetic",
        range,
        stepSeconds: stepSec,
        series: { rps: synth.rps, errorRate: synth.errorRate },
        fetchedAt: new Date().toISOString(),
      });
    }
    return c.json({ status: "unavailable" }, 503);
  }
});

app.get("/api/logs", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  const range = TimeRangeSchema.catch("15m").parse(c.req.query("range"));
  const rangeMs = TIME_RANGE_SECONDS[range] * 1000;
  const rawFrom = c.req.query("from");
  const rawTo = c.req.query("to");
  const parsedToMs = rawTo ? Date.parse(rawTo) : Date.now();
  const parsedFromMs = rawFrom ? Date.parse(rawFrom) : parsedToMs - rangeMs;
  const toMs = Number.isFinite(parsedToMs) ? parsedToMs : Date.now();
  const fromMs = Number.isFinite(parsedFromMs) && parsedFromMs < toMs ? parsedFromMs : toMs - rangeMs;
  const rawLimit = Number(c.req.query("limit") ?? 100);
  const limit = Number.isFinite(rawLimit) ? Math.min(500, Math.max(1, Math.floor(rawLimit))) : 100;
  const rawCursor = c.req.query("cursor");
  const validCursor = rawCursor && /^[1-9]\d{9,19}$/.test(rawCursor) ? rawCursor : null;
  const endNs = validCursor ? (BigInt(validCursor) - 1n).toString() : (BigInt(Math.floor(toMs)) * 1_000_000n).toString();
  const startNs = (BigInt(Math.floor(fromMs)) * 1_000_000n).toString();
  const rawService = c.req.query("service");
  const service = rawService && SERVICE_SLUG_RE.test(rawService) ? rawService : undefined;
  const logql = logqlForTenant({
    workspaceSlug: sess.user.workspaceSlug,
    environment: EnvironmentSchema.catch("prod").parse(c.req.query("env")),
    service,
    region: RegionSchema.optional().catch(undefined).parse(c.req.query("region")),
    severity: SeveritySchema.optional().catch(undefined).parse(c.req.query("severity")),
    search: c.req.query("q") || undefined,
  });
  try {
    const logs = await grafanaLokiQuery(c.env, logql, startNs, endNs, limit);
    const nextCursor = logs.length === limit ? logs[logs.length - 1]?.ts_ns ?? null : null;
    return c.json({ status: logs.length === 0 ? "no_data" : "ok", logs, nextCursor, fetchedAt: new Date().toISOString() });
  } catch {
    return c.json({ status: "unavailable", logs: [], nextCursor: null }, 503);
  }
});

// Workspace, API keys, Alerts, Incidents, Members, Audit, Onboarding
app.get("/api/workspace", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  const db = createDb(c.env.DATABASE_URL);
  const [ws, svcCnt, prbCnt, ruleCnt, keyCnt, memCnt] = await Promise.all([
    db.select().from(workspaces).where(eq(workspaces.id, sess.user.workspaceId)).limit(1),
    db.select({ value: count() }).from(services).where(eq(services.workspaceId, sess.user.workspaceId)),
    db.select({ value: count() }).from(probes).where(eq(probes.workspaceId, sess.user.workspaceId)),
    db.select({ value: count() }).from(alertRules).where(eq(alertRules.workspaceId, sess.user.workspaceId)),
    db.select({ value: count() }).from(apiKeys).where(and(eq(apiKeys.workspaceId, sess.user.workspaceId), isNull(apiKeys.revokedAt))),
    db.select({ value: count() }).from(workspaceMembers).where(eq(workspaceMembers.workspaceId, sess.user.workspaceId)),
  ]);
  return c.json({
    workspace: ws[0] ?? null,
    plan: FREE_TIER_QUOTAS,
    usage: {
      services: svcCnt[0]?.value ?? 0,
      probes: prbCnt[0]?.value ?? 0,
      alertRules: ruleCnt[0]?.value ?? 0,
      apiKeys: keyCnt[0]?.value ?? 0,
      members: memCnt[0]?.value ?? 0,
    },
  });
});

app.patch("/api/workspace", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  if (ROLE_RANK[sess.user.role] < ROLE_RANK.admin || !checkCsrf(c, sess.user)) return c.json({ error: "forbidden" }, 403);
  const parsed = z.object({ name: z.string().trim().min(2).max(60) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "validation_error", message: "Workspace name must be 2–60 characters." }, 400);
  const db = createDb(c.env.DATABASE_URL);
  const [updated] = await db
    .update(workspaces)
    .set({ name: parsed.data.name })
    .where(eq(workspaces.id, sess.user.workspaceId))
    .returning();
  return updated ? c.json({ workspace: updated }) : c.json({ error: "not_found" }, 404);
});

app.get("/api/api-keys", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  if (ROLE_RANK[sess.user.role] < ROLE_RANK.operator) return c.json({ error: "forbidden" }, 403);
  const db = createDb(c.env.DATABASE_URL);
  const rows = await db
    .select({ id: apiKeys.id, name: apiKeys.name, keyPrefix: apiKeys.keyPrefix, lastUsedAt: apiKeys.lastUsedAt, revokedAt: apiKeys.revokedAt, createdAt: apiKeys.createdAt })
    .from(apiKeys)
    .where(eq(apiKeys.workspaceId, sess.user.workspaceId))
    .orderBy(desc(apiKeys.createdAt));
  return c.json({ apiKeys: rows });
});

app.post("/api/api-keys", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  if (ROLE_RANK[sess.user.role] < ROLE_RANK.admin || !checkCsrf(c, sess.user)) return c.json({ error: "forbidden" }, 403);
  const parsed = z.object({ name: z.string().trim().min(2).max(60) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "validation_error" }, 400);
  const gen = await generateApiKeyWeb();
  const db = createDb(c.env.DATABASE_URL);
  const keyCnt = (await db.select({ value: count() }).from(apiKeys).where(and(eq(apiKeys.workspaceId, sess.user.workspaceId), isNull(apiKeys.revokedAt))))[0]?.value ?? 0;
  if (keyCnt >= FREE_TIER_QUOTAS.maxApiKeys) return c.json({ error: "quota_exceeded", message: `Workspace limit reached (${FREE_TIER_QUOTAS.maxApiKeys} active API keys).` }, 409);
  const [created] = await db.insert(apiKeys).values({ workspaceId: sess.user.workspaceId, name: parsed.data.name, keyPrefix: gen.prefix, keyHash: gen.hash, createdBy: sess.user.id }).returning({ id: apiKeys.id, name: apiKeys.name, keyPrefix: apiKeys.keyPrefix, createdAt: apiKeys.createdAt });
  return c.json({ apiKey: created, plaintextKey: gen.plaintext }, 201);
});

app.delete("/api/api-keys/:id", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  if (ROLE_RANK[sess.user.role] < ROLE_RANK.admin || !checkCsrf(c, sess.user)) return c.json({ error: "forbidden" }, 403);
  const id = c.req.param("id");
  if (!isUuid(id)) return c.json({ error: "invalid_id" }, 400);
  const db = createDb(c.env.DATABASE_URL);
  const [revoked] = await db
    .update(apiKeys)
    .set({ revokedAt: new Date() })
    .where(and(eq(apiKeys.id, id), eq(apiKeys.workspaceId, sess.user.workspaceId)))
    .returning({ id: apiKeys.id });
  return revoked ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404);
});

app.get("/api/alert-rules", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  const db = createDb(c.env.DATABASE_URL);
  return c.json({ rules: await db.select().from(alertRules).where(eq(alertRules.workspaceId, sess.user.workspaceId)).orderBy(desc(alertRules.createdAt)) });
});

app.post("/api/alert-rules", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  if (ROLE_RANK[sess.user.role] < ROLE_RANK.admin || !checkCsrf(c, sess.user)) return c.json({ error: "forbidden" }, 403);
  const parsed = z.object({
    serviceId: z.string().uuid(),
    name: z.string().trim().min(3).max(120),
    metric: AlertMetricSchema,
    operator: AlertOperatorSchema,
    threshold: z.number().finite(),
    severity: AlertSeveritySchema,
    windowSeconds: z.number().int().min(60).max(3600).default(60),
    forDurationSeconds: z.number().int().min(0).max(1800).default(0),
    resolveForDurationSeconds: z.number().int().min(0).max(1800).default(60),
  }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "validation_error" }, 400);
  const db = createDb(c.env.DATABASE_URL);
  const svc = (await db.select({ id: services.id }).from(services).where(and(eq(services.id, parsed.data.serviceId), eq(services.workspaceId, sess.user.workspaceId))).limit(1))[0];
  if (!svc) return c.json({ error: "not_found", message: "Service not found in this workspace." }, 404);
  const ruleCnt = (await db.select({ value: count() }).from(alertRules).where(eq(alertRules.workspaceId, sess.user.workspaceId)))[0]?.value ?? 0;
  if (ruleCnt >= FREE_TIER_QUOTAS.maxAlertRules) return c.json({ error: "quota_exceeded", message: `Workspace limit reached (${FREE_TIER_QUOTAS.maxAlertRules} alert rules).` }, 409);
  const [created] = await db.insert(alertRules).values({ ...parsed.data, aggregation: "avg_over_time", workspaceId: sess.user.workspaceId }).returning();
  return c.json({ rule: created }, 201);
});

app.patch("/api/alert-rules/:id", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  if (ROLE_RANK[sess.user.role] < ROLE_RANK.admin || !checkCsrf(c, sess.user)) return c.json({ error: "forbidden" }, 403);
  const id = c.req.param("id");
  if (!isUuid(id)) return c.json({ error: "invalid_id" }, 400);
  const parsed = z.object({
    enabled: z.boolean().optional(),
    name: z.string().trim().min(3).max(120).optional(),
    threshold: z.number().finite().optional(),
    severity: AlertSeveritySchema.optional(),
  }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "validation_error" }, 400);
  const db = createDb(c.env.DATABASE_URL);
  const [updated] = await db
    .update(alertRules)
    .set(parsed.data)
    .where(and(eq(alertRules.id, id), eq(alertRules.workspaceId, sess.user.workspaceId)))
    .returning();
  return updated ? c.json({ rule: updated }) : c.json({ error: "not_found" }, 404);
});

app.delete("/api/alert-rules/:id", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  if (ROLE_RANK[sess.user.role] < ROLE_RANK.admin || !checkCsrf(c, sess.user)) return c.json({ error: "forbidden" }, 403);
  const id = c.req.param("id");
  if (!isUuid(id)) return c.json({ error: "invalid_id" }, 400);
  const db = createDb(c.env.DATABASE_URL);
  const [del] = await db
    .delete(alertRules)
    .where(and(eq(alertRules.id, id), eq(alertRules.workspaceId, sess.user.workspaceId)))
    .returning();
  return del ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404);
});

// Maintenance windows / alert silences
app.get("/api/silences", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  const db = createDb(c.env.DATABASE_URL);
  const rows = await db
    .select({
      id: alertSilences.id,
      serviceId: alertSilences.serviceId,
      serviceName: services.name,
      reason: alertSilences.reason,
      startsAt: alertSilences.startsAt,
      endsAt: alertSilences.endsAt,
      createdAt: alertSilences.createdAt,
    })
    .from(alertSilences)
    .leftJoin(services, eq(alertSilences.serviceId, services.id))
    .where(and(eq(alertSilences.workspaceId, sess.user.workspaceId), gt(alertSilences.endsAt, new Date())))
    .orderBy(desc(alertSilences.endsAt))
    .limit(50)
    .catch(() => []);
  return c.json({ silences: rows });
});

app.post("/api/silences", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  if (ROLE_RANK[sess.user.role] < ROLE_RANK.operator || !checkCsrf(c, sess.user)) {
    return c.json({ error: "forbidden" }, 403);
  }
  const parsed = z
    .object({
      serviceId: z.string().uuid().nullable().optional(),
      reason: z.string().trim().min(2).max(160).default("Scheduled maintenance"),
      durationMinutes: z.number().int().min(5).max(7 * 24 * 60).default(60),
    })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "validation_error", message: "Invalid maintenance window." }, 400);

  const db = createDb(c.env.DATABASE_URL);
  if (parsed.data.serviceId) {
    const svc = (
      await db
        .select({ id: services.id })
        .from(services)
        .where(and(eq(services.id, parsed.data.serviceId), eq(services.workspaceId, sess.user.workspaceId)))
        .limit(1)
    )[0];
    if (!svc) return c.json({ error: "not_found", message: "Service not found." }, 404);
  }

  const startsAt = new Date();
  const endsAt = new Date(startsAt.getTime() + parsed.data.durationMinutes * 60_000);
  const [created] = await db
    .insert(alertSilences)
    .values({
      workspaceId: sess.user.workspaceId,
      serviceId: parsed.data.serviceId ?? null,
      reason: parsed.data.reason,
      startsAt,
      endsAt,
      createdBy: sess.user.id,
    })
    .returning();
  return created ? c.json({ silence: created }, 201) : c.json({ error: "create_failed" }, 500);
});

app.delete("/api/silences/:id", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  if (ROLE_RANK[sess.user.role] < ROLE_RANK.operator || !checkCsrf(c, sess.user)) {
    return c.json({ error: "forbidden" }, 403);
  }
  const id = c.req.param("id");
  if (!isUuid(id)) return c.json({ error: "invalid_id" }, 400);
  const db = createDb(c.env.DATABASE_URL);
  const [del] = await db
    .delete(alertSilences)
    .where(and(eq(alertSilences.id, id), eq(alertSilences.workspaceId, sess.user.workspaceId)))
    .returning();
  return del ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404);
});

app.get("/api/incidents", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  const status = IncidentStatusSchema.optional().catch(undefined).parse(c.req.query("status"));
  const rawLimit = Number(c.req.query("limit") ?? 50);
  const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, Math.floor(rawLimit))) : 50;
  const db = createDb(c.env.DATABASE_URL);
  const rows = await db
    .select()
    .from(incidents)
    .where(status ? and(eq(incidents.workspaceId, sess.user.workspaceId), eq(incidents.status, status)) : eq(incidents.workspaceId, sess.user.workspaceId))
    .orderBy(desc(incidents.startedAt))
    .limit(limit);
  return c.json({ incidents: rows });
});

app.post("/api/incidents/:id/acknowledge", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  if (ROLE_RANK[sess.user.role] < ROLE_RANK.operator || !checkCsrf(c, sess.user)) return c.json({ error: "forbidden" }, 403);
  const id = c.req.param("id");
  if (!isUuid(id)) return c.json({ error: "invalid_id" }, 400);
  const db = createDb(c.env.DATABASE_URL);
  const [updated] = await db
    .update(incidents)
    .set({ status: "acknowledged", acknowledgedAt: new Date(), acknowledgedBy: sess.user.id })
    .where(and(eq(incidents.id, id), eq(incidents.workspaceId, sess.user.workspaceId), eq(incidents.status, "open")))
    .returning();
  return updated ? c.json({ incident: updated }) : c.json({ error: "not_found" }, 404);
});

app.get("/api/members", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  const db = createDb(c.env.DATABASE_URL);
  const rows = await db
    .select({ userId: users.id, email: users.email, role: workspaceMembers.role, joinedAt: workspaceMembers.createdAt })
    .from(workspaceMembers)
    .innerJoin(users, eq(workspaceMembers.userId, users.id))
    .where(eq(workspaceMembers.workspaceId, sess.user.workspaceId));
  return c.json({ members: rows });
});

app.post("/api/members", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  if (ROLE_RANK[sess.user.role] < ROLE_RANK.admin || !checkCsrf(c, sess.user)) return c.json({ error: "forbidden" }, 403);
  const parsed = z.object({ email: z.string().email(), role: WorkspaceRoleSchema, password: z.string().min(8).optional() }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "validation_error" }, 400);
  const db = createDb(c.env.DATABASE_URL);
  const email = parsed.data.email.trim().toLowerCase();
  let target = (await db.select().from(users).where(eq(users.email, email)).limit(1))[0];
  if (target) {
    const existingMem = (
      await db
        .select({ userId: workspaceMembers.userId })
        .from(workspaceMembers)
        .where(and(eq(workspaceMembers.workspaceId, sess.user.workspaceId), eq(workspaceMembers.userId, target.id)))
        .limit(1)
    )[0];
    if (!existingMem) {
      return c.json(
        {
          error: "invite_required",
          message: "That email already belongs to another account. Create a single-use invite link instead.",
        },
        409
      );
    }
  } else {
    if (!parsed.data.password) return c.json({ error: "password_required" }, 400);
    try {
      [target] = await db.insert(users).values({ email, passwordHash: await hashPasswordWeb(parsed.data.password) }).returning();
    } catch (err) {
      if (isUniqueViolation(err)) {
        return c.json(
          { error: "invite_required", message: "An account with that email already exists. Create an invite link instead." },
          409
        );
      }
      return c.json({ error: "failed" }, 500);
    }
  }
  if (!target) return c.json({ error: "failed" }, 500);
  if (target.id === sess.user.id && parsed.data.role !== "admin") {
    return c.json({ error: "self_demotion_blocked", message: "You cannot demote your own admin role." }, 400);
  }
  const existingMem = (await db.select({ userId: workspaceMembers.userId }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, sess.user.workspaceId), eq(workspaceMembers.userId, target.id))).limit(1))[0];
  if (!existingMem) {
    const memCnt = (await db.select({ value: count() }).from(workspaceMembers).where(eq(workspaceMembers.workspaceId, sess.user.workspaceId)))[0]?.value ?? 0;
    if (memCnt >= FREE_TIER_QUOTAS.maxMembers) return c.json({ error: "quota_exceeded", message: `Workspace limit reached (${FREE_TIER_QUOTAS.maxMembers} members).` }, 409);
  }
  await db.insert(workspaceMembers).values({ workspaceId: sess.user.workspaceId, userId: target.id, role: parsed.data.role }).onConflictDoUpdate({ target: [workspaceMembers.workspaceId, workspaceMembers.userId], set: { role: parsed.data.role } });
  return c.json({ member: { userId: target.id, email: target.email, role: parsed.data.role } }, 201);
});

app.patch("/api/members/:userId", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  if (ROLE_RANK[sess.user.role] < ROLE_RANK.admin || !checkCsrf(c, sess.user)) return c.json({ error: "forbidden" }, 403);
  const targetUserId = c.req.param("userId");
  if (!isUuid(targetUserId)) return c.json({ error: "invalid_id" }, 400);
  const parsed = z.object({ role: WorkspaceRoleSchema }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "validation_error" }, 400);
  if (targetUserId === sess.user.id && parsed.data.role !== "admin") {
    return c.json({ error: "self_demotion_blocked", message: "You cannot demote your own admin role." }, 400);
  }
  const db = createDb(c.env.DATABASE_URL);
  const [updated] = await db
    .update(workspaceMembers)
    .set({ role: parsed.data.role })
    .where(and(eq(workspaceMembers.workspaceId, sess.user.workspaceId), eq(workspaceMembers.userId, targetUserId)))
    .returning();
  return updated ? c.json({ member: updated }) : c.json({ error: "not_found" }, 404);
});

app.delete("/api/members/:userId", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  if (ROLE_RANK[sess.user.role] < ROLE_RANK.admin || !checkCsrf(c, sess.user)) return c.json({ error: "forbidden" }, 403);
  const targetUserId = c.req.param("userId");
  if (!isUuid(targetUserId)) return c.json({ error: "invalid_id" }, 400);
  if (targetUserId === sess.user.id) {
    return c.json({ error: "cannot_remove_self", message: "You cannot remove yourself from the workspace." }, 400);
  }
  const db = createDb(c.env.DATABASE_URL);
  const [del] = await db
    .delete(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, sess.user.workspaceId), eq(workspaceMembers.userId, targetUserId)))
    .returning();
  return del ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404);
});

app.get("/api/audit-events", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  if (ROLE_RANK[sess.user.role] < ROLE_RANK.admin) return c.json({ error: "forbidden" }, 403);
  const rawLimit = Number(c.req.query("limit") ?? 50);
  const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, Math.floor(rawLimit))) : 50;
  const db = createDb(c.env.DATABASE_URL);
  return c.json({ events: await db.select().from(auditEvents).where(eq(auditEvents.workspaceId, sess.user.workspaceId)).orderBy(desc(auditEvents.createdAt)).limit(limit) });
});

// Notification Channels & Deliveries (Discord / Slack / Webhook)
app.get("/api/notifications/channels", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  const db = createDb(c.env.DATABASE_URL);
  const rows = await db
    .select()
    .from(notificationChannels)
    .where(eq(notificationChannels.workspaceId, sess.user.workspaceId))
    .orderBy(desc(notificationChannels.createdAt))
    .catch(() => [] as Array<typeof notificationChannels.$inferSelect>);
  return c.json({
    channels: rows.map((ch) => ({
      id: ch.id,
      name: ch.name,
      type: ch.type,
      webhookPreview: maskWebhookUrl(ch.webhookUrl),
      enabled: ch.enabled,
      events: ch.events,
      createdAt: ch.createdAt.toISOString(),
    })),
  });
});

app.post("/api/notifications/channels", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  if (ROLE_RANK[sess.user.role] < ROLE_RANK.admin || !checkCsrf(c, sess.user)) {
    return c.json({ error: "forbidden" }, 403);
  }
  const parsed = z
    .object({
      name: z.string().trim().min(2).max(60),
      type: NotificationChannelTypeSchema,
      webhookUrl: z.string().url(),
      events: z
        .array(z.enum(["incident.opened", "incident.resolved"]))
        .min(1)
        .default(["incident.opened", "incident.resolved"]),
    })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "validation_error", message: parsed.error.issues[0]?.message ?? "Invalid channel" }, 400);
  }
  const ssrf = validateProbeUrlEdge(parsed.data.webhookUrl);
  if (!ssrf.ok) {
    return c.json({ error: "invalid_webhook_url", message: ssrf.reason }, 400);
  }
  const db = createDb(c.env.DATABASE_URL);
  const chCnt =
    (
      await db
        .select({ value: count() })
        .from(notificationChannels)
        .where(eq(notificationChannels.workspaceId, sess.user.workspaceId))
    )[0]?.value ?? 0;
  if (chCnt >= 10) {
    return c.json({ error: "quota_exceeded", message: "Maximum 10 notification channels per workspace." }, 409);
  }
  const [created] = await db
    .insert(notificationChannels)
    .values({
      workspaceId: sess.user.workspaceId,
      name: parsed.data.name,
      type: parsed.data.type,
      webhookUrl: parsed.data.webhookUrl,
      events: parsed.data.events,
    })
    .returning();
  if (!created) return c.json({ error: "create_failed" }, 500);
  return c.json(
    {
      channel: {
        id: created.id,
        name: created.name,
        type: created.type,
        webhookPreview: maskWebhookUrl(created.webhookUrl),
        enabled: created.enabled,
        events: created.events,
        createdAt: created.createdAt.toISOString(),
      },
    },
    201
  );
});

app.patch("/api/notifications/channels/:id", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  if (ROLE_RANK[sess.user.role] < ROLE_RANK.admin || !checkCsrf(c, sess.user)) {
    return c.json({ error: "forbidden" }, 403);
  }
  const id = c.req.param("id");
  if (!isUuid(id)) return c.json({ error: "invalid_id" }, 400);
  const parsed = z
    .object({
      name: z.string().trim().min(2).max(60).optional(),
      enabled: z.boolean().optional(),
      webhookUrl: z.string().url().optional(),
    })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "validation_error" }, 400);
  if (parsed.data.webhookUrl) {
    const ssrf = validateProbeUrlEdge(parsed.data.webhookUrl);
    if (!ssrf.ok) return c.json({ error: "invalid_webhook_url", message: ssrf.reason }, 400);
  }
  const db = createDb(c.env.DATABASE_URL);
  const [updated] = await db
    .update(notificationChannels)
    .set({ ...parsed.data, updatedAt: new Date() })
    .where(and(eq(notificationChannels.id, id), eq(notificationChannels.workspaceId, sess.user.workspaceId)))
    .returning();
  if (!updated) return c.json({ error: "not_found" }, 404);
  return c.json({
    channel: {
      id: updated.id,
      name: updated.name,
      type: updated.type,
      webhookPreview: maskWebhookUrl(updated.webhookUrl),
      enabled: updated.enabled,
      events: updated.events,
      createdAt: updated.createdAt.toISOString(),
    },
  });
});

app.delete("/api/notifications/channels/:id", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  if (ROLE_RANK[sess.user.role] < ROLE_RANK.admin || !checkCsrf(c, sess.user)) {
    return c.json({ error: "forbidden" }, 403);
  }
  const id = c.req.param("id");
  if (!isUuid(id)) return c.json({ error: "invalid_id" }, 400);
  const db = createDb(c.env.DATABASE_URL);
  const [del] = await db
    .delete(notificationChannels)
    .where(and(eq(notificationChannels.id, id), eq(notificationChannels.workspaceId, sess.user.workspaceId)))
    .returning();
  return del ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404);
});

app.post("/api/notifications/channels/:id/test", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  if (ROLE_RANK[sess.user.role] < ROLE_RANK.admin || !checkCsrf(c, sess.user)) {
    return c.json({ error: "forbidden" }, 403);
  }
  const limited = rateLimitResponse(c, `notify-test:${sess.user.id}`, 10, 60_000);
  if (limited) return limited;
  const id = c.req.param("id");
  if (!isUuid(id)) return c.json({ error: "invalid_id" }, 400);
  const db = createDb(c.env.DATABASE_URL);
  const ch = (
    await db
      .select()
      .from(notificationChannels)
      .where(and(eq(notificationChannels.id, id), eq(notificationChannels.workspaceId, sess.user.workspaceId)))
      .limit(1)
  )[0];
  if (!ch) return c.json({ error: "not_found" }, 404);
  const result = await deliverToChannel(db, ch, {
    eventType: "test",
    title: "StrataPulse test notification",
    summary: `Channel "${ch.name}" (${ch.type}) is connected for workspace ${sess.user.workspaceName}.`,
    severity: "info",
    timestamp: new Date().toISOString(),
  });
  return c.json(result, result.ok ? 200 : 502);
});

app.get("/api/notifications/deliveries", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  const db = createDb(c.env.DATABASE_URL);
  const rows = await db
    .select({
      id: notificationDeliveries.id,
      channelId: notificationDeliveries.channelId,
      channelName: notificationChannels.name,
      eventType: notificationDeliveries.eventType,
      statusCode: notificationDeliveries.statusCode,
      ok: notificationDeliveries.ok,
      errorMessage: notificationDeliveries.errorMessage,
      durationMs: notificationDeliveries.durationMs,
      createdAt: notificationDeliveries.createdAt,
    })
    .from(notificationDeliveries)
    .innerJoin(notificationChannels, eq(notificationDeliveries.channelId, notificationChannels.id))
    .where(eq(notificationDeliveries.workspaceId, sess.user.workspaceId))
    .orderBy(desc(notificationDeliveries.createdAt))
    .limit(30)
    .catch(() => []);
  return c.json({ deliveries: rows });
});

app.post("/api/demo/fault", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  if (!checkCsrf(c, sess.user)) return c.json({ error: "invalid_csrf" }, 403);
  if (!isTrue(c.env.DEMO_FAULT_ENABLED, false)) {
    return c.json(
      {
        error: "demo_fault_disabled",
        message: "Fault injection is only available on the local Docker simulator stack (disabled on hosted Worker).",
      },
      501
    );
  }
  return c.json({ ok: false, message: "No simulator attached to Worker." }, 501);
});

// Public, read-only status page endpoint (zero PII, zero webhook/probe URLs)
app.get("/api/public/status/:slug", async (c) => {
  const slug = c.req.param("slug").trim().toLowerCase();
  if (!SERVICE_SLUG_RE.test(slug)) {
    return c.json({ error: "invalid_slug" }, 400);
  }
  const db = createDb(c.env.DATABASE_URL);
  const ws = (
    await db
      .select({ id: workspaces.id, name: workspaces.name, slug: workspaces.slug })
      .from(workspaces)
      .where(eq(workspaces.slug, slug))
      .limit(1)
  )[0];
  if (!ws) return c.json({ error: "not_found" }, 404);

  const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const [svcRows, incRows] = await Promise.all([
    db
      .select({ id: services.id, name: services.name, slug: services.slug, environment: services.environment })
      .from(services)
      .where(eq(services.workspaceId, ws.id)),
    db
      .select({
        id: incidents.id,
        severity: incidents.severity,
        status: incidents.status,
        summary: incidents.summary,
        startedAt: incidents.startedAt,
        resolvedAt: incidents.resolvedAt,
      })
      .from(incidents)
      .where(eq(incidents.workspaceId, ws.id))
      .orderBy(desc(incidents.startedAt))
      .limit(15),
  ]);

  const perSvcEntries = await Promise.all(
    svcRows.map(async (s) => {
      const rows = await db
        .select({
          serviceId: probeResults.serviceId,
          ok: probeResults.ok,
          statusCode: probeResults.statusCode,
          durationMs: probeResults.durationMs,
          region: probeResults.region,
          checkedAt: probeResults.checkedAt,
        })
        .from(probeResults)
        .where(
          and(
            eq(probeResults.workspaceId, ws.id),
            eq(probeResults.serviceId, s.id),
            gt(probeResults.checkedAt, since24h)
          )
        )
        .orderBy(desc(probeResults.checkedAt))
        .limit(60)
        .catch(() => []);
      return [s.id, rows] as const;
    })
  );
  const bySvc = new Map(perSvcEntries);

  const serviceList = svcRows.map((s) => {
    const rows = bySvc.get(s.id) ?? [];
    const availability =
      rows.length > 0 ? Number((rows.filter((r) => r.ok).length / rows.length).toFixed(4)) : null;
    const latest = rows[0] ?? null;
    const status =
      availability === null ? "no_data" : availability < 0.9 ? "outage" : availability < 0.99 ? "degraded" : "operational";
    return {
      id: s.id,
      name: s.name,
      slug: s.slug,
      environment: s.environment,
      status,
      availability,
      lastLatencyMs: latest?.durationMs ?? null,
      lastCheckedAt: latest?.checkedAt.toISOString() ?? null,
      history: rows
        .slice(0, 30)
        .reverse()
        .map((r) => ({
          ok: r.ok,
          statusCode: r.statusCode,
          durationMs: r.durationMs,
          region: r.region,
          checkedAt: r.checkedAt.toISOString(),
        })),
    };
  });

  const hasCriticalIncident = incRows.some((i) => i.status !== "resolved" && i.severity === "critical");
  const hasWarningIncident = incRows.some((i) => i.status !== "resolved" && i.severity === "warning");
  const hasOutage = serviceList.some((s) => s.status === "outage");
  const hasDegraded = serviceList.some((s) => s.status === "degraded");
  const overall =
    hasOutage || hasCriticalIncident
      ? "major_outage"
      : hasDegraded || hasWarningIncident
        ? "degraded"
        : "operational";

  return c.json(
    {
      workspace: { name: ws.name, slug: ws.slug },
      overall,
      services: serviceList,
      incidents: incRows.map((i) => ({
        id: i.id,
        severity: i.severity,
        status: i.status,
        summary: i.summary,
        startedAt: i.startedAt.toISOString(),
        resolvedAt: i.resolvedAt ? i.resolvedAt.toISOString() : null,
      })),
      generatedAt: new Date().toISOString(),
    },
    200,
    { "Cache-Control": "public, max-age=30, s-maxage=30" }
  );
});

app.get("/api/pipeline/health", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  const graf = await grafanaCheckReachable(c.env);
  return c.json({
    status: graf.prometheus && graf.loki ? "healthy" : "degraded",
    collectorDroppedMetrics: 0,
    collectorDroppedLogs: 0,
    prometheusReachable: graf.prometheus,
    lokiReachable: graf.loki,
    postgresReachable: true,
    scrapeLagSeconds: null,
    activeSseClients: 0,
    evaluatorLastTickMs: null,
    evaluatorStatus: "ok",
    activeFaults: [],
    checkedAt: new Date().toISOString(),
  });
});

app.post("/api/onboarding/sample", async (c) => {
  const sess = await getSession(c);
  if (!sess) return c.json({ error: "unauthorized" }, 401);
  if (ROLE_RANK[sess.user.role] < ROLE_RANK.operator || !checkCsrf(c, sess.user)) return c.json({ error: "forbidden" }, 403);
  const nowNano = `${BigInt(Date.now()) * 1_000_000n}`;
  const safeBody = redactLogBody(
    JSON.stringify({
      ts: new Date().toISOString(),
      event_id: `evt_${randomToken(8)}`,
      msg: "Sample event from StrataPulse Cloudflare Worker",
      status: 200,
      duration_ms: 35,
      authorization: "Bearer sample_secret_auto_redacted",
    })
  );
  const ok = await grafanaLokiPush(c.env, [
    {
      stream: { workspace_id: sess.user.workspaceSlug, service: "starter-app", environment: "prod", region: "us-east", severity: "info" },
      values: [[nowNano, safeBody]],
    },
  ]);
  return ok ? c.json({ ok: true, workspaceSlug: sess.user.workspaceSlug }) : c.json({ error: "loki_push_failed" }, 502);
});

// Remote stateless Streamable HTTP MCP endpoint (`POST /api/mcp`, authenticated with `sp_live_...` API key)
const MCP_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-API-Key, Mcp-Session-Id",
};

function applyMcpCors(c: Context<{ Bindings: WorkerEnv; Variables: AppVars }>): void {
  for (const [k, v] of Object.entries(MCP_CORS_HEADERS)) {
    c.header(k, v);
  }
}

app.options("/api/mcp", () => new Response(null, { status: 204, headers: MCP_CORS_HEADERS }));

app.get("/api/mcp", (c) => {
  applyMcpCors(c);
  return c.json({
    name: "stratapulse-mcp",
    version: "0.1.0",
    transport: "streamable-http",
    protocolVersion: MCP_PROTOCOL_VERSION,
    endpoint: "/api/mcp",
    auth: "Authorization: Bearer sp_live_...",
    toolCount: MCP_TOOLS.length,
    tools: MCP_TOOLS.map((t) => t.name),
  });
});

app.delete("/api/mcp", (c) => {
  applyMcpCors(c);
  return c.body(null, 204);
});

app.post("/api/mcp", async (c) => {
  applyMcpCors(c);
  const auth = c.req.header("authorization") ?? "";
  const rawKey = auth.toLowerCase().startsWith("bearer ")
    ? auth.slice(7).trim()
    : (c.req.header("x-api-key") ?? "").trim();
  if (!rawKey.startsWith("sp_live_")) {
    return c.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32001, message: "Provide a valid Authorization: Bearer sp_live_... API key." },
      },
      401
    );
  }

  const keyHash = await sha256Hex(rawKey);
  const limited = rateLimitResponse(c, `mcp:${keyHash.slice(0, 16)}`, 120, 60_000);
  if (limited) return limited;

  const db = createDb(c.env.DATABASE_URL);
  const found = (
    await db
      .select({
        apiKeyId: apiKeys.id,
        workspaceId: workspaces.id,
        workspaceSlug: workspaces.slug,
        workspaceName: workspaces.name,
        isDemo: workspaces.isDemo,
      })
      .from(apiKeys)
      .innerJoin(workspaces, eq(apiKeys.workspaceId, workspaces.id))
      .where(and(eq(apiKeys.keyHash, keyHash), isNull(apiKeys.revokedAt)))
      .limit(1)
  )[0];
  if (!found) {
    return c.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32001, message: "Invalid or revoked API key." },
      },
      401
    );
  }

  const body = await c.req.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return c.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
  }

  const touchLastUsed = db
    .update(apiKeys)
    .set({ lastUsedAt: new Date() })
    .where(eq(apiKeys.id, found.apiKeyId))
    .catch(() => {});
  try {
    c.executionCtx.waitUntil(touchLastUsed);
  } catch {
    void touchLastUsed;
  }

  if (Array.isArray(body)) {
    if (body.length === 0) {
      return c.json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Empty batch" } }, 400);
    }
    if (body.length > 20) {
      return c.json(
        { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Batch limit exceeded (max 20)." } },
        400
      );
    }
    const responses = (
      await Promise.all(
        body.map((item) =>
          handleMcpRpcMessage(db, c.env, found, item as Record<string, unknown>)
        )
      )
    ).filter((r): r is Record<string, unknown> => r !== null);
    if (responses.length === 0) return c.body(null, 202);
    return c.json(responses, 200);
  }

  const response = await handleMcpRpcMessage(db, c.env, found, body as Record<string, unknown>);
  if (response === null) return c.body(null, 202);
  return c.json(response, 200);
});

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: WorkerEnv, ctx: ExecutionContext) {
    ctx.waitUntil(runScheduledChecks(env));
  },
};
