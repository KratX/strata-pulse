import { and, eq, inArray } from "drizzle-orm";
import type { Incident, Region } from "@stratapulse/contracts";
import { db } from "../db/index.js";
import { alertRules, incidents, services, workspaces } from "../db/schema.js";
import { recordAuditEvent } from "../lib/audit.js";
import {
  buildErrorRatioPromql,
  buildLatencyPercentilePromql,
  buildProbeAvailabilityPromql,
  buildRequestRatePromql,
} from "../lib/query-builders.js";
import { promInstantQuery } from "../lib/telemetry-clients.js";
import { streamHub } from "../streams/hub.js";
import { evaluateAlertTransition } from "./alert-state-machine.js";

function toIncidentDto(row: typeof incidents.$inferSelect): Incident {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    serviceId: row.serviceId,
    alertRuleId: row.alertRuleId,
    ruleSnapshot: row.ruleSnapshotJson,
    region: row.region,
    dedupKey: row.dedupKey,
    severity: row.severity,
    status: row.status,
    summary: row.summary,
    startedAt: row.startedAt.toISOString(),
    lastSeenAt: row.lastSeenAt.toISOString(),
    acknowledgedAt: row.acknowledgedAt ? row.acknowledgedAt.toISOString() : null,
    acknowledgedBy: row.acknowledgedBy,
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
  };
}

function buildRulePromql(
  rule: typeof alertRules.$inferSelect,
  workspaceSlug: string,
  serviceSlug: string,
  environment: "prod" | "staging",
  region?: Region
): string {
  const scope = { workspaceSlug, service: serviceSlug, environment, region };
  switch (rule.metric) {
    case "probe_availability":
      return buildProbeAvailabilityPromql(scope, rule.windowSeconds);
    case "error_rate":
      return buildErrorRatioPromql(scope);
    case "p95_latency_ms":
      return buildLatencyPercentilePromql(scope, 0.95, rule.windowSeconds);
    case "p99_latency_ms":
      return buildLatencyPercentilePromql(scope, 0.99, rule.windowSeconds);
    case "request_rate":
      return buildRequestRatePromql(scope);
  }
}

export async function runAlertEvaluationTick(): Promise<{
  durationMs: number;
  status: "ok" | "no_data" | "eval_error";
}> {
  const started = performance.now();
  let hadError = false;
  let hadData = false;

  try {
    const enabledRules = await db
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
      .where(eq(alertRules.enabled, true));

    const now = new Date();

    for (const item of enabledRules) {
      const { rule, workspaceSlug, serviceSlug, serviceName, environment } = item;
      const dedupKey = `${rule.id}:${serviceSlug}`;

      let observedValue: number | null = null;
      let worstRegion: Region | null = null;
      let queryFailed = false;

      try {
        // Group by region for probe_availability so we pinpoint the failing region immediately!
        const query =
          rule.metric === "probe_availability"
            ? `min by (region) (${buildRulePromql(rule, workspaceSlug, serviceSlug, environment)})`
            : buildRulePromql(rule, workspaceSlug, serviceSlug, environment);

        const samples = await promInstantQuery(query);
        if (samples.length > 0) {
          hadData = true;
          let selectedVal: number | null = null;
          for (const s of samples) {
            const v = Number(s.value[1]);
            if (!Number.isFinite(v)) continue;
            const reg = s.metric.region as Region | undefined;
            if (rule.operator === "lt" || rule.operator === "lte") {
              if (selectedVal === null || v < selectedVal) {
                selectedVal = v;
                worstRegion = reg ?? null;
              }
            } else if (selectedVal === null || v > selectedVal) {
              selectedVal = v;
              worstRegion = reg ?? null;
            }
          }
          observedValue = selectedVal;
        }
      } catch {
        queryFailed = true;
        hadError = true;
      }

      const transition = evaluateAlertTransition({
        currentState: rule.state,
        pendingSince: rule.pendingSince,
        healthySince: rule.healthySince,
        operator: rule.operator,
        threshold: rule.threshold,
        forDurationSeconds: rule.forDurationSeconds,
        resolveForDurationSeconds: rule.resolveForDurationSeconds,
        now,
        observedValue,
        queryFailed,
      });

      await db
        .update(alertRules)
        .set({
          state: transition.nextState,
          pendingSince: transition.pendingSince,
          healthySince: transition.healthySince,
          lastEvalStatus: transition.evalStatus,
          lastEvaluatedAt: now,
          updatedAt: now,
        })
        .where(eq(alertRules.id, rule.id));

      if (transition.effect === "open_incident") {
        const snapshot = {
          ruleName: rule.name,
          metric: rule.metric,
          operator: rule.operator,
          threshold: rule.threshold,
          windowSeconds: rule.windowSeconds,
          observedValue: observedValue !== null ? Number(observedValue.toFixed(4)) : null,
        };
        const formattedVal =
          observedValue !== null
            ? rule.metric === "probe_availability" || rule.metric === "error_rate"
              ? `${(observedValue * 100).toFixed(1)}%`
              : `${observedValue.toFixed(1)}`
            : "n/a";
        const regionText = worstRegion ? ` [${worstRegion}]` : "";
        const summary = `${serviceName}${regionText}: ${rule.name} (observed ${formattedVal})`;

        // Partial unique index guarantees idempotent deduplication!
        const inserted = await db
          .insert(incidents)
          .values({
            workspaceId: rule.workspaceId,
            serviceId: rule.serviceId,
            alertRuleId: rule.id,
            ruleSnapshotJson: snapshot,
            region: worstRegion,
            dedupKey,
            severity: rule.severity,
            status: "open",
            summary,
            startedAt: now,
            lastSeenAt: now,
          })
          .onConflictDoNothing()
          .returning();

        const created = inserted[0];
        if (created) {
          await recordAuditEvent({
            workspaceId: rule.workspaceId,
            actorType: "system",
            actorUserId: null,
            action: "incident.opened",
            resourceType: "incident",
            resourceId: created.id,
            metadata: { ruleId: rule.id, region: worstRegion, observedValue },
          });
          streamHub.broadcastIncident(rule.workspaceId, "opened", toIncidentDto(created));
        }
      } else if (transition.effect === "touch_incident") {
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
      } else if (transition.effect === "resolve_incident") {
        const resolvedRows = await db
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

        for (const r of resolvedRows) {
          await recordAuditEvent({
            workspaceId: rule.workspaceId,
            actorType: "system",
            actorUserId: null,
            action: "incident.resolved",
            resourceType: "incident",
            resourceId: r.id,
            metadata: { ruleId: rule.id, observedValue },
          });
          streamHub.broadcastIncident(rule.workspaceId, "resolved", toIncidentDto(r));
        }
      }
    }
  } catch (err) {
    hadError = true;
    console.error("[evaluator] tick error:", err);
  }

  const durationMs = Math.round(performance.now() - started);
  const status: "ok" | "no_data" | "eval_error" = hadError
    ? "eval_error"
    : hadData
      ? "ok"
      : "no_data";
  streamHub.setEvaluatorStats(durationMs, status);
  return { durationMs, status };
}

export function startAlertEvaluatorLoop(intervalMs = 15_000): () => void {
  let stopped = false;
  let timer: NodeJS.Timeout | null = null;

  const scheduleNext = () => {
    if (stopped) return;
    timer = setTimeout(() => {
      void runAlertEvaluationTick().finally(scheduleNext);
    }, intervalMs);
  };

  // Initial immediate evaluation tick
  void runAlertEvaluationTick().finally(scheduleNext);

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
