import Fastify from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import { allowedOrigins, env } from "./config.js";
import { pool } from "./db/index.js";
import { healthRoutes } from "./routes/health.js";
import { authRoutes } from "./routes/auth.js";
import { serviceRoutes } from "./routes/services.js";
import { metricsRoutes } from "./routes/metrics.js";
import { logRoutes } from "./routes/logs.js";
import { alertRoutes } from "./routes/alerts.js";
import { platformRoutes } from "./routes/platform.js";
import { saasRoutes } from "./routes/saas.js";
import { startAlertEvaluatorLoop } from "./worker/alert-evaluator.js";
import { startRealProbeLoop } from "./worker/uptime-prober.js";

function parseMode(): "all" | "api" | "worker" {
  const modeArg = process.argv.find((arg) => arg.startsWith("--mode="));
  const value = modeArg?.split("=")[1];
  if (value === "api" || value === "worker") return value;
  return "all";
}

async function main(): Promise<void> {
  const mode = parseMode();

  if (mode === "worker") {
    console.log("[worker] Starting standalone Alert Evaluator (15s tick) & real URL uptime prober");
    const stopEval = startAlertEvaluatorLoop(15_000);
    const stopProber = env.ENABLE_REAL_PROBER ? startRealProbeLoop(10_000) : () => {};
    const shutdownWorker = async (signal: string) => {
      console.log(`[worker] shutting down (${signal})`);
      stopEval();
      stopProber();
      await pool.end();
      process.exit(0);
    };
    process.on("SIGINT", () => void shutdownWorker("SIGINT"));
    process.on("SIGTERM", () => void shutdownWorker("SIGTERM"));
    return;
  }

  const app = Fastify({
    logger: {
      level: env.NODE_ENV === "production" ? "info" : "debug",
    },
    bodyLimit: 1024 * 1024, // 1 MB payload cap
  });

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
  });

  await app.register(cors, {
    origin: [...allowedOrigins],
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "X-CSRF-Token"],
  });

  await app.register(cookie);

  await app.register(healthRoutes);
  await app.register(authRoutes);
  await app.register(serviceRoutes);
  await app.register(metricsRoutes);
  await app.register(logRoutes);
  await app.register(alertRoutes);
  await app.register(platformRoutes);
  await app.register(saasRoutes);

  app.setErrorHandler((err, _request, reply) => {
    app.log.error(err);
    const statusCode =
      typeof (err as { statusCode?: number }).statusCode === "number"
        ? (err as { statusCode: number }).statusCode
        : 500;
    const message =
      err instanceof Error ? err.message : "An unexpected error occurred";
    reply.code(statusCode).send({
      error: statusCode >= 500 ? "internal_error" : "request_error",
      message: statusCode >= 500 ? "An unexpected error occurred" : message,
    });
  });

  const stopEvaluator = mode === "all" ? startAlertEvaluatorLoop(15_000) : () => {};
  const stopProber =
    mode === "all" && env.ENABLE_REAL_PROBER ? startRealProbeLoop(10_000) : () => {};

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, "shutting down");
    stopEvaluator();
    stopProber();
    await app.close();
    await pool.end();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  await app.listen({ host: env.API_HOST, port: env.API_PORT });
  app.log.info(
    `StrataPulse API listening on http://${env.API_HOST}:${env.API_PORT} (mode=${mode})`
  );
}

main().catch((err) => {
  console.error("[api] failed to start:", err);
  process.exit(1);
});
