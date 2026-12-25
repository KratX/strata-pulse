"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Incident, ServiceSummary } from "@stratapulse/contracts";
import { useWorkspaceSession } from "@/components/AppShell";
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

export default function AlertsPage() {
  const { user } = useWorkspaceSession();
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
  const [statusFilter, setStatusFilter] = useState<"" | "open" | "acknowledged" | "resolved">("");
  const [notice, setNotice] = useState<string | null>(null);

  // Create rule state
  const [name, setName] = useState("");
  const [serviceId, setServiceId] = useState(initialServices[0]?.id ?? "");
  const [metric, setMetric] = useState("probe_availability");
  const [operator, setOperator] = useState("lt");
  const [threshold, setThreshold] = useState(0.8);
  const [severity, setSeverity] = useState<"warning" | "critical">("critical");

  const rulesRef = useRef<AlertRuleRow[]>(rules);
  const incidentsRef = useRef<Incident[]>(incidents);
  const servicesRef = useRef<ServiceSummary[]>(services);
  rulesRef.current = rules;
  incidentsRef.current = incidents;
  servicesRef.current = services;

  const load = useCallback(async () => {
    const incQs = statusFilter ? `?status=${statusFilter}&limit=50` : "?limit=50";
    const [rRes, iRes, sRes] = await Promise.all([
      fetch("/api/alert-rules", { credentials: "include" }),
      fetch(`/api/incidents${incQs}`, { credentials: "include" }),
      fetch("/api/services", { credentials: "include" }),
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
    workspaceCache.alertsPage = {
      rules: nextRules,
      incidents: nextIncidents,
      services: nextServices,
    };
  }, [statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  async function createRule(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    const res = await fetch("/api/alert-rules", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": user.csrfToken },
      body: JSON.stringify({
        serviceId,
        name,
        metric,
        operator,
        threshold: Number(threshold),
        severity,
        windowSeconds: metric === "probe_availability" ? 30 : 60,
        forDurationSeconds: 0,
        resolveForDurationSeconds: 30,
      }),
    });
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    if (!res.ok) {
      setNotice(body.message ?? "Failed to create alert rule");
      return;
    }
    setName("");
    setNotice("Alert rule created.");
    await load();
  }

  async function toggleRule(r: AlertRuleRow) {
    setNotice(null);
    const res = await fetch(`/api/alert-rules/${r.id}`, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": user.csrfToken },
      body: JSON.stringify({ enabled: !r.enabled }),
    });
    if (res.ok) {
      await load();
    } else {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      setNotice(body.message ?? `Failed to update rule (HTTP ${res.status}).`);
    }
  }

  async function deleteRule(id: string) {
    setNotice(null);
    const res = await fetch(`/api/alert-rules/${id}`, {
      method: "DELETE",
      credentials: "include",
      headers: { "X-CSRF-Token": user.csrfToken },
    });
    if (res.ok) {
      await load();
    } else {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      setNotice(body.message ?? `Failed to delete rule (HTTP ${res.status}).`);
    }
  }

  async function ackIncident(id: string) {
    setNotice(null);
    const res = await fetch(`/api/incidents/${id}/acknowledge`, {
      method: "POST",
      credentials: "include",
      headers: { "X-CSRF-Token": user.csrfToken },
    });
    if (res.ok) {
      await load();
    } else {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      setNotice(body.message ?? `Failed to acknowledge incident (HTTP ${res.status}).`);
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

      {notice ? (
        <div className="sp-fade-up rounded-lg border border-sky-500/40 bg-sky-500/10 px-4 py-2 text-xs text-sky-200">
          {notice}
        </div>
      ) : null}

      {/* ALERT RULES */}
      <section className="rounded-xl border border-slate-800 bg-slate-950/70 p-5">
        <h2 className="text-base font-semibold text-white">Alert Rules ({rules.length})</h2>
        {isAdmin && services.length > 0 ? (
          <form onSubmit={(e) => void createRule(e)} className="mt-4 flex flex-wrap gap-2">
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Rule name"
              className="w-full rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white sm:w-56"
            />
            <select
              value={serviceId}
              onChange={(e) => setServiceId(e.target.value)}
              className="max-w-xs truncate rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-white"
            >
              {services.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <select
              value={metric}
              onChange={(e) => setMetric(e.target.value)}
              className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-white"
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
              className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-white"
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
              onChange={(e) => setThreshold(Number(e.target.value))}
              className="w-20 rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 font-mono text-xs text-white"
            />
            <select
              value={severity}
              onChange={(e) => setSeverity(e.target.value as "warning" | "critical")}
              className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-white"
            >
              <option value="critical">critical</option>
              <option value="warning">warning</option>
            </select>
            <button
              type="submit"
              className="rounded-md bg-sky-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400"
            >
              Create Rule
            </button>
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
                  <td colSpan={5} className="py-6 text-center text-slate-500">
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
      <section className="rounded-xl border border-slate-800 bg-slate-950/70 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-white">
            Incident History ({incidents.length})
          </h2>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as "" | "open" | "acknowledged" | "resolved")}
            className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-white"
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
                  <td colSpan={5} className="py-6 text-center text-slate-500">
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
    </div>
  );
}
