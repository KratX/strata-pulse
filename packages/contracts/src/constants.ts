import { z } from "zod";

/**
 * Strict allowlist of indexed labels permitted in Prometheus & Loki streams.
 * High-cardinality fields (request_id, trace_id, user_id, url_path, etc.)
 * MUST remain inside JSON log bodies only.
 */
export const INDEXED_LABEL_ALLOWLIST = [
  "workspace_id",
  "service",
  "environment",
  "region",
  "severity",
  "status_class",
  "probe_id",
] as const;

export const IndexedLabelSchema = z.enum(INDEXED_LABEL_ALLOWLIST);
export type IndexedLabel = z.infer<typeof IndexedLabelSchema>;

export const REGIONS = ["us-east", "us-west", "eu-central", "ap-south"] as const;
export const RegionSchema = z.enum(REGIONS);
export type Region = z.infer<typeof RegionSchema>;

export const ENVIRONMENTS = ["prod", "staging"] as const;
export const EnvironmentSchema = z.enum(ENVIRONMENTS);
export type Environment = z.infer<typeof EnvironmentSchema>;

export const SEVERITIES = ["debug", "info", "warn", "error"] as const;
export const SeveritySchema = z.enum(SEVERITIES);
export type Severity = z.infer<typeof SeveritySchema>;

export const ALERT_SEVERITIES = ["warning", "critical"] as const;
export const AlertSeveritySchema = z.enum(ALERT_SEVERITIES);
export type AlertSeverity = z.infer<typeof AlertSeveritySchema>;

export const WORKSPACE_ROLES = ["admin", "operator", "viewer"] as const;
export const WorkspaceRoleSchema = z.enum(WORKSPACE_ROLES);
export type WorkspaceRole = z.infer<typeof WorkspaceRoleSchema>;

export const TIME_RANGES = ["15m", "1h", "6h", "24h"] as const;
export const TimeRangeSchema = z.enum(TIME_RANGES);
export type TimeRange = z.infer<typeof TimeRangeSchema>;

export const TIME_RANGE_SECONDS: Record<TimeRange, number> = {
  "15m": 15 * 60,
  "1h": 60 * 60,
  "6h": 6 * 60 * 60,
  "24h": 24 * 60 * 60,
};

/**
 * Explicit histogram buckets (seconds) tuned for API/probe latency
 * so histogram_quantile stays accurate across millisecond-to-second ranges.
 */
export const LATENCY_HISTOGRAM_BUCKETS_SEC = [
  0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5,
] as const;

/**
 * Aligns PromQL query_range step to chart width (~600 points/series max)
 * so switching 15m -> 24h never floods uPlot with tens of thousands of raw points.
 */
export function calculatePromqlStepSeconds(
  rangeSeconds: number,
  options?: { minStepSeconds?: number; targetPoints?: number }
): number {
  const minStep = options?.minStepSeconds ?? 5;
  const targetPoints = options?.targetPoints ?? 600;
  return Math.max(minStep, Math.ceil(rangeSeconds / targetPoints));
}
