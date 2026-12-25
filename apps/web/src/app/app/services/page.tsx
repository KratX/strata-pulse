"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { REGIONS, type Region, type ServiceSummary } from "@stratapulse/contracts";
import { useWorkspaceSession } from "@/components/AppShell";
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
}

export default function ServicesPage() {
  const { user } = useWorkspaceSession();
  const isAdmin = user.role === "admin";

  const initialServices =
    workspaceCache.servicesPage?.services ?? workspaceCache.console?.services ?? [];
  const [services, setServices] = useState<ServiceSummary[]>(initialServices);
  const [probes, setProbes] = useState<ProbeRow[]>(
    (workspaceCache.servicesPage?.probes as ProbeRow[]) ?? []
  );
  const [notice, setNotice] = useState<string | null>(null);

  // Create service form
  const [svcName, setSvcName] = useState("");
  const [svcSlug, setSvcSlug] = useState("");
  const [svcEnv, setSvcEnv] = useState<"prod" | "staging">("prod");

  // Create probe form
  const [probeServiceId, setProbeServiceId] = useState(initialServices[0]?.id ?? "");
  const [probeRegion, setProbeRegion] = useState<Region>("us-east");
  const [probeEndpoint, setProbeEndpoint] = useState("");
  const [probeTimeout, setProbeTimeout] = useState(3000);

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
    setNotice(null);
    const res = await fetch("/api/services", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": user.csrfToken },
      body: JSON.stringify({ name: svcName, slug: svcSlug, environment: svcEnv }),
    });
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    if (!res.ok) {
      setNotice(body.message ?? "Failed to create service");
      return;
    }
    setSvcName("");
    setSvcSlug("");
    setNotice("Service created.");
    await load();
  }

  async function deleteService(id: string) {
    setNotice(null);
    const res = await fetch(`/api/services/${id}`, {
      method: "DELETE",
      credentials: "include",
      headers: { "X-CSRF-Token": user.csrfToken },
    });
    if (res.ok) {
      setNotice("Service deleted.");
      await load();
    } else {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      setNotice(body.message ?? `Failed to delete service (HTTP ${res.status}).`);
    }
  }

  async function createProbe(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    const res = await fetch("/api/probes", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": user.csrfToken },
      body: JSON.stringify({
        serviceId: probeServiceId,
        region: probeRegion,
        endpoint: probeEndpoint,
        timeoutMs: Number(probeTimeout),
      }),
    });
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    if (!res.ok) {
      setNotice(body.message ?? "Failed to create probe");
      return;
    }
    setNotice("Probe added.");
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
      await load();
    } else {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      setNotice(body.message ?? `Failed to update probe (HTTP ${res.status}).`);
    }
  }

  async function deleteProbe(id: string) {
    setNotice(null);
    const res = await fetch(`/api/probes/${id}`, {
      method: "DELETE",
      credentials: "include",
      headers: { "X-CSRF-Token": user.csrfToken },
    });
    if (res.ok) {
      await load();
    } else {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      setNotice(body.message ?? `Failed to delete probe (HTTP ${res.status}).`);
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

      {notice ? (
        <div className="sp-fade-up rounded-lg border border-sky-500/40 bg-sky-500/10 px-4 py-2 text-xs text-sky-200">
          {notice}
        </div>
      ) : null}

      {!isAdmin ? (
        <div className="rounded-lg border border-slate-800 bg-slate-950/60 px-4 py-3 text-xs text-slate-400">
          You have <strong className="uppercase text-slate-200">{user.role}</strong> access
          (read-only). Create a free workspace via Sign up to manage your own services &amp; probes.
        </div>
      ) : null}

      {/* SERVICES */}
      <section className="rounded-xl border border-slate-800 bg-slate-950/70 p-5">
        <h2 className="text-base font-semibold text-white">Monitored Services ({services.length})</h2>
        {isAdmin ? (
          <form onSubmit={(e) => void createService(e)} className="mt-4 flex flex-wrap gap-2">
            <input
              required
              value={svcName}
              onChange={(e) => setSvcName(e.target.value)}
              placeholder="Service name (e.g. Checkout API)"
              className="rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white"
            />
            <input
              required
              value={svcSlug}
              onChange={(e) => setSvcSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-"))}
              placeholder="slug (e.g. checkout-api)"
              className="rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-white"
            />
            <select
              value={svcEnv}
              onChange={(e) => setSvcEnv(e.target.value as "prod" | "staging")}
              className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
            >
              <option value="prod">prod</option>
              <option value="staging">staging</option>
            </select>
            <button
              type="submit"
              className="rounded-md bg-sky-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400"
            >
              Add Service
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
                  <td colSpan={6} className="py-6 text-center text-slate-500">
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
      <section className="rounded-xl border border-slate-800 bg-slate-950/70 p-5">
        <h2 className="text-base font-semibold text-white">Regional HTTP Probes ({probes.length})</h2>
        {isAdmin && services.length > 0 ? (
          <form onSubmit={(e) => void createProbe(e)} className="mt-4 flex flex-wrap items-end gap-2">
            <select
              value={probeServiceId}
              onChange={(e) => setProbeServiceId(e.target.value)}
              className="max-w-xs truncate rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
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
              className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
            >
              {REGIONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            <label className="flex flex-col gap-1 text-[10px] uppercase tracking-wider text-slate-500">
              Endpoint URL
              <input
                type="url"
                required
                value={probeEndpoint}
                placeholder="https://yoursite.com"
                onChange={(e) => setProbeEndpoint(e.target.value)}
                className="w-full max-w-xs rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs normal-case text-white placeholder:text-slate-500"
              />
            </label>
            <label className="flex flex-col gap-1 text-[10px] uppercase tracking-wider text-slate-500">
              Timeout (ms)
              <input
                type="number"
                min={500}
                max={5000}
                step={250}
                value={probeTimeout}
                onChange={(e) => setProbeTimeout(Number(e.target.value))}
                className="w-28 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-white"
              />
            </label>
            <button
              type="submit"
              className="rounded-md bg-sky-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400"
            >
              Add Probe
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
                <th className="py-2 pr-3">Timeout</th>
                <th className="py-2 pr-3">Enabled</th>
                {isAdmin ? <th className="py-2 text-right">Actions</th> : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {probes.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-slate-500">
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
                      <td className="space-x-2 py-2.5 text-right">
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
