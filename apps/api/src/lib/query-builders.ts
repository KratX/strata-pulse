import {
  calculatePromqlStepSeconds,
  type Environment,
  type Region,
  type Severity,
} from "@stratapulse/contracts";

/**
 * Escapes a value for safe interpolation inside a PromQL / LogQL double-quoted label matcher.
 * Rejects control characters and strips quotes/backslashes safely.
 */
export function escapeLabelValue(raw: string): string {
  return raw
    .replace(/[\x00-\x1f\x7f]/g, "")
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"');
}

export function buildLabelSelector(
  labels: Record<string, string | undefined>,
  operator: "=" | "!=" = "="
): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(labels)) {
    if (v === undefined || v === "") continue;
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(k)) {
      throw new Error(`Invalid label name: ${k}`);
    }
    parts.push(`${k}${operator}"${escapeLabelValue(v)}"`);
  }
  return `{${parts.join(",")}}`;
}

export interface MetricQueryScope {
  workspaceSlug: string;
  environment: Environment;
  service?: string;
  region?: Region;
}

export function buildLatencyPercentilePromql(
  scope: MetricQueryScope,
  quantile: 0.5 | 0.95 | 0.99,
  rangeSeconds: number
): string {
  const sel = buildLabelSelector({
    workspace_id: scope.workspaceSlug,
    environment: scope.environment,
    service: scope.service,
    region: scope.region,
  });
  const win = rangeSeconds <= 900 ? "1m" : rangeSeconds <= 3600 ? "2m" : "5m";
  return `histogram_quantile(${quantile}, sum by (le) (rate(http_server_request_duration_seconds_bucket${sel}[${win}]))) * 1000`;
}

export function buildLatencyHistogramSnapshotPromql(
  scope: MetricQueryScope,
  rangeSeconds: number
): string {
  const sel = buildLabelSelector({
    workspace_id: scope.workspaceSlug,
    environment: scope.environment,
    service: scope.service,
    region: scope.region,
  });
  const win = `${Math.max(60, Math.min(rangeSeconds, 86400))}s`;
  return `sum by (le) (increase(http_server_request_duration_seconds_bucket${sel}[${win}]))`;
}

export function buildRequestRatePromql(scope: MetricQueryScope): string {
  const sel = buildLabelSelector({
    workspace_id: scope.workspaceSlug,
    environment: scope.environment,
    service: scope.service,
    region: scope.region,
  });
  return `sum(rate(http_server_requests_total${sel}[1m]))`;
}

export function buildErrorRatioPromql(scope: MetricQueryScope): string {
  const baseSel = buildLabelSelector({
    workspace_id: scope.workspaceSlug,
    environment: scope.environment,
    service: scope.service,
    region: scope.region,
  });
  const errSel = buildLabelSelector({
    workspace_id: scope.workspaceSlug,
    environment: scope.environment,
    service: scope.service,
    region: scope.region,
    status_class: "5xx",
  });
  return `sum(rate(http_server_requests_total${errSel}[1m])) / clamp_min(sum(rate(http_server_requests_total${baseSel}[1m])), 0.001)`;
}

export function buildProbeAvailabilityPromql(
  scope: MetricQueryScope,
  windowSeconds: number
): string {
  const sel = buildLabelSelector({
    workspace_id: scope.workspaceSlug,
    environment: scope.environment,
    service: scope.service,
    region: scope.region,
  });
  const win = `${Math.max(15, Math.min(windowSeconds, 86400))}s`;
  return `avg_over_time(probe_success${sel}[${win}])`;
}

export interface LogQueryParams {
  workspaceSlug: string;
  environment?: Environment;
  service?: string;
  region?: Region;
  severity?: Severity;
  search?: string;
}

/**
 * Builds a tenant-scoped LogQL query compatible with Loki 3.x OTLP structured metadata.
 * Raw user LogQL is never accepted; search text is safely escaped inside a literal line filter.
 */
export function buildTenantLogql(params: LogQueryParams): string {
  const parts: string[] = [`{service_name=~"stratapulse-.*"}`];
  parts.push(`| workspace_id="${escapeLabelValue(params.workspaceSlug)}"`);
  if (params.environment) {
    parts.push(`| environment="${escapeLabelValue(params.environment)}"`);
  }
  if (params.service) {
    parts.push(`| service="${escapeLabelValue(params.service)}"`);
  }
  if (params.region) {
    parts.push(`| region="${escapeLabelValue(params.region)}"`);
  }
  if (params.severity) {
    parts.push(`| severity="${escapeLabelValue(params.severity)}"`);
  }
  if (params.search && params.search.trim().length > 0) {
    parts.push(`|= "${escapeLabelValue(params.search.trim().slice(0, 128))}"`);
  }
  return parts.join(" ");
}

export { calculatePromqlStepSeconds };
