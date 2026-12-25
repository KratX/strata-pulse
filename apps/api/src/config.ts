import { config as loadDotenv } from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load infra/.env when running locally outside Docker Compose
loadDotenv({ path: path.resolve(__dirname, "../../../infra/.env") });
loadDotenv();

const booleanFlag = z
  .enum(["true", "false", "1", "0"])
  .transform((v) => v === "true" || v === "1");

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  API_HOST: z.string().default("127.0.0.1"),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  WEB_ORIGIN: z.string().url().default("http://localhost:3000"),
  DATABASE_URL: z
    .string()
    .min(1)
    .default("postgresql://stratapulse:stratapulse_dev@127.0.0.1:5432/stratapulse"),
  PROMETHEUS_URL: z.string().url().default("http://127.0.0.1:9090"),
  LOKI_URL: z.string().url().default("http://127.0.0.1:3100"),
  LOKI_TENANT_ID: z.string().min(1).default("demo"),
  OTEL_METRICS_URL: z.string().url().default("http://127.0.0.1:8888/metrics"),
  OTEL_HTTP_URL: z.string().url().default("http://127.0.0.1:4318"),
  DEMO_MODE: booleanFlag.default("true"),
  DEMO_FAULT_ENABLED: booleanFlag.default("true"),
  ENABLE_REAL_PROBER: booleanFlag.default("true"),
  ALLOW_INTERNAL_PROBES: booleanFlag.default("false"),
  SESSION_COOKIE_NAME: z.string().min(1).default("sp_session"),
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(24),
  DEMO_SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(24).default(4),
});

export type AppConfig = z.infer<typeof EnvSchema>;
export const env: AppConfig = EnvSchema.parse(process.env);

/**
 * Allows the configured WEB_ORIGIN plus its matching loopback twin in local dev
 * (http://localhost:<port> <-> http://127.0.0.1:<port>).
 * External origins are strictly rejected.
 */
export function buildAllowedOrigins(webOrigin: string): Set<string> {
  const allowed = new Set<string>([webOrigin]);
  try {
    const parsed = new URL(webOrigin);
    if (parsed.hostname === "localhost") {
      parsed.hostname = "127.0.0.1";
      allowed.add(parsed.origin);
    } else if (parsed.hostname === "127.0.0.1") {
      parsed.hostname = "localhost";
      allowed.add(parsed.origin);
    }
  } catch {
    // Keep exact string only
  }
  return allowed;
}

export const allowedOrigins = buildAllowedOrigins(env.WEB_ORIGIN);

export function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  return allowedOrigins.has(origin);
}
