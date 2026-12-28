import type {
  Incident,
  LogEntry,
  PipelineHealth,
  ServiceSummary,
} from "@stratapulse/contracts";
import type { HistogramBucket } from "@/components/LatencyHistogram";

export interface CachedPoint {
  t: number;
  v: number | null;
}

export interface ConsoleCacheSnapshot {
  services: ServiceSummary[];
  servicesLoaded: boolean;
  incidents: Incident[];
  p50: CachedPoint[];
  p95: CachedPoint[];
  p99: CachedPoint[];
  rps: CachedPoint[];
  errRate: CachedPoint[];
  buckets: HistogramBucket[];
  logs: LogEntry[];
  pipelineHealth: PipelineHealth | null;
  lastMetricTs: string | null;
  metricsSource: "live" | "demo-synthetic" | null;
}

export function clearWorkspaceCache(): void {
  workspaceCache.console = null;
  workspaceCache.servicesPage = null;
  workspaceCache.alertsPage = null;
  workspaceCache.settingsPage = null;
}

/**
 * Lightweight in-memory cache so switching between Console, Services, Alerts,
 * and Settings never flashes empty states or causes sudden layout pop-in.
 */
export const workspaceCache: {
  console: ConsoleCacheSnapshot | null;
  servicesPage: { services: ServiceSummary[]; probes: unknown[] } | null;
  alertsPage: { rules: unknown[]; incidents: Incident[]; services: ServiceSummary[] } | null;
  settingsPage: {
    wsInfo: unknown;
    keys: unknown[];
    members: unknown[];
    audits: unknown[];
  } | null;
} = {
  console: null,
  servicesPage: null,
  alertsPage: null,
  settingsPage: null,
};
