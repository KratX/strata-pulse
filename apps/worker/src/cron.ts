import { and, asc, eq, gt, inArray, lt, lte } from "drizzle-orm";
import type { WorkerEnv } from "./env.js";
import { isTrue } from "./env.js";
import { alertRules, alertSilences, auditEvents, createDb, incidents, probeResults, probes, services, workspaces } from "./db.js";
import { grafanaLokiPush, grafanaOtlpPushMetrics, grafanaPromQuery } from "./lib/grafana.js";
import { dispatchWorkspaceNotifications } from "./lib/notify.js";
import { isSyntheticDemoEndpoint, seedAndTickDemoTelemetry } from "./lib/demo.js";
import { selector } from "./lib/queries.js";
import { validateProbeUrlEdge } from "./lib/ssrf.js";

function isBreached(value: number, op: "gt" | "gte" | "lt" | "lte", threshold: number): boolean {
  if (op === "gt") return value > threshold;
  if (op === "gte") return value >= threshold;
  if (op === "lt") return value < threshold;
  return value <= threshold;
}

async function runWithConcurrency<T>(
  items: ReadonlyArray<T>,
  limit: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  let nextIdx = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      const item = items[idx];
      if (item !== undefined) await worker(item);
    }
  });
  await Promise.all(runners);
}

async function loadActiveSilences(
  db: ReturnType<typeof createDb>,
  now: Date
): Promise<(workspaceId: string, serviceId: string) => boolean> {
  try {
    const rows = await db
      .select({ workspaceId: alertSilences.workspaceId, serviceId: alertSilences.serviceId })
      .from(alertSilences)
      .where(and(lte(alertSilences.startsAt, now), gt(alertSilences.endsAt, now)));
    const globalWs = new Set<string>();
    const perSvc = new Set<string>();
    for (const r of rows) {
      if (r.serviceId === null) globalWs.add(r.workspaceId);
      else perSvc.add(`${r.workspaceId}:${r.serviceId}`);
    }
    return (workspaceId, serviceId) =>
      globalWs.has(workspaceId) || perSvc.has(`${workspaceId}:${serviceId}`);
  } catch {
    return () => false;
  }
}

/**
 * Runs every minute via Cloudflare Cron Trigger (`* * * * *`):
 *   1. Executes real HTTP/HTTPS uptime checks for enabled user probes (SSRF-guarded)
 *   2. Pushes probe results & failure logs to Grafana Cloud (14-day retention)
 *   3. Evaluates alert rules with hysteresis & eval_frozen (never false-resolves on outage)
 */
