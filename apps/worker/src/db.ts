import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const workspaces = pgTable("workspaces", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  isDemo: boolean("is_demo").default(false).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const workspaceMembers = pgTable(
  "workspace_members",
  {
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    role: text("role").$type<"admin" | "operator" | "viewer">().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.userId] })]
);

export const sessions = pgTable("sessions", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  csrfToken: text("csrf_token").notNull(),
  isDemo: boolean("is_demo").default(false).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const services = pgTable(
  "services",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    environment: text("environment").$type<"prod" | "staging">().notNull(),
    tags: text("tags").array().notNull().default(sql`ARRAY[]::text[]`),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex("idx_services_workspace_slug_env").on(table.workspaceId, table.slug, table.environment)]
);

export const probes = pgTable("probes", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  serviceId: uuid("service_id").notNull().references(() => services.id, { onDelete: "cascade" }),
  region: text("region").$type<"us-east" | "us-west" | "eu-central" | "ap-south">().notNull(),
  endpoint: text("endpoint").notNull(),
  method: text("method").default("GET").notNull(),
  intervalSeconds: integer("interval_seconds").default(60).notNull(),
  timeoutMs: integer("timeout_ms").default(2500).notNull(),
  expectedStatus: integer("expected_status").default(200).notNull(),
  enabled: boolean("enabled").default(true).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const alertRules = pgTable("alert_rules", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  serviceId: uuid("service_id").notNull().references(() => services.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  metric: text("metric").$type<"p95_latency_ms" | "p99_latency_ms" | "error_rate" | "probe_availability" | "request_rate">().notNull(),
  aggregation: text("aggregation").notNull(),
  operator: text("operator").$type<"gt" | "gte" | "lt" | "lte">().notNull(),
  threshold: doublePrecision("threshold").notNull(),
  windowSeconds: integer("window_seconds").notNull(),
  forDurationSeconds: integer("for_duration_seconds").default(0).notNull(),
  resolveForDurationSeconds: integer("resolve_for_duration_seconds").default(60).notNull(),
  severity: text("severity").$type<"warning" | "critical">().notNull(),
  enabled: boolean("enabled").default(true).notNull(),
  state: text("state").$type<"ok" | "pending" | "firing" | "resolving">().default("ok").notNull(),
  pendingSince: timestamp("pending_since", { withTimezone: true }),
  healthySince: timestamp("healthy_since", { withTimezone: true }),
  lastEvalStatus: text("last_eval_status").$type<"ok" | "no_data" | "eval_error">(),
  lastEvaluatedAt: timestamp("last_evaluated_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const incidents = pgTable(
  "incidents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    serviceId: uuid("service_id").notNull().references(() => services.id, { onDelete: "cascade" }),
    alertRuleId: uuid("alert_rule_id").references(() => alertRules.id, { onDelete: "set null" }),
    ruleSnapshotJson: jsonb("rule_snapshot_json").$type<Record<string, unknown>>().notNull(),
    region: text("region").$type<"us-east" | "us-west" | "eu-central" | "ap-south">(),
    dedupKey: text("dedup_key").notNull(),
    severity: text("severity").$type<"warning" | "critical">().notNull(),
    status: text("status").$type<"open" | "acknowledged" | "resolved">().default("open").notNull(),
    summary: text("summary").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).defaultNow().notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).defaultNow().notNull(),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
    acknowledgedBy: uuid("acknowledged_by").references(() => users.id, { onDelete: "set null" }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("idx_incidents_active_dedup")
      .on(table.workspaceId, table.dedupKey)
      .where(sql`${table.status} IN ('open', 'acknowledged')`),
  ]
);

export const auditEvents = pgTable("audit_events", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  actorType: text("actor_type").$type<"user" | "system">().notNull(),
  actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
  action: text("action").notNull(),
  resourceType: text("resource_type").notNull(),
  resourceId: uuid("resource_id"),
  metadataJson: jsonb("metadata_json").$type<Record<string, unknown>>().default({}).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const dashboardPrefs = pgTable(
  "dashboard_prefs",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    layoutJson: jsonb("layout_json").$type<Record<string, unknown>>().default({}).notNull(),
    defaultTimeRange: text("default_time_range").$type<"15m" | "1h" | "6h" | "24h">().default("15m").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.workspaceId] })]
);

export const apiKeys = pgTable(
  "api_keys",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    keyPrefix: text("key_prefix").notNull(),
    keyHash: text("key_hash").notNull().unique(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_api_keys_workspace").on(table.workspaceId, table.createdAt)]
);

export const probeResults = pgTable(
  "probe_results",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    serviceId: uuid("service_id").notNull().references(() => services.id, { onDelete: "cascade" }),
    probeId: uuid("probe_id").notNull().references(() => probes.id, { onDelete: "cascade" }),
    region: text("region").$type<"us-east" | "us-west" | "eu-central" | "ap-south">().notNull(),
    ok: boolean("ok").notNull(),
    statusCode: integer("status_code").default(0).notNull(),
    durationMs: integer("duration_ms").default(0).notNull(),
    errorMessage: text("error_message"),
    checkedAt: timestamp("checked_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_probe_results_workspace_service_time").on(table.workspaceId, table.serviceId, table.checkedAt),
    index("idx_probe_results_probe_time").on(table.probeId, table.checkedAt),
  ]
);

