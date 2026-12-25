import type { FastifyInstance } from "fastify";
import type { HealthCheckResponse } from "@stratapulse/contracts";
import { env } from "../config.js";
import { pool } from "../db/index.js";

async function checkHttp(url: string, headers?: Record<string, string>): Promise<"up" | "down"> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 1500);
  try {
    const res = await fetch(url, { signal: controller.signal, headers });
    return res.ok ? "up" : "down";
  } catch {
    return "down";
  } finally {
    clearTimeout(timeout);
  }
}

async function checkPostgres(): Promise<"up" | "down"> {
  try {
    await pool.query("SELECT 1");
    return "up";
  } catch {
    return "down";
  }
}

export async function healthRoutes(app: FastifyInstance): Promise<void> {
  app.get("/healthz", async (): Promise<HealthCheckResponse> => ({
    status: "ok",
    service: "stratapulse-api",
    timestamp: new Date().toISOString(),
  }));

  app.get("/readyz", async (_request, reply): Promise<HealthCheckResponse> => {
    const [postgres, prometheus, loki] = await Promise.all([
      checkPostgres(),
      checkHttp(`${env.PROMETHEUS_URL}/-/ready`),
      checkHttp(`${env.LOKI_URL}/ready`),
    ]);

    const status: HealthCheckResponse["status"] =
      postgres === "down"
        ? "error"
        : prometheus === "down" || loki === "down"
          ? "degraded"
          : "ok";

    // Distinct status semantics: PG down => 503; telemetry stores down => 200 degraded
    if (postgres === "down") {
      reply.code(503);
    }

    return {
      status,
      service: "stratapulse-api",
      timestamp: new Date().toISOString(),
      checks: { postgres, prometheus, loki },
    };
  });
}
