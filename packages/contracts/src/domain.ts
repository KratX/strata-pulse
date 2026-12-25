import { z } from "zod";
import {
  AlertSeveritySchema,
  EnvironmentSchema,
  RegionSchema,
  SeveritySchema,
  TimeRangeSchema,
} from "./constants.js";

export const AlertMetricSchema = z.enum([
  "p95_latency_ms",
  "p99_latency_ms",
  "error_rate",
  "probe_availability",
  "request_rate",
]);
export type AlertMetric = z.infer<typeof AlertMetricSchema>;

export const AlertOperatorSchema = z.enum(["gt", "gte", "lt", "lte"]);
export const AlertRuleStateSchema = z.enum([
  "ok",
  "pending",
  "firing",
  "resolving",
]);
export const AlertEvalStatusSchema = z.enum(["ok", "no_data", "eval_error"]);

export const IncidentStatusSchema = z.enum([
  "open",
  "acknowledged",
  "resolved",
]);
export type IncidentStatus = z.infer<typeof IncidentStatusSchema>;

export const IncidentSchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string().uuid(),
  serviceId: z.string().uuid(),
  alertRuleId: z.string().uuid().nullable(),
  ruleSnapshot: z.record(z.unknown()),
  region: RegionSchema.nullable(),
  dedupKey: z.string(),
  severity: AlertSeveritySchema,
  status: IncidentStatusSchema,
  summary: z.string(),
  startedAt: z.string().datetime(),
  lastSeenAt: z.string().datetime(),
  acknowledgedAt: z.string().datetime().nullable(),
  acknowledgedBy: z.string().uuid().nullable(),
  resolvedAt: z.string().datetime().nullable(),
});
export type Incident = z.infer<typeof IncidentSchema>;

export const ProbeHistoryPointSchema = z.object({
  ok: z.boolean(),
  statusCode: z.number().int(),
  durationMs: z.number().int().nonnegative(),
  region: RegionSchema.optional(),
  checkedAt: z.string().datetime(),
});
export type ProbeHistoryPoint = z.infer<typeof ProbeHistoryPointSchema>;

export const NotificationChannelTypeSchema = z.enum(["discord", "slack", "webhook"]);
export type NotificationChannelType = z.infer<typeof NotificationChannelTypeSchema>;

export const NotificationChannelSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  type: NotificationChannelTypeSchema,
  webhookPreview: z.string(),
  enabled: z.boolean(),
  events: z.array(z.string()),
  createdAt: z.string().datetime(),
});
export type NotificationChannel = z.infer<typeof NotificationChannelSchema>;

export const NotificationDeliverySchema = z.object({
  id: z.string().uuid(),
  channelId: z.string().uuid(),
  channelName: z.string().optional(),
  eventType: z.string(),
  statusCode: z.number().int().nullable(),
  ok: z.boolean(),
  errorMessage: z.string().nullable(),
  durationMs: z.number().int().nullable(),
  createdAt: z.string().datetime(),
});
export type NotificationDelivery = z.infer<typeof NotificationDeliverySchema>;

export const ServiceSummarySchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  slug: z.string(),
  environment: EnvironmentSchema,
  tags: z.array(z.string()),
  status: z.enum(["healthy", "degraded", "firing", "stale", "no_data"]),
  activeIncidents: z.number().int().nonnegative(),
  availability: z.number().min(0).max(1).nullable(),
  lastUpdatedAt: z.string().datetime().nullable(),
  lastLatencyMs: z.number().nonnegative().nullable().optional(),
  lastCheckedAt: z.string().datetime().nullable().optional(),
  history: z.array(ProbeHistoryPointSchema).optional(),
});
export type ServiceSummary = z.infer<typeof ServiceSummarySchema>;

export const LogEntrySchema = z.object({
  event_id: z.string(),
  ts: z.string().datetime(),
  ts_ns: z.string(),
  service: z.string(),
  environment: EnvironmentSchema,
  region: RegionSchema,
  severity: SeveritySchema,
  msg: z.string(),
  request_id: z.string().optional(),
  duration_ms: z.number().optional(),
  status: z.number().int().optional(),
  probe_id: z.string().optional(),
  source: z.string().optional(),
});
export type LogEntry = z.infer<typeof LogEntrySchema>;

export const DemoFaultRequestSchema = z.object({
  region: RegionSchema,
  mode: z.enum(["timeout", "error_503", "latency_spike"]),
  durationSeconds: z.number().int().min(15).max(90).default(60),
});
export type DemoFaultRequest = z.infer<typeof DemoFaultRequestSchema>;

export const PipelineHealthSchema = z.object({
  status: z.enum(["healthy", "degraded"]),
  collectorDroppedMetrics: z.number().nonnegative().nullable(),
  collectorDroppedLogs: z.number().nonnegative().nullable(),
  prometheusReachable: z.boolean(),
  lokiReachable: z.boolean(),
  postgresReachable: z.boolean(),
  scrapeLagSeconds: z.number().nonnegative().nullable(),
  activeSseClients: z.number().int().nonnegative(),
  evaluatorLastTickMs: z.number().nonnegative().nullable(),
  evaluatorStatus: AlertEvalStatusSchema.nullable(),
  activeFaults: z.array(
    z.object({
      region: RegionSchema,
      mode: z.string(),
      expiresAt: z.string().datetime(),
    })
  ),
  checkedAt: z.string().datetime(),
});
export type PipelineHealth = z.infer<typeof PipelineHealthSchema>;

export const StreamQuerySchema = z.object({
  env: EnvironmentSchema.default("prod"),
  range: TimeRangeSchema.default("15m"),
  region: RegionSchema.optional(),
  service: z.string().max(64).optional(),
  severity: SeveritySchema.optional(),
  since_ns: z.string().regex(/^\d+$/).optional(),
});
export type StreamQuery = z.infer<typeof StreamQuerySchema>;

export const SseMetricsEventSchema = z.object({
  ts: z.string().datetime(),
  range: TimeRangeSchema,
  points: z.array(
    z.object({
      metric: z.string(),
      region: z.string().optional(),
      service: z.string().optional(),
      timestamp: z.number(),
      value: z.number().nullable(),
    })
  ),
});

export const SseIncidentEventSchema = z.object({
  action: z.enum(["opened", "acknowledged", "resolved"]),
  incident: IncidentSchema,
});

export const SseDroppedEventSchema = z.object({
  stream: z.enum(["logs", "metrics"]),
  count: z.number().int().positive(),
});

export const SseHeartbeatEventSchema = z.object({
  ts: z.string().datetime(),
});

export const HealthCheckResponseSchema = z.object({
  status: z.enum(["ok", "degraded", "error"]),
  service: z.string(),
  timestamp: z.string().datetime(),
  checks: z
    .object({
      postgres: z.enum(["up", "down"]),
      prometheus: z.enum(["up", "down"]),
      loki: z.enum(["up", "down"]),
    })
    .optional(),
});
export type HealthCheckResponse = z.infer<typeof HealthCheckResponseSchema>;