export const notificationChannels = pgTable(
  "notification_channels",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    type: text("type").$type<"discord" | "slack" | "webhook">().notNull(),
    webhookUrl: text("webhook_url").notNull(),
    enabled: boolean("enabled").default(true).notNull(),
    events: text("events").array().notNull().default(sql`ARRAY['incident.opened', 'incident.resolved']::text[]`),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_notification_channels_workspace").on(table.workspaceId, table.enabled)]
);

export const notificationDeliveries = pgTable(
  "notification_deliveries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    channelId: uuid("channel_id").notNull().references(() => notificationChannels.id, { onDelete: "cascade" }),
    eventType: text("event_type").notNull(),
    statusCode: integer("status_code"),
    ok: boolean("ok").notNull(),
    errorMessage: text("error_message"),
    durationMs: integer("duration_ms"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_notification_deliveries_workspace_time").on(table.workspaceId, table.createdAt)]
);

export const alertSilences = pgTable(
  "alert_silences",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    serviceId: uuid("service_id").references(() => services.id, { onDelete: "cascade" }),
    reason: text("reason").default("Scheduled maintenance").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).defaultNow().notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_alert_silences_workspace_ends").on(table.workspaceId, table.endsAt)]
);

export const workspaceInvites = pgTable(
  "workspace_invites",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: text("role").$type<"admin" | "operator" | "viewer">().notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    invitedBy: uuid("invited_by").references(() => users.id, { onDelete: "set null" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_workspace_invites_workspace").on(table.workspaceId, table.createdAt)]
);

export const passwordResetTokens = pgTable(
  "password_reset_tokens",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_password_reset_tokens_user").on(table.userId, table.expiresAt)]
);

export const schema = {
  users,
  workspaces,
  workspaceMembers,
  sessions,
  services,
  probes,
  alertRules,
  incidents,
  auditEvents,
  dashboardPrefs,
  apiKeys,
  probeResults,
  notificationChannels,
  notificationDeliveries,
  alertSilences,
  workspaceInvites,
  passwordResetTokens,
};

export function createDb(databaseUrl: string) {
  const client = neon(databaseUrl);
  return drizzle(client, { schema });
}
export type WorkerDb = ReturnType<typeof createDb>;

export interface RecentProbeResultRow {
  serviceId: string;
  probeId: string;
  region: "us-east" | "us-west" | "eu-central" | "ap-south";
  ok: boolean;
  statusCode: number;
  durationMs: number;
  errorMessage: string | null;
  checkedAt: Date;
}

/**
 * Fetches the most recent N probe results per service or probe in a single SQL
 * window-function round-trip instead of N+1 HTTP calls over neon-http.
 */
export async function fetchRecentProbeResults(
  db: WorkerDb,
  opts: {
    workspaceId: string;
    groupBy: "service_id" | "probe_id";
    perGroupLimit: number;
    since?: Date;
  }
): Promise<Map<string, RecentProbeResultRow[]>> {
  const groupCol = sql.raw(opts.groupBy === "probe_id" ? "probe_id" : "service_id");
  const sinceClause = opts.since
    ? sql`AND checked_at > ${opts.since.toISOString()}::timestamptz`
    : sql``;
  const result = await db
    .execute(sql`
      SELECT service_id, probe_id, region, ok, status_code, duration_ms, error_message, checked_at
      FROM (
        SELECT
          service_id, probe_id, region, ok, status_code, duration_ms, error_message, checked_at,
          ROW_NUMBER() OVER (PARTITION BY ${groupCol} ORDER BY checked_at DESC) AS rn
        FROM probe_results
        WHERE workspace_id = ${opts.workspaceId}::uuid
        ${sinceClause}
      ) ranked
      WHERE rn <= ${opts.perGroupLimit}
      ORDER BY checked_at DESC
    `)
    .catch(() => ({ rows: [] as Record<string, unknown>[] }));

  const map = new Map<string, RecentProbeResultRow[]>();
  const rows = (result.rows ?? []) as Array<Record<string, unknown>>;
  for (const r of rows) {
    const key = String(r[opts.groupBy]);
    const list = map.get(key) ?? [];
    list.push({
      serviceId: String(r.service_id),
      probeId: String(r.probe_id),
      region: String(r.region) as RecentProbeResultRow["region"],
      ok: Boolean(r.ok),
      statusCode: Number(r.status_code ?? 0),
      durationMs: Number(r.duration_ms ?? 0),
      errorMessage: r.error_message == null ? null : String(r.error_message),
      checkedAt: new Date(String(r.checked_at)),
    });
    map.set(key, list);
  }
  return map;
}