export async function runScheduledChecks(env: WorkerEnv): Promise<void> {
  const db = createDb(env.DATABASE_URL);
  const now = new Date();
  const nowMs = now.getTime();
  const nowNano = `${BigInt(nowMs) * 1_000_000n}`;

  // 0. Keep the hosted `demo` workspace richly populated every minute (synthetic, zero external requests)
  await seedAndTickDemoTelemetry(db, env, now).catch(() => {});

  // 1. Real URL uptime probing (skips internal synthetic demo endpoints)
  if (isTrue(env.ENABLE_REAL_PROBER, true)) {
    const activeProbes = await db
      .select({
        probe: probes,
        workspaceSlug: workspaces.slug,
        serviceSlug: services.slug,
        environment: services.environment,
      })
      .from(probes)
      .innerJoin(workspaces, eq(probes.workspaceId, workspaces.id))
      .innerJoin(services, eq(probes.serviceId, services.id))
      .where(eq(probes.enabled, true))
      .orderBy(asc(probes.createdAt));

    const lokiStreams: Array<{ stream: Record<string, string>; values: Array<[string, string]> }> = [];
    const metricPoints: Array<Record<string, unknown>> = [];
    const resultRows: Array<typeof probeResults.$inferInsert> = [];

    const targetProbes = activeProbes
      .filter((p) => !isSyntheticDemoEndpoint(p.probe.endpoint))
      .slice(0, 25);

    await runWithConcurrency(targetProbes, 8, async (item) => {
      const { probe, workspaceSlug, serviceSlug, environment } = item;
      const ssrf = validateProbeUrlEdge(probe.endpoint);
      let ok = 0;
      let status = 0;
      let durationSec = 0;
      let errMsg: string | null = null;

      if (!ssrf.ok) {
        errMsg = `Blocked by SSRF policy: ${ssrf.reason}`;
      } else {
        const t0 = performance.now();
        try {
          const res = await fetch(probe.endpoint, {
            method: probe.method,
            redirect: "manual",
            signal: AbortSignal.timeout(Math.min(5000, probe.timeoutMs)),
            headers: { "User-Agent": "StrataPulse-EdgeProber/1.0" },
          });
          durationSec = (performance.now() - t0) / 1000;
          status = res.status;
          ok = res.status === probe.expectedStatus ? 1 : 0;
          if (!ok) errMsg = `Expected HTTP ${probe.expectedStatus}, got ${res.status}`;
          await res.body?.cancel().catch(() => {});
        } catch (err) {
          durationSec = (performance.now() - t0) / 1000;
          errMsg = err instanceof Error ? err.message : "Probe request failed";
        }
      }

      const attrs = [
        { key: "workspace_id", value: { stringValue: workspaceSlug } },
        { key: "service", value: { stringValue: serviceSlug } },
        { key: "environment", value: { stringValue: environment } },
        { key: "region", value: { stringValue: probe.region } },
        { key: "probe_id", value: { stringValue: probe.id.slice(0, 12) } },
      ];
      metricPoints.push({ attributes: attrs, timeUnixNano: nowNano, asDouble: ok });
      resultRows.push({
        workspaceId: probe.workspaceId,
        serviceId: probe.serviceId,
        probeId: probe.id,
        region: probe.region,
        ok: ok === 1,
        statusCode: status,
        durationMs: Math.max(0, Math.round(durationSec * 1000)),
        errorMessage: errMsg,
        checkedAt: now,
      });

      if (!ok || durationSec > 1.5) {
        lokiStreams.push({
          stream: {
            workspace_id: workspaceSlug,
            service: serviceSlug,
            environment,
            region: probe.region,
            severity: ok ? "warn" : "error",
          },
          values: [
            [
              nowNano,
              JSON.stringify({
                ts: now.toISOString(),
                event_id: `evt_${crypto.randomUUID().slice(0, 12)}`,
                msg: errMsg ?? `Slow probe response (${Math.round(durationSec * 1000)}ms)`,
                duration_ms: Math.round(durationSec * 1000),
                status,
                probe_id: probe.id.slice(0, 12),
                source: "cf-cron-prober",
              }),
            ],
          ],
        });
      }
    });

    if (resultRows.length > 0) {
      await db.insert(probeResults).values(resultRows).catch(() => {});
    }
    // Prune probe history older than 7 days every ~10 minutes to stay lean on Neon Free
    if (now.getUTCMinutes() % 10 === 0) {
      const cutoff = new Date(nowMs - 7 * 24 * 60 * 60 * 1000);
      await db.delete(probeResults).where(lt(probeResults.checkedAt, cutoff)).catch(() => {});
    }

    if (lokiStreams.length > 0) {
      await grafanaLokiPush(env, lokiStreams).catch(() => {});
    }
    if (metricPoints.length > 0) {
      await grafanaOtlpPushMetrics(env, {
        resourceMetrics: [
          {
            resource: { attributes: [{ key: "service.name", value: { stringValue: "stratapulse-cf-prober" } }] },
            scopeMetrics: [
              {
                scope: { name: "stratapulse.edge", version: "1.0.0" },
                metrics: [{ name: "probe_success", gauge: { dataPoints: metricPoints } }],
              },
            ],
          },
        ],
      }).catch(() => {});
    }
  }

  // 2. Alert evaluation (with hysteresis + eval_frozen, bounded concurrency, preloaded silences)
  const [rules, isServiceSilenced] = await Promise.all([
    db
      .select({
        rule: alertRules,
        workspaceSlug: workspaces.slug,
        serviceSlug: services.slug,
        serviceName: services.name,
        environment: services.environment,
      })
      .from(alertRules)
      .innerJoin(workspaces, eq(alertRules.workspaceId, workspaces.id))
      .innerJoin(services, eq(alertRules.serviceId, services.id))
      .where(eq(alertRules.enabled, true)),
    loadActiveSilences(db, now),
  ]);

  await runWithConcurrency(rules, 6, async (item) => {
    const { rule, workspaceSlug, serviceSlug, serviceName, environment } = item;
    const sel = selector({ workspace_id: workspaceSlug, service: serviceSlug, environment });
    const win = `${Math.max(60, rule.windowSeconds)}s`;
    const expr =
      rule.metric === "probe_availability"
        ? `min(avg_over_time(probe_success${sel}[${win}]))`
        : rule.metric === "error_rate"
          ? `(sum(rate(http_server_requests_total${selector({ workspace_id: workspaceSlug, service: serviceSlug, environment, status_class: "5xx" })}[${win}])) or vector(0)) / clamp_min(sum(rate(http_server_requests_total${sel}[${win}])), 0.001)`
          : rule.metric === "p95_latency_ms"
            ? `histogram_quantile(0.95, sum by (le) (rate(http_server_request_duration_seconds_bucket${sel}[${win}]))) * 1000`
            : rule.metric === "p99_latency_ms"
              ? `histogram_quantile(0.99, sum by (le) (rate(http_server_request_duration_seconds_bucket${sel}[${win}]))) * 1000`
              : `sum(rate(http_server_requests_total${sel}[${win}]))`;

    let observed: number | null = null;
    let queryFailed = false;
    try {
      const vec = await grafanaPromQuery(env, expr);
      const raw = vec[0]?.value?.[1];
      if (raw !== undefined) {
        const n = Number(raw);
        if (Number.isFinite(n)) observed = n;
      }
    } catch {
      queryFailed = true;
    }

    if (queryFailed || observed === null) {
      await db
        .update(alertRules)
        .set({ lastEvalStatus: queryFailed ? "eval_error" : "no_data", lastEvaluatedAt: now })
        .where(eq(alertRules.id, rule.id));
      return;
    }

    const breached = isBreached(observed, rule.operator, rule.threshold);
    const dedupKey = `${rule.id}:${serviceSlug}`;

    if (breached) {
      const shouldFire =
        rule.state === "firing" ||
        rule.state === "resolving" ||
        rule.forDurationSeconds <= 0 ||
        (rule.state === "pending" &&
          rule.pendingSince !== null &&
          (nowMs - rule.pendingSince.getTime()) / 1000 >= rule.forDurationSeconds);

      if (shouldFire) {
        await db
          .update(alertRules)
          .set({ state: "firing", pendingSince: null, healthySince: null, lastEvalStatus: "ok", lastEvaluatedAt: now })
          .where(eq(alertRules.id, rule.id));

        if (rule.state === "firing" || rule.state === "resolving") {
          await db
            .update(incidents)
            .set({ lastSeenAt: now })
            .where(
              and(
                eq(incidents.workspaceId, rule.workspaceId),
                eq(incidents.dedupKey, dedupKey),
                inArray(incidents.status, ["open", "acknowledged"])
              )
            );
        } else {
          const [created] = await db
            .insert(incidents)
            .values({
              workspaceId: rule.workspaceId,
              serviceId: rule.serviceId,
              alertRuleId: rule.id,
              ruleSnapshotJson: { ruleName: rule.name, metric: rule.metric, threshold: rule.threshold, observed },
              dedupKey,
              severity: rule.severity,
              status: "open",
              summary: `${serviceName}: ${rule.name} (observed ${observed.toFixed(3)})`,
              startedAt: now,
              lastSeenAt: now,
            })
            .onConflictDoNothing()
            .returning();

          if (created) {
            await db.insert(auditEvents).values({
              workspaceId: rule.workspaceId,
              actorType: "system",
              actorUserId: null,
              action: "incident.opened",
              resourceType: "incident",
              resourceId: created.id,
              metadataJson: { ruleId: rule.id, observed },
            });
            if (!isServiceSilenced(rule.workspaceId, rule.serviceId)) {
              await dispatchWorkspaceNotifications(db, rule.workspaceId, {
                eventType: "incident.opened",
                title: `[${rule.severity.toUpperCase()}] ${serviceName}: ${rule.name}`,
                summary: created.summary,
                severity: rule.severity,
                timestamp: now.toISOString(),
              });
            }
          }
        }
      } else {
        await db
          .update(alertRules)
          .set({
            state: "pending",
            pendingSince: rule.pendingSince ?? now,
            lastEvalStatus: "ok",
            lastEvaluatedAt: now,
          })
          .where(eq(alertRules.id, rule.id));
      }
    } else if (rule.state === "firing" || rule.state === "resolving") {
      const healthyStart = rule.healthySince ?? now;
      if ((nowMs - healthyStart.getTime()) / 1000 >= rule.resolveForDurationSeconds) {
        await db
          .update(alertRules)
          .set({ state: "ok", pendingSince: null, healthySince: null, lastEvalStatus: "ok", lastEvaluatedAt: now })
          .where(eq(alertRules.id, rule.id));
        const resolved = await db
          .update(incidents)
          .set({ status: "resolved", resolvedAt: now, lastSeenAt: now })
          .where(
            and(
              eq(incidents.workspaceId, rule.workspaceId),
              eq(incidents.dedupKey, dedupKey),
              inArray(incidents.status, ["open", "acknowledged"])
            )
          )
          .returning();
        for (const r of resolved) {
          await db.insert(auditEvents).values({
            workspaceId: rule.workspaceId,
            actorType: "system",
            actorUserId: null,
            action: "incident.resolved",
            resourceType: "incident",
            resourceId: r.id,
          });
          if (!isServiceSilenced(rule.workspaceId, rule.serviceId)) {
            await dispatchWorkspaceNotifications(db, rule.workspaceId, {
              eventType: "incident.resolved",
              title: `Resolved: ${serviceName} — ${rule.name}`,
              summary: r.summary,
              severity: "info",
              timestamp: now.toISOString(),
            });
          }
        }
      } else {
        await db
          .update(alertRules)
          .set({ state: "resolving", healthySince: healthyStart, lastEvalStatus: "ok", lastEvaluatedAt: now })
          .where(eq(alertRules.id, rule.id));
      }
    } else {
      await db
        .update(alertRules)
        .set({ state: "ok", pendingSince: null, healthySince: null, lastEvalStatus: "ok", lastEvaluatedAt: now })
        .where(eq(alertRules.id, rule.id));
    }
  });
}
