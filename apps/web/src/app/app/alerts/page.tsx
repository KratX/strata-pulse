"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  Incident,
  NotificationChannel,
  NotificationChannelType,
  NotificationDelivery,
  ServiceSummary,
} from "@stratapulse/contracts";
import { useWorkspaceSession } from "@/components/AppShell";
import { useToast } from "@/components/ToastProvider";
import { workspaceCache } from "@/lib/workspace-cache";

interface AlertRuleRow {
  id: string;
  serviceId: string;
  name: string;
  metric: string;
  operator: string;
  threshold: number;
  windowSeconds: number;
  forDurationSeconds: number;
  resolveForDurationSeconds: number;
  severity: "warning" | "critical";
  enabled: boolean;
  state: "ok" | "pending" | "firing" | "resolving";
  lastEvalStatus: "ok" | "no_data" | "eval_error" | null;
}

interface SilenceRow {
  id: string;
  serviceId: string | null;
  serviceName: string | null;
  reason: string;
  startsAt: string;
  endsAt: string;
}

function lastFinite(points: Array<{ t: number; v: number | null }> | undefined): number | null {
  if (!points) return null;
  for (let i = points.length - 1; i >= 0; i -= 1) {
    const v = points[i]?.v;
    if (typeof v === "number" && Number.isFinite(v)) return v;
  }
  return null;
}

