export interface WorkerEnv {
  NODE_ENV?: string;
  DATABASE_URL: string;
  WEB_ORIGIN: string;
  DEMO_MODE?: string;
  DEMO_FAULT_ENABLED?: string;
  ENABLE_REAL_PROBER?: string;
  SESSION_COOKIE_NAME?: string;
  SESSION_TTL_HOURS?: string;
  DEMO_SESSION_TTL_HOURS?: string;

  // Grafana Cloud Free (14-day retention) managed Prometheus + Loki credentials
  GRAFANA_PROM_URL: string;
  GRAFANA_PROM_USER: string;
  GRAFANA_PROM_TOKEN: string;
  GRAFANA_LOKI_URL: string;
  GRAFANA_LOKI_USER: string;
  GRAFANA_LOKI_TOKEN: string;
  GRAFANA_OTLP_URL?: string;
  GRAFANA_OTLP_AUTH?: string;

  // Optional transactional email (Resend) for password reset links
  RESEND_API_KEY?: string;
  RESEND_FROM_EMAIL?: string;

  // Optional GitHub OAuth credentials
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
}

export function isTrue(val: string | undefined, fallback = false): boolean {
  if (val === undefined) return fallback;
  return val === "true" || val === "1";
}
