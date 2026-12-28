"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { REGIONS, type ProbeHistoryPoint, type Region, type ServiceSummary } from "@stratapulse/contracts";
import { useWorkspaceSession } from "@/components/AppShell";
import { useToast } from "@/components/ToastProvider";
import { UptimeBars } from "@/components/UptimeBars";
import { workspaceCache } from "@/lib/workspace-cache";

interface ProbeRow {
  id: string;
  serviceId: string;
  region: Region;
  endpoint: string;
  intervalSeconds: number;
  timeoutMs: number;
  expectedStatus: number;
  enabled: boolean;
  lastCheck?: {
    ok: boolean;
    statusCode: number;
    durationMs: number;
    errorMessage: string | null;
    checkedAt: string;
  } | null;
  history?: ProbeHistoryPoint[];
}

export default function ServicesPage() {
  const { user } = useWorkspaceSession();
  const { showToast } = useToast();
  const isAdmin = user.role === "admin";

  const initialServices =
    workspaceCache.servicesPage?.services ?? workspaceCache.console?.services ?? [];
  const [services, setServices] = useState<ServiceSummary[]>(initialServices);
  const [probes, setProbes] = useState<ProbeRow[]>(
    (workspaceCache.servicesPage?.probes as ProbeRow[]) ?? []
  );

  // Create service form
  const [svcName, setSvcName] = useState("");
  const [svcSlug, setSvcSlug] = useState("");
  const [svcEnv, setSvcEnv] = useState<"prod" | "staging">("prod");

  // Create probe form
  const [probeServiceId, setProbeServiceId] = useState(initialServices[0]?.id ?? "");
  const [probeRegion, setProbeRegion] = useState<Region>("us-east");
  const [probeEndpoint, setProbeEndpoint] = useState("");
  const [probeTimeout, setProbeTimeout] = useState("3000");

  const servicesRef = useRef<ServiceSummary[]>(services);
  const probesRef = useRef<ProbeRow[]>(probes);
  servicesRef.current = services;
  probesRef.current = probes;

  const load = useCallback(async () => {
    const [sRes, pRes] = await Promise.all([
      fetch("/api/services", { credentials: "include" }),
      fetch("/api/probes", { credentials: "include" }),
    ]);
    let nextServices = servicesRef.current;
    let nextProbes = probesRef.current;
    if (sRes.ok) {
      const data = (await sRes.json()) as { services: ServiceSummary[] };
      nextServices = data.services;
      setServices(data.services);
      setProbeServiceId((prev) => prev || data.services[0]?.id || "");
    }
    if (pRes.ok) {
      const data = (await pRes.json()) as { probes: ProbeRow[] };
      nextProbes = data.probes;
      setProbes(data.probes);
    }
    workspaceCache.servicesPage = { services: nextServices, probes: nextProbes };
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function createService(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/services", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": user.csrfToken },
      body: JSON.stringify({ name: svcName, slug: svcSlug, environment: svcEnv }),
    });
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    if (!res.ok) {
      showToast(body.message ?? "Failed to create service", "error");
      return;
    }
    setSvcName("");
    setSvcSlug("");
    showToast("Service created.", "success");
    await load();
  }

  async function deleteService(id: string) {
    const res = await fetch(`/api/services/${id}`, {
      method: "DELETE",
      credentials: "include",
      headers: { "X-CSRF-Token": user.csrfToken },
    });
    if (res.ok) {
      showToast("Service deleted.", "success");
      await load();
    } else {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      showToast(body.message ?? `Failed to delete service (HTTP ${res.status}).`, "error");
    }
  }

  async function createProbe(e: React.FormEvent) {
    e.preventDefault();
    const timeoutMs = Number(probeTimeout);
    if (!Number.isFinite(timeoutMs) || timeoutMs < 200 || timeoutMs > 5000) {
      showToast("Timeout must be between 200 and 5000 ms.", "error");
      return;
    }
    const res = await fetch("/api/probes", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": user.csrfToken },
      body: JSON.stringify({
        serviceId: probeServiceId,
        region: probeRegion,
        endpoint: probeEndpoint,
        timeoutMs: Math.round(timeoutMs),
      }),
    });
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    if (!res.ok) {
      showToast(body.message ?? "Failed to create probe", "error");
      return;
    }
    setProbeEndpoint("");
    showToast("Probe added.", "success");
    await load();
  }

  async function toggleProbe(p: ProbeRow) {
    const res = await fetch(`/api/probes/${p.id}`, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": user.csrfToken },
      body: JSON.stringify({ enabled: !p.enabled }),
    });
    if (res.ok) {
      showToast(p.enabled ? "Probe paused." : "Probe enabled.", "success");
      await load();
    } else {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      showToast(body.message ?? `Failed to update probe (HTTP ${res.status}).`, "error");
    }
  }

  async function runProbeNow(p: ProbeRow) {
    showToast(`Checking ${p.endpoint}...`, "info");
    const res = await fetch(`/api/probes/${p.id}/run`, {
      method: "POST",
      credentials: "include",
      headers: { "X-CSRF-Token": user.csrfToken },
    });
    const body = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      statusCode?: number;
      durationMs?: number;
      errorMessage?: string | null;
      message?: string;
    };
    if (!res.ok) {
      showToast(body.message ?? `Check failed (HTTP ${res.status}).`, "error");
      return;
    }
    if (body.ok) {
      showToast(`UP · HTTP ${body.statusCode} · ${body.durationMs}ms`, "success");
    } else {
      showToast(
        `DOWN · ${body.errorMessage ?? `HTTP ${body.statusCode || "ERR"}`} (${body.durationMs}ms)`,
        "error"
      );
    }
    await load();
  }

  async function deleteProbe(id: string) {
    const res = await fetch(`/api/probes/${id}`, {
      method: "DELETE",
      credentials: "include",
      headers: { "X-CSRF-Token": user.csrfToken },
    });
    if (res.ok) {
      showToast("Probe deleted.", "success");
      await load();
    } else {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      showToast(body.message ?? `Failed to delete probe (HTTP ${res.status}).`, "error");
    }
  }

  const serviceNameById = new Map(services.map((s) => [s.id, s.name]));

  return (
    <div className="mx-auto max-w-6xl min-w-0 space-y-8 overflow-x-hidden p-4 sm:p-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">Services &amp; Regional Probes</h1>
        <p className="mt-1 text-sm text-slate-400">
          Manage monitored services and synthetic HTTP checks across regions.
        </p>
      </div>

      {!isAdmin ? (
        <div className="sp-card px-4 py-3 text-xs text-[var(--ink-muted)]">
          You have <strong className="uppercase text-[var(--ink)]">{user.role}</strong> access
          (read-only). Create a workspace via Sign up to manage your own services &amp; probes.
        </div>
      ) : null}

      {/* SERVICES */}
      <section className="sp-card p-5">
        <h2 className="text-base font-medium text-[var(--ink)]">Monitored services ({services.length})</h2>
        {isAdmin ? (
          <form onSubmit={(e) => void createService(e)} className="mt-4 flex flex-wrap gap-2">
            <input
              required
              value={svcName}
              onChange={(e) => setSvcName(e.target.value)}
              placeholder="Service name (e.g. Checkout API)"
              className="sp-input"
            />
            <input
              required
              value={svcSlug}
              onChange={(e) => setSvcSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-"))}
              placeholder="slug (e.g. checkout-api)"
              className="sp-input font-mono"
            />
            <select
              value={svcEnv}
              onChange={(e) => setSvcEnv(e.target.value as "prod" | "staging")}
              className="sp-input"
            >
              <option value="prod">prod</option>
              <option value="staging">staging</option>
            </select>
            <button type="submit" className="sp-btn-primary">
              Add service
            </button>
          </form>
        ) : null}

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 text-[10px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="py-2 pr-3">Name</th>
                <th className="py-2 pr-3">Slug</th>
                <th className="py-2 pr-3">Env</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Availability</th>
                {isAdmin ? <th className="py-2 text-right">Actions</th> : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {services.length === 0 ? (
                <tr>
                  <td colSpan={isAdmin ? 6 : 5} className="py-6 text-center text-slate-500">
                    No services yet. Add one above or send a sample event from Settings.
                  </td>
                </tr>
              ) : (
                services.map((s) => (
                  <tr key={s.id}>
                    <td className="py-2.5 pr-3 font-medium text-white">{s.name}</td>
                    <td className="py-2.5 pr-3 font-mono text-sky-300">{s.slug}</td>
                    <td className="py-2.5 pr-3 text-slate-400">{s.environment}</td>
                    <td className="py-2.5 pr-3 uppercase text-slate-200">{s.status}</td>
                    <td className="py-2.5 pr-3 font-mono text-slate-300">
                      {s.availability !== null ? `${(s.availability * 100).toFixed(2)}%` : "No data"}
                    </td>
                    {isAdmin ? (
                      <td className="py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => void deleteService(s.id)}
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

      {/* PROBES */}
      <section className="sp-card p-5">
        <h2 className="text-base font-medium text-[var(--ink)]">Regional HTTP probes ({probes.length})</h2>
        {isAdmin && services.length > 0 ? (
          <form onSubmit={(e) => void createProbe(e)} className="mt-4 flex flex-wrap items-end gap-2">
            <select
              value={probeServiceId}
              onChange={(e) => setProbeServiceId(e.target.value)}
              className="sp-input max-w-xs truncate"
            >
              {services.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <select
              value={probeRegion}
              onChange={(e) => setProbeRegion(e.target.value as Region)}
              className="sp-input"
            >
              {REGIONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            <label className="flex flex-col gap-1 text-[10px] uppercase tracking-wider text-[var(--ink-faint)]">
              Endpoint URL
              <input
                type="url"
                required
                value={probeEndpoint}
                placeholder="https://yoursite.com"
                onChange={(e) => setProbeEndpoint(e.target.value)}
                className="sp-input w-full max-w-xs font-mono normal-case"
              />
            </label>
            <label className="flex flex-col gap-1 text-[10px] uppercase tracking-wider text-[var(--ink-faint)]">
              Timeout (ms)
              <input
                type="number"
                min={500}
                max={5000}
                step={250}
                value={probeTimeout}
                onChange={(e) => setProbeTimeout(e.target.value)}
                className="sp-input w-28 font-mono"
              />
            </label>
            <button type="submit" className="sp-btn-primary">
              Add probe
            </button>
          </form>
        ) : null}

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 text-[10px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="py-2 pr-3">Service</th>
                <th className="py-2 pr-3">Region</th>
                <th className="py-2 pr-3">Endpoint</th>
                <th className="py-2 pr-3">Recent checks</th>
                <th className="py-2 pr-3">Timeout</th>
                <th className="py-2 pr-3">Enabled</th>
                {isAdmin ? <th className="py-2 text-right">Actions</th> : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {probes.length === 0 ? (
                <tr>
                  <td colSpan={isAdmin ? 7 : 6} className="py-6 text-center text-slate-500">
                    No probes configured.
                  </td>
                </tr>
              ) : (
                probes.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2.5 pr-3 text-white">
                      {serviceNameById.get(p.serviceId) ?? p.serviceId.slice(0, 8)}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-slate-300">{p.region}</td>
                    <td className="max-w-[260px] break-all py-2.5 pr-3 font-mono text-sky-300" title={p.endpoint}>
                      {p.endpoint}
                    </td>
                    <td className="min-w-[120px] py-2.5 pr-3">
                      <UptimeBars history={p.history} slots={16} heightClass="h-3" />
                      {p.lastCheck ? (
                        <p className="mt-1 font-mono text-[10px] text-[var(--ink-faint)]">
                          {p.lastCheck.ok ? "UP" : `HTTP ${p.lastCheck.statusCode || "ERR"}`} ·{" "}
                          {p.lastCheck.durationMs}ms
                        </p>
                      ) : null}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-slate-400">{p.timeoutMs}ms</td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                          p.enabled
                            ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                            : "border-slate-700 bg-slate-800 text-slate-400"
                        }`}
                      >
                        {p.enabled ? "ON" : "OFF"}
                      </span>
                    </td>
                    {isAdmin ? (
                      <td className="space-x-2 whitespace-nowrap py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => void runProbeNow(p)}
                          className="sp-btn-secondary !px-2 !py-0.5 !text-[11px]"
                        >
                          Run now
                        </button>
                        <button
                          type="button"
                          onClick={() => void toggleProbe(p)}
                          className="rounded border border-slate-700 px-2 py-0.5 text-[11px] text-slate-200 hover:bg-slate-800"
                        >
                          {p.enabled ? "Pause" : "Enable"}
                        </button>
                        <button
                          type="button"
                          onClick={() => void deleteProbe(p.id)}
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
    </div>
  );
}