export default function AlertsPage() {
  const { user } = useWorkspaceSession();
  const { showToast } = useToast();
  const isAdmin = user.role === "admin";
  const canAck = user.role === "admin" || user.role === "operator";

  const initialServices =
    workspaceCache.alertsPage?.services ?? workspaceCache.console?.services ?? [];
  const [rules, setRules] = useState<AlertRuleRow[]>(
    (workspaceCache.alertsPage?.rules as AlertRuleRow[]) ?? []
  );
  const [incidents, setIncidents] = useState<Incident[]>(
    workspaceCache.alertsPage?.incidents ?? []
  );
  const [services, setServices] = useState<ServiceSummary[]>(initialServices);
  const [channels, setChannels] = useState<NotificationChannel[]>([]);
  const [deliveries, setDeliveries] = useState<NotificationDelivery[]>([]);
  const [silences, setSilences] = useState<SilenceRow[]>([]);
  const [statusFilter, setStatusFilter] = useState<"" | "open" | "acknowledged" | "resolved">("");

  // Live observed metric preview for threshold input
  const [observedPreview, setObservedPreview] = useState<{
    p95: number | null;
    p99: number | null;
    rps: number | null;
    errorRate: number | null;
  }>({
    p95: lastFinite(workspaceCache.console?.p95),
    p99: lastFinite(workspaceCache.console?.p99),
    rps: lastFinite(workspaceCache.console?.rps),
    errorRate: lastFinite(workspaceCache.console?.errRate),
  });

  // Maintenance window (silence) form state
  const [silServiceId, setSilServiceId] = useState("");
  const [silDurationMin, setSilDurationMin] = useState(60);
  const [silReason, setSilReason] = useState("");

  // Create notification channel state
  const [chName, setChName] = useState("");
  const [chType, setChType] = useState<NotificationChannelType>("discord");
  const [chUrl, setChUrl] = useState("");

  // Create rule state
  const [name, setName] = useState("");
  const [serviceId, setServiceId] = useState(initialServices[0]?.id ?? "");
  const [metric, setMetric] = useState("probe_availability");
  const [operator, setOperator] = useState("lt");
  const [threshold, setThreshold] = useState("0.95");
  const [severity, setSeverity] = useState<"warning" | "critical">("critical");

  const rulesRef = useRef<AlertRuleRow[]>(rules);
  const incidentsRef = useRef<Incident[]>(incidents);
  const servicesRef = useRef<ServiceSummary[]>(services);
  rulesRef.current = rules;
  incidentsRef.current = incidents;
  servicesRef.current = services;

  const load = useCallback(async () => {
    const incQs = statusFilter ? `?status=${statusFilter}&limit=50` : "?limit=50";
    const [rRes, iRes, sRes, chRes, delRes, silRes] = await Promise.all([
      fetch("/api/alert-rules", { credentials: "include" }),
      fetch(`/api/incidents${incQs}`, { credentials: "include" }),
      fetch("/api/services", { credentials: "include" }),
      fetch("/api/notifications/channels", { credentials: "include" }).catch(() => null),
      fetch("/api/notifications/deliveries", { credentials: "include" }).catch(() => null),
      fetch("/api/silences", { credentials: "include" }).catch(() => null),
    ]);
    let nextRules = rulesRef.current;
    let nextIncidents = incidentsRef.current;
    let nextServices = servicesRef.current;
    if (rRes.ok) {
      nextRules = ((await rRes.json()) as { rules: AlertRuleRow[] }).rules;
      setRules(nextRules);
    }
    if (iRes.ok) {
      nextIncidents = ((await iRes.json()) as { incidents: Incident[] }).incidents;
      setIncidents(nextIncidents);
    }
    if (sRes.ok) {
      nextServices = ((await sRes.json()) as { services: ServiceSummary[] }).services;
      setServices(nextServices);
      setServiceId((prev) => prev || nextServices[0]?.id || "");
    }
    if (chRes?.ok) {
      setChannels(((await chRes.json()) as { channels: NotificationChannel[] }).channels);
    }
    if (delRes?.ok) {
      setDeliveries(((await delRes.json()) as { deliveries: NotificationDelivery[] }).deliveries);
    }
    if (silRes?.ok) {
      setSilences(((await silRes.json()) as { silences: SilenceRow[] }).silences);
    }
    workspaceCache.alertsPage = {
      rules: nextRules,
      incidents: statusFilter ? workspaceCache.alertsPage?.incidents ?? nextIncidents : nextIncidents,
      services: nextServices,
    };
  }, [statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  // Fetch live observed metric snapshot for threshold preview when target service changes
  useEffect(() => {
    const svc = services.find((s) => s.id === serviceId);
    const qs = new URLSearchParams({ env: svc?.environment ?? "prod", range: "15m" });
    if (svc?.slug) qs.set("service", svc.slug);
    let cancelled = false;
    Promise.all([
      fetch(`/api/metrics/latency?${qs.toString()}`, { credentials: "include" }).catch(() => null),
      fetch(`/api/metrics/throughput?${qs.toString()}`, { credentials: "include" }).catch(() => null),
    ])
      .then(async ([latRes, thrRes]) => {
        if (cancelled) return;
        let p95: number | null = null;
        let p99: number | null = null;
        let rps: number | null = null;
        let errorRate: number | null = null;
        if (latRes?.ok) {
          const d = (await latRes.json()) as {
            series?: { p95?: Array<{ t: number; v: number | null }>; p99?: Array<{ t: number; v: number | null }> };
          };
          p95 = lastFinite(d.series?.p95);
          p99 = lastFinite(d.series?.p99);
        }
        if (thrRes?.ok) {
          const d = (await thrRes.json()) as {
            series?: { rps?: Array<{ t: number; v: number | null }>; errorRate?: Array<{ t: number; v: number | null }> };
          };
          rps = lastFinite(d.series?.rps);
          const rawErr = lastFinite(d.series?.errorRate);
          errorRate = rawErr !== null ? rawErr * 100 : null;
        }
        setObservedPreview({ p95, p99, rps, errorRate });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [serviceId, services]);

  async function createSilence(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/silences", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": user.csrfToken },
      body: JSON.stringify({
        serviceId: silServiceId || null,
        durationMinutes: Number(silDurationMin),
        reason: silReason.trim() || "Scheduled maintenance",
      }),
    });
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    if (!res.ok) {
      showToast(body.message ?? `Failed to create silence (HTTP ${res.status}).`, "error");
      return;
    }
    setSilReason("");
    showToast("Maintenance window started. Webhook notifications are muted.", "success");
    await load();
  }

  async function deleteSilence(id: string) {
    const res = await fetch(`/api/silences/${id}`, {
      method: "DELETE",
      credentials: "include",
      headers: { "X-CSRF-Token": user.csrfToken },
    });
    if (res.ok) {
      showToast("Maintenance window ended.", "success");
      await load();
    } else {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      showToast(body.message ?? "Failed to remove silence.", "error");
    }
  }

  const selectedSvcObj = services.find((s) => s.id === serviceId);
  const currentMetricText = (() => {
    if (metric === "probe_availability") {
      return selectedSvcObj?.availability !== null && selectedSvcObj?.availability !== undefined
        ? `${selectedSvcObj.availability.toFixed(3)} (${(selectedSvcObj.availability * 100).toFixed(1)}%)`
        : "no data";
    }
    if (metric === "p95_latency_ms") return observedPreview.p95 !== null ? `${observedPreview.p95.toFixed(1)} ms` : "no data";
    if (metric === "p99_latency_ms") return observedPreview.p99 !== null ? `${observedPreview.p99.toFixed(1)} ms` : "no data";
    if (metric === "request_rate") return observedPreview.rps !== null ? `${observedPreview.rps.toFixed(1)} req/s` : "no data";
    if (metric === "error_rate")
      return observedPreview.errorRate !== null
        ? `${(observedPreview.errorRate / 100).toFixed(4)} (${observedPreview.errorRate.toFixed(2)}% — enter threshold as 0–1 ratio)`
        : "no data (enter threshold as 0–1 ratio, e.g. 0.05 = 5%)";
    return "no data";
  })();

  async function createRule(e: React.FormEvent) {
    e.preventDefault();
    const numericThreshold = Number(threshold);
    if (!Number.isFinite(numericThreshold) || threshold.trim() === "") {
      showToast("Enter a valid numeric threshold.", "error");
      return;
    }
    const res = await fetch("/api/alert-rules", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": user.csrfToken },
      body: JSON.stringify({
        serviceId,
        name,
        metric,
        operator,
        threshold: numericThreshold,
        severity,
        windowSeconds: 60,
        forDurationSeconds: 0,
        resolveForDurationSeconds: 30,
      }),
    });
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    if (!res.ok) {
      showToast(body.message ?? "Failed to create alert rule", "error");
      return;
    }
    setName("");
    showToast("Alert rule created.", "success");
    await load();
  }

  async function toggleRule(r: AlertRuleRow) {
    const res = await fetch(`/api/alert-rules/${r.id}`, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": user.csrfToken },
      body: JSON.stringify({ enabled: !r.enabled }),
    });
    if (res.ok) {
      showToast(r.enabled ? "Rule disabled." : "Rule enabled.", "success");
      await load();
    } else {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      showToast(body.message ?? `Failed to update rule (HTTP ${res.status}).`, "error");
    }
  }

  async function deleteRule(id: string) {
    const res = await fetch(`/api/alert-rules/${id}`, {
      method: "DELETE",
      credentials: "include",
      headers: { "X-CSRF-Token": user.csrfToken },
    });
    if (res.ok) {
      showToast("Alert rule deleted.", "success");
      await load();
    } else {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      showToast(body.message ?? `Failed to delete rule (HTTP ${res.status}).`, "error");
    }
  }

  async function ackIncident(id: string) {
    const res = await fetch(`/api/incidents/${id}/acknowledge`, {
      method: "POST",
      credentials: "include",
      headers: { "X-CSRF-Token": user.csrfToken },
    });
    if (res.ok) {
      showToast("Incident acknowledged.", "success");
      await load();
    } else {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      showToast(body.message ?? `Failed to acknowledge incident (HTTP ${res.status}).`, "error");
    }
  }

  async function createChannel(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/notifications/channels", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": user.csrfToken },
      body: JSON.stringify({
        name: chName,
        type: chType,
        webhookUrl: chUrl,
        events: ["incident.opened", "incident.resolved"],
      }),
    });
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    if (!res.ok) {
      showToast(body.message ?? `Failed to add channel (HTTP ${res.status}).`, "error");
      return;
    }
    setChName("");
    setChUrl("");
    showToast("Notification channel added.", "success");
    await load();
  }

  async function toggleChannel(ch: NotificationChannel) {
    const res = await fetch(`/api/notifications/channels/${ch.id}`, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": user.csrfToken },
      body: JSON.stringify({ enabled: !ch.enabled }),
    });
    if (res.ok) {
      showToast(ch.enabled ? "Channel paused." : "Channel enabled.", "success");
      await load();
    } else {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      showToast(body.message ?? "Failed to update channel.", "error");
    }
  }

  async function testChannel(ch: NotificationChannel) {
    showToast(`Sending test ping to ${ch.name}...`, "info");
    const res = await fetch(`/api/notifications/channels/${ch.id}/test`, {
      method: "POST",
      credentials: "include",
      headers: { "X-CSRF-Token": user.csrfToken },
    });
    const body = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      statusCode?: number | null;
      errorMessage?: string | null;
    };
    if (res.ok && body.ok) {
      showToast(`Test delivered to ${ch.name} (HTTP ${body.statusCode ?? 200}).`, "success");
    } else {
      showToast(
        `Test failed for ${ch.name}: ${body.errorMessage ?? `HTTP ${res.status}`}`,
        "error"
      );
    }
    await load();
  }

  async function deleteChannel(id: string) {
    const res = await fetch(`/api/notifications/channels/${id}`, {
      method: "DELETE",
      credentials: "include",
      headers: { "X-CSRF-Token": user.csrfToken },
    });
    if (res.ok) {
      showToast("Notification channel removed.", "success");
      await load();
    } else {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      showToast(body.message ?? "Failed to delete channel.", "error");
    }
  }

  return (
    <div className="mx-auto max-w-6xl min-w-0 space-y-8 overflow-x-hidden p-4 sm:p-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">Alerts &amp; Incidents</h1>
        <p className="mt-1 text-sm text-slate-400">
          Rule-based alerting with 15s evaluation ticks, recovery hysteresis, and outage freeze.
        </p>
      </div>

      {/* ALERT RULES */}
      <section className="sp-card p-5">
        <h2 className="text-base font-medium text-[var(--ink)]">Alert rules ({rules.length})</h2>
        {isAdmin && services.length > 0 ? (
          <form onSubmit={(e) => void createRule(e)} className="mt-4 flex flex-wrap gap-2">
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Rule name"
              className="sp-input w-full sm:w-56"
            />
            <select
              value={serviceId}
              onChange={(e) => setServiceId(e.target.value)}
              className="sp-input max-w-xs truncate"
            >
              {services.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <select
              value={metric}
              onChange={(e) => {
                const next = e.target.value;
                setMetric(next);
                if (next === "probe_availability") {
                  setOperator("lt");
                  setThreshold("0.95");
                } else if (next === "error_rate") {
                  setOperator("gt");
                  setThreshold("0.05");
                } else if (next === "p95_latency_ms") {
                  setOperator("gt");
                  setThreshold("250");
                } else if (next === "p99_latency_ms") {
                  setOperator("gt");
                  setThreshold("500");
                } else if (next === "request_rate") {
                  setOperator("gt");
                  setThreshold("10");
                }
              }}
              className="sp-input"
            >
              <option value="probe_availability">probe_availability</option>
              <option value="error_rate">error_rate</option>
              <option value="p95_latency_ms">p95_latency_ms</option>
              <option value="p99_latency_ms">p99_latency_ms</option>
              <option value="request_rate">request_rate</option>
            </select>
            <select
              value={operator}
              onChange={(e) => setOperator(e.target.value)}
              className="sp-input"
            >
              <option value="lt">&lt;</option>
              <option value="gt">&gt;</option>
              <option value="lte">&lt;=</option>
              <option value="gte">&gt;=</option>
            </select>
            <input
              type="number"
              step="any"
              required
              value={threshold}
              onChange={(e) => setThreshold(e.target.value)}
              className="sp-input w-24 font-mono"
            />
            <select
              value={severity}
              onChange={(e) => setSeverity(e.target.value as "warning" | "critical")}
              className="sp-input"
            >
              <option value="critical">critical</option>
              <option value="warning">warning</option>
            </select>
            <button type="submit" className="sp-btn-primary">
              Create rule
            </button>
            <p className="w-full text-[11px] text-[var(--ink-faint)]">
              Current observed <code className="text-[var(--ink-muted)]">{metric}</code> for{" "}
              <span className="text-[var(--ink-muted)]">{selectedSvcObj?.name ?? "selected service"}</span>:{" "}
              <span className="font-mono text-[var(--accent-strong)]">{currentMetricText}</span>
            </p>
          </form>
        ) : null}

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 text-[10px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="py-2 pr-3">Rule</th>
                <th className="py-2 pr-3">Condition</th>
                <th className="py-2 pr-3">State</th>
                <th className="py-2 pr-3">Eval</th>
                {isAdmin ? <th className="py-2 text-right">Actions</th> : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {rules.length === 0 ? (
                <tr>
                  <td colSpan={isAdmin ? 5 : 4} className="py-6 text-center text-slate-500">
                    No alert rules configured.
                  </td>
                </tr>
              ) : (
                rules.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2.5 pr-3">
                      <span className="font-medium text-white">{r.name}</span>
                      <span className="ml-2 text-[10px] uppercase text-slate-500">
                        {r.severity}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-slate-300">
                      {r.metric} {r.operator} {r.threshold} ({r.windowSeconds}s)
                    </td>
                    <td className="py-2.5 pr-3 uppercase text-amber-300">{r.state}</td>
                    <td className="py-2.5 pr-3 text-slate-400">{r.lastEvalStatus ?? "pending"}</td>
                    {isAdmin ? (
                      <td className="space-x-2 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => void toggleRule(r)}
                          className="rounded border border-slate-700 px-2 py-0.5 text-[11px] text-slate-200 hover:bg-slate-800"
                        >
                          {r.enabled ? "Disable" : "Enable"}
                        </button>
                        <button
                          type="button"
                          onClick={() => void deleteRule(r.id)}
                          className="rounded border border-rose-500/40 px-2 py-0.5 text-[11px] text-rose-300 hover:bg-rose-500/10"
                        >
                          Delete
                        </button>
                      </td>
                    ) : null}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* INCIDENTS */}
      <section className="sp-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-medium text-[var(--ink)]">
            Incident history ({incidents.length})
          </h2>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as "" | "open" | "acknowledged" | "resolved")}
            className="sp-input"
          >
            <option value="">All statuses</option>
            <option value="open">Open</option>
            <option value="acknowledged">Acknowledged</option>
            <option value="resolved">Resolved</option>
          </select>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 text-[10px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Summary</th>
                <th className="py-2 pr-3">Started</th>
                <th className="py-2 pr-3">Resolved</th>
                {canAck ? <th className="py-2 text-right">Action</th> : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {incidents.length === 0 ? (
                <tr>
                  <td colSpan={canAck ? 5 : 4} className="py-6 text-center text-slate-500">
                    No incidents recorded.
                  </td>
                </tr>
              ) : (
                incidents.map((inc) => (
                  <tr key={inc.id}>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                          inc.status === "open"
                            ? "border-rose-500/40 bg-rose-500/10 text-rose-300"
                            : inc.status === "acknowledged"
                              ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
                              : "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                        }`}
                      >
                        {inc.status}
                      </span>
                    </td>
                    <td className="break-words py-2.5 pr-3 text-slate-100">{inc.summary}</td>
                    <td className="whitespace-nowrap py-2.5 pr-3 font-mono text-slate-400">
                      {new Date(inc.startedAt).toLocaleString()}
                    </td>
                    <td className="whitespace-nowrap py-2.5 pr-3 font-mono text-slate-400">
                      {inc.resolvedAt ? new Date(inc.resolvedAt).toLocaleString() : "—"}
                    </td>
                    {canAck ? (
                      <td className="py-2.5 text-right">
                        {inc.status === "open" ? (
                          <button
                            type="button"
                            onClick={() => void ackIncident(inc.id)}
                            className="rounded border border-amber-500/40 px-2 py-0.5 text-[11px] text-amber-200 hover:bg-amber-500/10"
                          >
                            Acknowledge
                          </button>
                        ) : (
                          "—"
                        )}
                      </td>
                    ) : null}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* MAINTENANCE WINDOWS / ALERT SILENCES */}
      <section className="sp-card p-5">
        <h2 className="text-base font-medium text-[var(--ink)]">
          Maintenance windows ({silences.length} active)
        </h2>
        <p className="mt-1 text-xs text-[var(--ink-muted)]">
          Temporarily mute webhook notifications for a single service or the entire workspace during
          planned deploys and migrations. Incidents still appear in the console.
        </p>

        {canAck ? (
          <form onSubmit={(e) => void createSilence(e)} className="mt-4 flex flex-wrap gap-2">
            <select
              value={silServiceId}
              onChange={(e) => setSilServiceId(e.target.value)}
              className="sp-input max-w-xs truncate"
            >
              <option value="">All services</option>
              {services.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <select
              value={silDurationMin}
              onChange={(e) => setSilDurationMin(Number(e.target.value))}
              className="sp-input"
            >
              <option value={15}>15 minutes</option>
              <option value={60}>1 hour</option>
              <option value={240}>4 hours</option>
              <option value={1440}>24 hours</option>
            </select>
            <input
              value={silReason}
              onChange={(e) => setSilReason(e.target.value)}
              placeholder="Reason (e.g. Database migration)"
              className="sp-input w-full flex-1 sm:min-w-[220px]"
            />
            <button type="submit" className="sp-btn-secondary">
              Mute alerts
            </button>
          </form>
        ) : null}

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--hairline)] text-[10px] uppercase tracking-wider text-[var(--ink-faint)]">
              <tr>
                <th className="py-2 pr-3">Scope</th>
                <th className="py-2 pr-3">Reason</th>
                <th className="py-2 pr-3">Ends</th>
                {canAck ? <th className="py-2 text-right">Action</th> : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--hairline)]">
              {silences.length === 0 ? (
                <tr>
                  <td colSpan={canAck ? 4 : 3} className="py-5 text-center text-[var(--ink-faint)]">
                    No active maintenance windows.
                  </td>
                </tr>
              ) : (
                silences.map((sil) => (
                  <tr key={sil.id}>
                    <td className="py-2.5 pr-3 font-medium text-[var(--ink)]">
                      {sil.serviceName ?? "All services"}
                    </td>
                    <td className="py-2.5 pr-3 text-[var(--ink-muted)]">{sil.reason}</td>
                    <td className="whitespace-nowrap py-2.5 pr-3 font-mono text-[var(--ink-faint)]">
                      {new Date(sil.endsAt).toLocaleString()}
                    </td>
                    {canAck ? (
                      <td className="py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => void deleteSilence(sil.id)}
                          className="sp-btn-danger"
                        >
                          End early
                        </button>
                      </td>
                    ) : null}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* NOTIFICATION CHANNELS */}
      <section className="sp-card p-5">
        <h2 className="text-base font-medium text-[var(--ink)]">
          Notification channels ({channels.length})
        </h2>
        <p className="mt-1 text-xs text-[var(--ink-muted)]">
          Send automatic Discord, Slack, or generic JSON webhook alerts whenever an incident opens
          or resolves.
        </p>

        {isAdmin ? (
          <form onSubmit={(e) => void createChannel(e)} className="mt-4 flex flex-wrap gap-2">
            <input
              required
              value={chName}
              onChange={(e) => setChName(e.target.value)}
              placeholder="Channel name (e.g. Ops Discord)"
              className="sp-input w-full sm:w-52"
            />
            <select
              value={chType}
              onChange={(e) => setChType(e.target.value as NotificationChannelType)}
              className="sp-input"
            >
              <option value="discord">Discord</option>
              <option value="slack">Slack</option>
              <option value="webhook">JSON Webhook</option>
            </select>
            <input
              type="url"
              required
              value={chUrl}
              onChange={(e) => setChUrl(e.target.value)}
              placeholder="https://discord.com/api/webhooks/..."
              className="sp-input w-full flex-1 font-mono sm:min-w-[260px]"
            />
            <button type="submit" className="sp-btn-primary">
              Add channel
            </button>
          </form>
        ) : null}

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--hairline)] text-[10px] uppercase tracking-wider text-[var(--ink-faint)]">
              <tr>
                <th className="py-2 pr-3">Name</th>
                <th className="py-2 pr-3">Type</th>
                <th className="py-2 pr-3">Destination</th>
                <th className="py-2 pr-3">Status</th>
                {isAdmin ? <th className="py-2 text-right">Actions</th> : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--hairline)]">
              {channels.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-5 text-center text-[var(--ink-faint)]">
                    No notification channels configured yet.
                  </td>
                </tr>
              ) : (
                channels.map((ch) => (
                  <tr key={ch.id}>
                    <td className="py-2.5 pr-3 font-medium text-[var(--ink)]">{ch.name}</td>
                    <td className="py-2.5 pr-3 uppercase text-[var(--accent-strong)]">{ch.type}</td>
                    <td className="py-2.5 pr-3 font-mono text-[var(--ink-muted)]">{ch.webhookPreview}</td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                          ch.enabled
                            ? "border-[rgba(70,168,122,0.4)] bg-[rgba(70,168,122,0.1)] text-[#8fd4b2]"
                            : "border-[var(--hairline-strong)] bg-[var(--surface-raised)] text-[var(--ink-faint)]"
                        }`}
                      >
                        {ch.enabled ? "ON" : "OFF"}
                      </span>
                    </td>
                    {isAdmin ? (
                      <td className="space-x-2 whitespace-nowrap py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => void testChannel(ch)}
                          className="sp-btn-secondary !px-2.5 !py-1 !text-[11px]"
                        >
                          Send test
                        </button>
                        <button
                          type="button"
                          onClick={() => void toggleChannel(ch)}
                          className="sp-btn-secondary !px-2.5 !py-1 !text-[11px]"
                        >
                          {ch.enabled ? "Pause" : "Enable"}
                        </button>
                        <button
                          type="button"
                          onClick={() => void deleteChannel(ch.id)}
                          className="sp-btn-danger"
                        >
                          Delete
                        </button>
                      </td>
                    ) : null}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {deliveries.length > 0 ? (
          <div className="mt-6 border-t border-[var(--hairline)] pt-4">
            <h3 className="text-xs font-medium text-[var(--ink-muted)]">Recent delivery log</h3>
            <div className="mt-2 max-h-48 overflow-auto">
              <table className="w-full text-left font-mono text-[11px]">
                <thead className="text-[10px] uppercase tracking-wider text-[var(--ink-faint)]">
                  <tr>
                    <th className="py-1.5 pr-3">Time</th>
                    <th className="py-1.5 pr-3">Channel</th>
                    <th className="py-1.5 pr-3">Event</th>
                    <th className="py-1.5 pr-3">Result</th>
                    <th className="py-1.5 text-right">Latency</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--hairline)]">
                  {deliveries.map((d) => (
                    <tr key={d.id}>
                      <td className="whitespace-nowrap py-1.5 pr-3 text-[var(--ink-faint)]">
                        {new Date(d.createdAt).toLocaleString()}
                      </td>
                      <td className="py-1.5 pr-3 text-[var(--ink)]">{d.channelName ?? "—"}</td>
                      <td className="py-1.5 pr-3 text-[var(--ink-muted)]">{d.eventType}</td>
                      <td className="py-1.5 pr-3">
                        <span className={d.ok ? "text-[#8fd4b2]" : "text-[#f0a5a5]"}>
                          {d.ok
                            ? `OK (${d.statusCode ?? 200})`
                            : d.errorMessage ?? `Failed (${d.statusCode ?? "ERR"})`}
                        </span>
                      </td>
                      <td className="py-1.5 text-right text-[var(--ink-faint)]">
                        {d.durationMs !== null ? `${d.durationMs}ms` : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
}
