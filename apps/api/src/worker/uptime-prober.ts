import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { env } from "../config.js";
import { db } from "../db/index.js";
import { probes, services, workspaces } from "../db/schema.js";
import { validateProbeUrl } from "../lib/ssrf-guard.js";

const lastRunByProbeId = new Map<string, number>();

function strAttr(key: string, value: string) {
  return { key, value: { stringValue: value } };
}

/**
 * Executes real HTTP/HTTPS uptime checks for enabled user-configured probes in PostgreSQL.
 * Skips synthetic local demo hosts (`target-*:8080`) which telemetry/prober owns locally.
 * Re-validates DNS/IP on every check (SSRF + DNS-rebinding defense).
 */
export async function runRealProbeTick(): Promise<{ checked: number; failed: number }> {
  let checked = 0;
  let failed = 0;

  try {
    const rows = await db
      .select({
        probe: probes,
        workspaceSlug: workspaces.slug,
        serviceSlug: services.slug,
        environment: services.environment,
      })
      .from(probes)
      .innerJoin(workspaces, eq(probes.workspaceId, workspaces.id))
      .innerJoin(services, eq(probes.serviceId, services.id))
      .where(eq(probes.enabled, true));

    const activeIds = new Set(rows.map((r) => r.probe.id));
    for (const id of lastRunByProbeId.keys()) {
      if (!activeIds.has(id)) lastRunByProbeId.delete(id);
    }

    const nowMs = Date.now();
    const due = rows.filter((r) => {
      if (r.probe.endpoint.includes("://target-")) return false; // owned by local demo prober
      const last = lastRunByProbeId.get(r.probe.id) ?? 0;
      return nowMs - last >= r.probe.intervalSeconds * 1000;
    });

    if (due.length === 0) return { checked: 0, failed: 0 };

    const timeUnixNano = `${BigInt(nowMs) * 1_000_000n}`;
    const successPoints: Array<Record<string, unknown>> = [];
    const durationPoints: Array<Record<string, unknown>> = [];
    const logRecords: Array<Record<string, unknown>> = [];

    // Cap concurrency to 10 real outbound checks per tick
    for (let i = 0; i < due.length; i += 10) {
      const batch = due.slice(i, i + 10);
      await Promise.all(
        batch.map(async (item) => {
          const { probe, workspaceSlug, serviceSlug, environment } = item;
          lastRunByProbeId.set(probe.id, nowMs);
          checked += 1;

          const ssrf = await validateProbeUrl(probe.endpoint, {
            allowInternalHosts: env.ALLOW_INTERNAL_PROBES,
          });

          let ok = 0;
          let status = 0;
          let durationSec = 0;
          let errMsg: string | null = null;

          if (!ssrf.ok) {
            failed += 1;
            errMsg = `Blocked by SSRF policy: ${ssrf.reason}`;
          } else {
            const t0 = performance.now();
            try {
              const res = await fetch(probe.endpoint, {
                method: probe.method,
                redirect: "manual",
                signal: AbortSignal.timeout(probe.timeoutMs),
                headers: { "User-Agent": "StrataPulse-UptimeProber/1.0" },
              });
              durationSec = (performance.now() - t0) / 1000;
              status = res.status;
              ok = res.status === probe.expectedStatus ? 1 : 0;
              if (!ok) {
                failed += 1;
                errMsg = `Expected HTTP ${probe.expectedStatus}, got ${res.status}`;
              }
            } catch (err) {
              durationSec = (performance.now() - t0) / 1000;
              failed += 1;
              errMsg =
                err instanceof Error && err.name === "TimeoutError"
                  ? `Probe timed out after ${probe.timeoutMs}ms`
                  : `Probe request failed (${err instanceof Error ? err.message : "network error"})`;
            }
          }

          const attrs = [
            strAttr("workspace_id", workspaceSlug),
            strAttr("service", serviceSlug),
            strAttr("environment", environment),
            strAttr("region", probe.region),
            strAttr("probe_id", probe.id.slice(0, 12)),
          ];

          successPoints.push({
            attributes: attrs,
            timeUnixNano,
            asDouble: ok,
          });
          durationPoints.push({
            attributes: attrs,
            timeUnixNano,
            asDouble: Number(durationSec.toFixed(4)),
          });

          if (!ok || durationSec > 1.0) {
            logRecords.push({
              timeUnixNano,
              severityNumber: ok ? 13 : 17,
              severityText: ok ? "warn" : "error",
              body: {
                stringValue: JSON.stringify({
                  ts: new Date().toISOString(),
                  event_id: `evt_${crypto.randomBytes(6).toString("hex")}`,
                  msg:
                    errMsg ??
                    `Slow probe response for ${probe.endpoint} (${Math.round(durationSec * 1000)}ms)`,
                  duration_ms: Math.round(durationSec * 1000),
                  status,
                  probe_id: probe.id.slice(0, 12),
                  source: "uptime-prober",
                }),
              },
              attributes: [
                strAttr("workspace_id", workspaceSlug),
                strAttr("service", serviceSlug),
                strAttr("environment", environment),
                strAttr("region", probe.region),
                strAttr("severity", ok ? "warn" : "error"),
              ],
            });
          }
        })
      );
    }

    await fetch(`${env.OTEL_HTTP_URL}/v1/metrics`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        resourceMetrics: [
          {
            resource: { attributes: [strAttr("service.name", "stratapulse-uptime-prober")] },
            scopeMetrics: [
              {
                scope: { name: "stratapulse.uptime", version: "1.0.0" },
                metrics: [
                  { name: "probe_success", gauge: { dataPoints: successPoints } },
                  { name: "probe_duration_seconds", unit: "s", gauge: { dataPoints: durationPoints } },
                ],
              },
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(3000),
    }).catch(() => {});

    if (logRecords.length > 0) {
      await fetch(`${env.OTEL_HTTP_URL}/v1/logs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          resourceLogs: [
            {
              resource: { attributes: [strAttr("service.name", "stratapulse-uptime-prober")] },
              scopeLogs: [{ scope: { name: "stratapulse.uptime", version: "1.0.0" }, logRecords }],
            },
          ],
        }),
        signal: AbortSignal.timeout(3000),
      }).catch(() => {});
    }
  } catch (err) {
    console.error("[uptime-prober] tick error:", err);
  }

  return { checked, failed };
}

export function startRealProbeLoop(tickMs = 10_000): () => void {
  let stopped = false;
  let timer: NodeJS.Timeout | null = null;

  const scheduleNext = () => {
    if (stopped) return;
    timer = setTimeout(() => {
      void runRealProbeTick().finally(scheduleNext);
    }, tickMs);
  };

  void runRealProbeTick().finally(scheduleNext);

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
