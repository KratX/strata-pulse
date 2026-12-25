import { eq, and } from "drizzle-orm";
import { db, pool } from "./index.js";
import {
  alertRules,
  auditEvents,
  dashboardPrefs,
  probes,
  services,
  users,
  workspaceMembers,
  workspaces,
} from "./schema.js";
import { hashPassword } from "../lib/crypto.js";

const DEMO_WORKSPACE_SLUG = "demo";
const DEMO_ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? "admin@stratapulse.local";
const DEMO_ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? "StrataAdmin!2026";
const DEMO_VIEWER_EMAIL = "demo@stratapulse.local";

async function upsertUser(email: string, password: string): Promise<string> {
  const existing = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (existing[0]) return existing[0].id;
  const [inserted] = await db
    .insert(users)
    .values({ email, passwordHash: hashPassword(password) })
    .returning({ id: users.id });
  if (!inserted) throw new Error(`Failed to insert user ${email}`);
  return inserted.id;
}

async function seed(): Promise<void> {
  // 1. Workspace
  let ws = (
    await db
      .select()
      .from(workspaces)
      .where(eq(workspaces.slug, DEMO_WORKSPACE_SLUG))
      .limit(1)
  )[0];
  if (!ws) {
    [ws] = await db
      .insert(workspaces)
      .values({
        name: "StrataPulse Demo Fleet",
        slug: DEMO_WORKSPACE_SLUG,
        isDemo: true,
      })
      .returning();
  }
  if (!ws) throw new Error("Failed to create demo workspace");

  // 2. Users & memberships
  const adminId = await upsertUser(DEMO_ADMIN_EMAIL, DEMO_ADMIN_PASSWORD);
  const viewerId = await upsertUser(DEMO_VIEWER_EMAIL, "DemoReadOnly!2026");

  await db
    .insert(workspaceMembers)
    .values([
      { workspaceId: ws.id, userId: adminId, role: "admin" },
      { workspaceId: ws.id, userId: viewerId, role: "viewer" },
    ])
    .onConflictDoNothing();

  // 3. Default dashboard preferences
  await db
    .insert(dashboardPrefs)
    .values([
      {
        userId: adminId,
        workspaceId: ws.id,
        layoutJson: { density: "comfortable" },
        defaultTimeRange: "15m",
      },
      {
        userId: viewerId,
        workspaceId: ws.id,
        layoutJson: { density: "comfortable" },
        defaultTimeRange: "15m",
      },
    ])
    .onConflictDoNothing();

  // 4. Core services (prod)
  const serviceDefs = [
    { name: "Edge API Gateway", slug: "api-gateway", environment: "prod" as const, tags: ["edge", "tier-0"] },
    { name: "Identity & Auth", slug: "auth-service", environment: "prod" as const, tags: ["security", "tier-0"] },
    { name: "Billing Worker", slug: "billing-worker", environment: "prod" as const, tags: ["payments", "tier-1"] },
    { name: "Ingest Pipeline", slug: "ingest-pipeline", environment: "prod" as const, tags: ["telemetry", "tier-1"] },
  ];

  const serviceIdsBySlug = new Map<string, string>();
  for (const def of serviceDefs) {
    const existing = await db
      .select()
      .from(services)
      .where(
        and(
          eq(services.workspaceId, ws.id),
          eq(services.slug, def.slug),
          eq(services.environment, def.environment)
        )
      )
      .limit(1);
    if (existing[0]) {
      serviceIdsBySlug.set(def.slug, existing[0].id);
      continue;
    }
    const [inserted] = await db
      .insert(services)
      .values({
        workspaceId: ws.id,
        name: def.name,
        slug: def.slug,
        environment: def.environment,
        tags: def.tags,
      })
      .returning({ id: services.id });
    if (inserted) serviceIdsBySlug.set(def.slug, inserted.id);
  }

  // 5. Regional probes for api-gateway
  const gatewayId = serviceIdsBySlug.get("api-gateway");
  if (gatewayId) {
    const existingProbes = await db
      .select({ id: probes.id })
      .from(probes)
      .where(eq(probes.workspaceId, ws.id));
    if (existingProbes.length === 0) {
      await db.insert(probes).values([
        {
          workspaceId: ws.id,
          serviceId: gatewayId,
          region: "us-east",
          endpoint: "http://target-us-east:8080/health",
          intervalSeconds: 10,
          timeoutMs: 1500,
          expectedStatus: 200,
        },
        {
          workspaceId: ws.id,
          serviceId: gatewayId,
          region: "us-west",
          endpoint: "http://target-us-west:8080/health",
          intervalSeconds: 10,
          timeoutMs: 1500,
          expectedStatus: 200,
        },
        {
          workspaceId: ws.id,
          serviceId: gatewayId,
          region: "eu-central",
          endpoint: "http://target-eu-central:8080/health",
          intervalSeconds: 10,
          timeoutMs: 1500,
          expectedStatus: 200,
        },
        {
          workspaceId: ws.id,
          serviceId: gatewayId,
          region: "ap-south",
          endpoint: "http://target-ap-south:8080/health",
          intervalSeconds: 10,
          timeoutMs: 1500,
          expectedStatus: 200,
        },
      ]);
    }

    // 6. Fast (30s/1m) & trend (5m) alert rules
    const existingRules = await db
      .select({ id: alertRules.id })
      .from(alertRules)
      .where(eq(alertRules.workspaceId, ws.id));
    if (existingRules.length === 0) {
      await db.insert(alertRules).values([
        {
          workspaceId: ws.id,
          serviceId: gatewayId,
          name: "Regional Probe Availability < 80% (fast)",
          metric: "probe_availability",
          aggregation: "avg_over_time",
          operator: "lt",
          threshold: 0.8,
          windowSeconds: 30,
          forDurationSeconds: 0,
          resolveForDurationSeconds: 30,
          severity: "critical",
        },
        {
          workspaceId: ws.id,
          serviceId: gatewayId,
          name: "Gateway Error Rate > 5% (1m)",
          metric: "error_rate",
          aggregation: "ratio",
          operator: "gt",
          threshold: 0.05,
          windowSeconds: 60,
          forDurationSeconds: 15,
          resolveForDurationSeconds: 30,
          severity: "critical",
        },
        {
          workspaceId: ws.id,
          serviceId: gatewayId,
          name: "Gateway P95 Latency > 400ms (5m)",
          metric: "p95_latency_ms",
          aggregation: "histogram_quantile",
          operator: "gt",
          threshold: 400,
          windowSeconds: 300,
          forDurationSeconds: 60,
          resolveForDurationSeconds: 60,
          severity: "warning",
        },
      ]);
    }
  }

  // 7. Initial system audit event (only if empty)
  const existingAudits = await db
    .select({ id: auditEvents.id })
    .from(auditEvents)
    .where(eq(auditEvents.workspaceId, ws.id))
    .limit(1);
  if (existingAudits.length === 0) {
    await db.insert(auditEvents).values({
      workspaceId: ws.id,
      actorType: "system",
      actorUserId: null,
      action: "workspace.seeded",
      resourceType: "workspace",
      resourceId: ws.id,
      metadataJson: { source: "seed.ts", services: serviceDefs.length },
    });
  }

  console.log(`[seed] demo workspace ready (slug=${DEMO_WORKSPACE_SLUG})`);
  console.log(`[seed] admin login: ${DEMO_ADMIN_EMAIL}`);
  console.log(`[seed] demo viewer: ${DEMO_VIEWER_EMAIL} (use POST /api/auth/demo)`);
}

seed()
  .catch((err) => {
    console.error("[seed] failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await pool.end();
  });
