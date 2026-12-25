"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type uPlot from "uplot";
import {
  REGIONS,
  TIME_RANGES,
  type Environment,
  type Incident,
  type LogEntry,
  type PipelineHealth,
  type Region,
  type ServiceSummary,
  type SessionUser,
  type Severity,
  type TimeRange,
} from "@stratapulse/contracts";
import { UPlotChart, type UPlotSeriesConfig } from "./UPlotChart";
import { LatencyHistogram, type HistogramBucket } from "./LatencyHistogram";
import { LogExplorer } from "./LogExplorer";
import { PipelineDrawer } from "./PipelineDrawer";

const LATENCY_SERIES: UPlotSeriesConfig[] = [
  { label: "p50", stroke: "#38bdf8", width: 2 },
  { label: "p95", stroke: "#f59e0b", width: 2 },
  { label: "p99", stroke: "#f43f5e", width: 2, dash: [4, 3] },
];

const THROUGHPUT_SERIES: UPlotSeriesConfig[] = [
  { label: "req/s", stroke: "#34d399", fill: "rgba(52,211,153,0.08)", width: 2 },
  { label: "err %", stroke: "#fb7185", width: 2 },
];

interface Point {
  t: number;
  v: number | null;
}

function alignSeries(primary: Point[], ...others: Point[][]): uPlot.AlignedData {
  const ts = primary.map((p) => p.t);
  const cols: Array<Array<number | null>> = [primary.map((p) => p.v)];
  for (const arr of others) {
    const byT = new Map(arr.map((p) => [p.t, p.v]));
    cols.push(ts.map((t) => byT.get(t) ?? null));
  }
  return [ts, ...cols] as uPlot.AlignedData;
}

export function DashboardClient() {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [email, setEmail] = useState("admin@stratapulse.local");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);

  // URL-synced filters
  const [environment, setEnvironment] = useState<Environment>("prod");
  const [range, setRange] = useState<TimeRange>("15m");
  const [region, setRegion] = useState<Region | "">("");
  const [serviceSlug, setServiceSlug] = useState<string>("");
  const [severityFilter, setSeverityFilter] = useState<Severity | "">("");
  const [logSearch, setLogSearch] = useState("");

  // Live telemetry state
  const [services, setServices] = useState<ServiceSummary[]>([]);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [p50, setP50] = useState<Point[]>([]);
  const [p95, setP95] = useState<Point[]>([]);
  const [p99, setP99] = useState<Point[]>([]);
  const [rps, setRps] = useState<Point[]>([]);
  const [errRate, setErrRate] = useState<Point[]>([]);
  const [buckets, setBuckets] = useState<HistogramBucket[]>([]);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [metricsUnavailable, setMetricsUnavailable] = useState(false);
  const [lokiUnavailable, setLokiUnavailable] = useState(false);
  const [lastMetricTs, setLastMetricTs] = useState<string | null>(null);
  const [streamStatus, setStreamStatus] = useState<"connected" | "reconnecting" | "disconnected">(
    "disconnected"
  );

  // Pause & drill-down state (Incident Strip stays live even while log tail is paused!)
  const [paused, setPaused] = useState(false);
  const [newWhilePaused, setNewWhilePaused] = useState(0);
  const [droppedCount, setDroppedCount] = useState(0);
  const [drilldownBanner, setDrilldownBanner] = useState<string | null>(null);
  const pausedRef = useRef(false);
  pausedRef.current = paused;

  // Pipeline Health drawer & Demo Fault trigger
  const [pipelineOpen, setPipelineOpen] = useState(false);
  const [pipelineHealth, setPipelineHealth] = useState<PipelineHealth | null>(null);
  const [faultNotice, setFaultNotice] = useState<string | null>(null);
  const [incidentAnnouncement, setIncidentAnnouncement] = useState("");

  const lastCursorNsRef = useRef<string | null>(null);
  const seenEventIdsRef = useRef<Set<string>>(new Set());

  // Initialize filters from URL once
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const e = sp.get("env");
    if (e === "prod" || e === "staging") setEnvironment(e);
    const r = sp.get("range");
    if (r && (TIME_RANGES as readonly string[]).includes(r)) setRange(r as TimeRange);
    const reg = sp.get("region");
    if (reg && (REGIONS as readonly string[]).includes(reg)) setRegion(reg as Region);
    const svc = sp.get("service");
    if (svc) setServiceSlug(svc);
  }, []);

  // Sync filters back to URL
  useEffect(() => {
    const sp = new URLSearchParams();
    sp.set("env", environment);
    sp.set("range", range);
    if (region) sp.set("region", region);
    if (serviceSlug) sp.set("service", serviceSlug);
    window.history.replaceState(null, "", `?${sp.toString()}`);
  }, [environment, range, region, serviceSlug]);

  // Space toggles live/pause when not typing in an input
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.tagName === "BUTTON";
      if (e.code === "Space" && !isInput && user) {
        e.preventDefault();
        setPaused((p) => !p);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [user]);

  useEffect(() => {
    fetch("/api/auth/me", { credentials: "include" })
      .then(async (res) => {
        if (res.ok) {
          const data = (await res.json()) as { user: SessionUser };
          setUser(data.user);
        }
      })
      .finally(() => setAuthChecked(true));
  }, []);

  const fetchSnapshots = useCallback(async () => {
    if (!user) return;
    const qs = new URLSearchParams({ env: environment, range });
    if (region) qs.set("region", region);
    if (serviceSlug) qs.set("service", serviceSlug);

    const [svcRes, incRes, latRes, thrRes, logRes] = await Promise.all([
      fetch("/api/services", { credentials: "include" }),
      fetch("/api/incidents?limit=25", { credentials: "include" }),
      fetch(`/api/metrics/latency?${qs.toString()}`, { credentials: "include" }),
      fetch(`/api/metrics/throughput?${qs.toString()}`, { credentials: "include" }),
      pausedRef.current
        ? Promise.resolve(null)
        : fetch(`/api/logs?${qs.toString()}&limit=100`, { credentials: "include" }),
    ]);

    if (svcRes.ok) {
      const d = (await svcRes.json()) as { services: ServiceSummary[] };
      setServices(d.services);
    }
    if (incRes.ok) {
      const d = (await incRes.json()) as { incidents: Incident[] };
      setIncidents(d.incidents);
    }
    if (latRes.ok) {
      setMetricsUnavailable(false);
      const d = (await latRes.json()) as {
        series: { p50: Point[]; p95: Point[]; p99: Point[] };
        histogram: HistogramBucket[];
        fetchedAt: string;
      };
      setP50(d.series.p50);
      setP95(d.series.p95);
      setP99(d.series.p99);
      setBuckets(d.histogram);
      setLastMetricTs(d.fetchedAt);
    } else if (latRes.status === 503) {
      setMetricsUnavailable(true);
    }
    if (thrRes.ok) {
      const d = (await thrRes.json()) as {
        series: { rps: Point[]; errorRate: Point[] };
      };
      setRps(d.series.rps);
      setErrRate(d.series.errorRate.map((p) => ({ t: p.t, v: p.v !== null ? p.v * 100 : null })));
    }
    if (logRes) {
      if (logRes.ok) {
        setLokiUnavailable(false);
        const d = (await logRes.json()) as { logs: LogEntry[] };
        setLogs(d.logs);
        for (const l of d.logs) seenEventIdsRef.current.add(l.event_id);
        if (d.logs[0]) lastCursorNsRef.current = d.logs[0].ts_ns;
      } else if (logRes.status === 503) {
        setLokiUnavailable(true);
      }
    }
  }, [user, environment, range, region, serviceSlug]);

  useEffect(() => {
    void fetchSnapshots();
  }, [fetchSnapshots]);

  // Single multiplexed SSE connection with exponential backoff (1s -> 2s -> 4s -> 15s cap)
  useEffect(() => {
    if (!user) return;
    let es: EventSource | null = null;
    let retryTimer: number | null = null;
    let attempt = 0;
    let cancelled = false;

    const connect = () => {
      if (cancelled) return;
      const qs = new URLSearchParams({ env: environment, range });
      if (region) qs.set("region", region);
      if (serviceSlug) qs.set("service", serviceSlug);
      if (severityFilter) qs.set("severity", severityFilter);
      if (lastCursorNsRef.current) qs.set("since_ns", lastCursorNsRef.current);

      es = new EventSource(`/api/stream?${qs.toString()}`, { withCredentials: true });
      es.onopen = () => {
        attempt = 0;
        setStreamStatus("connected");
      };

      es.addEventListener("metrics", (evt) => {
        const payload = JSON.parse((evt as MessageEvent<string>).data) as {
          ts: string;
          points: Array<{ metric: string; timestamp: number; value: number | null }>;
        };
        setMetricsUnavailable(false);
        setLastMetricTs(payload.ts);
        const byMetric = new Map(payload.points.map((p) => [p.metric, p]));
        const append = (prev: Point[], pt?: { timestamp: number; value: number | null }) => {
          if (!pt) return prev;
          if (prev.length > 0 && prev[prev.length - 1]?.t === pt.timestamp) return prev;
          const next = [...prev, { t: pt.timestamp, v: pt.value }];
          return next.length > 650 ? next.slice(next.length - 650) : next;
        };
        setP50((prev) => append(prev, byMetric.get("p50_ms")));
        setP95((prev) => append(prev, byMetric.get("p95_ms")));
        setP99((prev) => append(prev, byMetric.get("p99_ms")));
        setRps((prev) => append(prev, byMetric.get("rps")));
        const errPt = byMetric.get("error_rate");
        if (errPt) {
          setErrRate((prev) =>
            append(prev, { timestamp: errPt.timestamp, value: errPt.value !== null ? errPt.value * 100 : null })
          );
        }
      });

      es.addEventListener("logs", (evt) => {
        const payload = JSON.parse((evt as MessageEvent<string>).data) as {
          logs: LogEntry[];
          cursor_ns: string;
        };
        setLokiUnavailable(false);
        lastCursorNsRef.current = payload.cursor_ns;
        const fresh = payload.logs.filter((l) => {
          if (seenEventIdsRef.current.has(l.event_id)) return false;
          seenEventIdsRef.current.add(l.event_id);
          if (seenEventIdsRef.current.size > 2000) {
            const first = seenEventIdsRef.current.values().next().value;
            if (first !== undefined) seenEventIdsRef.current.delete(first);
          }
          return true;
        });
        if (fresh.length === 0) return;

        if (pausedRef.current) {
          setNewWhilePaused((n) => n + fresh.length);
          return;
        }
        setLogs((prev) => {
          const merged = [...fresh.reverse(), ...prev];
          return merged.length > 500 ? merged.slice(0, 500) : merged;
        });
      });

      es.addEventListener("incident", (evt) => {
        const payload = JSON.parse((evt as MessageEvent<string>).data) as {
          action: "opened" | "acknowledged" | "resolved";
          incident: Incident;
        };
        setIncidents((prev) => {
          const others = prev.filter((i) => i.id !== payload.incident.id);
          return [payload.incident, ...others].slice(0, 25);
        });
        setIncidentAnnouncement(
          `Incident ${payload.action}: ${payload.incident.summary}`
        );
      });

      es.addEventListener("pipeline", (evt) => {
        setPipelineHealth(JSON.parse((evt as MessageEvent<string>).data) as PipelineHealth);
      });

      es.addEventListener("dropped", (evt) => {
        const payload = JSON.parse((evt as MessageEvent<string>).data) as { count: number };
        setDroppedCount((c) => c + payload.count);
      });

      es.onerror = () => {
        es?.close();
        if (cancelled) return;
        setStreamStatus("reconnecting");
        const delayMs = Math.min(15_000, 1000 * Math.pow(2, attempt));
        attempt += 1;
        retryTimer = window.setTimeout(connect, delayMs);
      };
    };

    connect();
    return () => {
      cancelled = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      es?.close();
    };
  }, [user, environment, range, region, serviceSlug, severityFilter]);

  const handleDrilldown = useCallback(
    async (opts: { title: string; service?: string; region?: Region | null; centerIso: string }) => {
      setPaused(true);
      setNewWhilePaused(0);
      setDrilldownBanner(`Paused on ${opts.title}`);
      const centerMs = new Date(opts.centerIso).getTime();
      const from = new Date(centerMs - 2 * 60 * 1000).toISOString();
      const to = new Date(centerMs + 2 * 60 * 1000).toISOString();
      const qs = new URLSearchParams({ env: environment, from, to, limit: "150" });
      if (opts.service) qs.set("service", opts.service);
      if (opts.region) qs.set("region", opts.region);
      const res = await fetch(`/api/logs?${qs.toString()}`, { credentials: "include" });
      if (res.ok) {
        const d = (await res.json()) as { logs: LogEntry[] };
        setLogs(d.logs);
      }
    },
    [environment]
  );

  const handleResumeLive = useCallback(() => {
    setPaused(false);
    setNewWhilePaused(0);
    setDrilldownBanner(null);
    void fetchSnapshots();
  }, [fetchSnapshots]);

  async function enterDemo() {
    setAuthError(null);
    try {
      const res = await fetch("/api/auth/demo", { method: "POST", credentials: "include" });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string };
        setAuthError(
          body.message ?? `Demo Mode failed (HTTP ${res.status}) — verify API & DB are running.`
        );
        return;
      }
      const data = (await res.json()) as { user: SessionUser };
      setUser(data.user);
    } catch {
      setAuthError("API unreachable — verify `pnpm dev:api` is running on port 4000.");
    }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    const res = await fetch("/api/auth/login", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    if (!res.ok) {
      setAuthError("Invalid credentials");
      return;
    }
    const data = (await res.json()) as { user: SessionUser };
    setUser(data.user);
  }

  async function handleLogout() {
    if (!user) return;
    await fetch("/api/auth/logout", {
      method: "POST",
      credentials: "include",
      headers: { "X-CSRF-Token": user.csrfToken },
    });
    setUser(null);
  }

  async function triggerDemoFault() {
    if (!user) return;
    setFaultNotice("Injecting 60s timeout fault on eu-central...");
    const res = await fetch("/api/demo/fault", {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": user.csrfToken,
      },
      body: JSON.stringify({ region: "eu-central", mode: "timeout", durationSeconds: 60 }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      setFaultNotice(body.message ?? "Fault injection failed");
      return;
    }
    setFaultNotice("Fault active on eu-central (60s auto-expiry). Alert Evaluator detects in ≤25s.");
    window.setTimeout(() => setFaultNotice(null), 8000);
  }

  async function acknowledgeIncident(id: string) {
    if (!user) return;
    const res = await fetch(`/api/incidents/${id}/acknowledge`, {
      method: "POST",
      credentials: "include",
      headers: { "X-CSRF-Token": user.csrfToken },
    });
    if (res.ok) {
      const data = (await res.json()) as { incident: Incident };
      setIncidents((prev) => prev.map((i) => (i.id === id ? data.incident : i)));
    }
  }

  const latencyData = useMemo(() => alignSeries(p50, p95, p99), [p50, p95, p99]);
  const throughputData = useMemo(() => alignSeries(rps, errRate), [rps, errRate]);
  const activeIncidents = useMemo(
    () => incidents.filter((i) => i.status !== "resolved"),
    [incidents]
  );

  if (!authChecked) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-slate-400">
        Loading StrataPulse console...
      </div>
    );
  }

  if (!user) {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-6 px-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-sky-400">
            StrataPulse
          </p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-white">
            Cloud telemetry built for 60 FPS clarity.
          </h1>
          <p className="mt-2 text-sm text-slate-400">
            Explore the live observability console in read-only Demo Mode or sign in with an
            operator/admin account.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void enterDemo()}
          className="w-full rounded-lg bg-sky-500 px-4 py-3 text-sm font-semibold text-slate-950 hover:bg-sky-400"
        >
          Enter Demo Mode (1-Click)
        </button>

        <form
          onSubmit={(e) => void handleLogin(e)}
          className="flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-950/70 p-5"
        >
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Operator / Admin Sign In
          </p>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email"
            className="rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white focus:border-sky-400 focus:outline-none"
          />
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password"
            className="rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white focus:border-sky-400 focus:outline-none"
          />
          <button
            type="submit"
            className="rounded-md border border-slate-700 bg-slate-800 px-3 py-2 text-sm font-medium text-white hover:bg-slate-700"
          >
            Sign in
          </button>
          {authError ? <p className="text-xs text-rose-400">{authError}</p> : null}
        </form>

        <p className="text-[11px] text-slate-500">
          Real OTel Collector (OTTL redaction) → Prometheus/Loki/PostgreSQL → SSE hub. Regional
          traffic &amp; HTTP probe targets are simulated deterministically (`SIM_SEED=42`).
        </p>
      </main>
    );
  }

  return (
    <div className="mx-auto flex min-h-screen max-w-[1600px] flex-col gap-4 px-4 py-4">
      {/* Screen-reader live region ONLY for incident transitions */}
      <div className="sr-only" aria-live="polite">
        {incidentAnnouncement}
      </div>

      {/* TOP BAR */}
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/80 px-4 py-3">
        <div className="flex items-center gap-3">
          <span className="text-sm font-bold tracking-[0.18em] text-sky-400">STRATAPULSE</span>
          <span
            className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${
              streamStatus === "connected"
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                : "border-amber-500/40 bg-amber-500/10 text-amber-300"
            }`}
          >
            {streamStatus === "connected" ? "● SSE Connected" : "◌ Reconnecting"}
          </span>
          {user.isDemo ? (
            <span className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] text-slate-400">
              DEMO VIEWER
            </span>
          ) : (
            <span className="rounded border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[10px] uppercase text-sky-300">
              {user.role}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Environment"
            value={environment}
            onChange={(e) => setEnvironment(e.target.value as Environment)}
            className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
          >
            <option value="prod">env: prod</option>
            <option value="staging">env: staging</option>
          </select>

          <select
            aria-label="Time range"
            value={range}
            onChange={(e) => setRange(e.target.value as TimeRange)}
            className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
          >
            {TIME_RANGES.map((r) => (
              <option key={r} value={r}>
                Last {r}
              </option>
            ))}
          </select>

          <select
            aria-label="Region filter"
            value={region}
            onChange={(e) => setRegion(e.target.value as Region | "")}
            className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
          >
            <option value="">All regions</option>
            {REGIONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>

          <select
            aria-label="Service filter"
            value={serviceSlug}
            onChange={(e) => setServiceSlug(e.target.value)}
            className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
          >
            <option value="">All services</option>
            {services.map((s) => (
              <option key={s.id} value={s.slug}>
                {s.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => void triggerDemoFault()}
            className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-500/20"
          >
            Inject eu-central fault
          </button>

          <button
            type="button"
            onClick={() => setPipelineOpen(true)}
            className="rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
          >
            {pipelineHealth?.status === "degraded" ? "▲ Pipeline Degraded" : "● Pipeline Health"}
          </button>

          <button
            type="button"
            onClick={() => void handleLogout()}
            className="rounded-md border border-slate-700 px-2.5 py-1.5 text-xs text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            Sign out
          </button>
        </div>
      </header>

      {faultNotice ? (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-xs text-amber-200">
          {faultNotice}
        </div>
      ) : null}

      {/* SERVICE HEALTH & ALWAYS-LIVE INCIDENT STRIP */}
      <section className="grid gap-3 md:grid-cols-4">
        {services.length === 0 ? (
          <div className="col-span-4 rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-3 text-xs text-slate-500">
            Loading monitored services...
          </div>
        ) : (
          services.map((svc) => {
            const selected = serviceSlug === svc.slug;
            const badge =
              svc.status === "firing"
                ? "border-rose-500/50 bg-rose-500/10 text-rose-300"
                : svc.status === "degraded"
                  ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
                  : svc.status === "stale" || svc.status === "no_data"
                    ? "border-slate-600 bg-slate-800 text-slate-300"
                    : "border-emerald-500/40 bg-emerald-500/10 text-emerald-300";
            const icon =
              svc.status === "firing"
                ? "✖"
                : svc.status === "degraded"
                  ? "▲"
                  : svc.status === "stale" || svc.status === "no_data"
                    ? "◌"
                    : "●";
            return (
              <button
                key={svc.id}
                type="button"
                onClick={() => setServiceSlug(selected ? "" : svc.slug)}
                className={`flex flex-col gap-2 rounded-xl border p-4 text-left transition-colors ${
                  selected
                    ? "border-sky-400 bg-slate-900"
                    : "border-slate-800 bg-slate-950/70 hover:border-slate-700"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-white">{svc.name}</span>
                  <span className={`rounded border px-2 py-0.5 text-[10px] font-semibold uppercase ${badge}`}>
                    {icon} {svc.status.replace("_", " ")}
                  </span>
                </div>
                <div className="flex items-center justify-between font-mono text-xs text-slate-400">
                  <span>
                    Avail:{" "}
                    {svc.availability !== null ? `${(svc.availability * 100).toFixed(2)}%` : "No data"}
                  </span>
                  <span>
                    {svc.activeIncidents > 0
                      ? `${svc.activeIncidents} active`
                      : "0 incidents"}
                  </span>
                </div>
              </button>
            );
          })
        )}
      </section>

      {activeIncidents.length > 0 ? (
        <section className="flex flex-col gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3">
          {activeIncidents.map((inc) => (
            <div key={inc.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <button
                type="button"
                onClick={() =>
                  void handleDrilldown({
                    title: `incident window (${inc.summary})`,
                    region: inc.region,
                    centerIso: inc.startedAt,
                  })
                }
                className="text-left font-medium text-rose-100 hover:underline"
              >
                ✖ [{inc.status.toUpperCase()}] {inc.summary} — click to inspect window logs
              </button>
              {inc.status === "open" && user.role !== "viewer" ? (
                <button
                  type="button"
                  onClick={() => void acknowledgeIncident(inc.id)}
                  className="rounded border border-rose-400/60 bg-rose-500/20 px-2.5 py-1 font-medium text-rose-100 hover:bg-rose-500/30"
                >
                  Acknowledge
                </button>
              ) : null}
            </div>
          ))}
        </section>
      ) : null}

      {/* MAIN METRICS CANVASES (uPlot Canvas2D) */}
      <section className="grid gap-4 lg:grid-cols-2">
        <div className="flex flex-col gap-3 rounded-xl border border-slate-800/90 bg-slate-950/70 p-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-white">Regional Latency Percentiles</h2>
              <p className="text-[11px] text-slate-400">
                p50 / p95 / p99 via dynamic-step PromQL (uPlot Canvas2D)
              </p>
            </div>
            {metricsUnavailable ? (
              <span className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] text-amber-300">
                ▲ Metrics unavailable
              </span>
            ) : lastMetricTs ? (
              <span className="font-mono text-[10px] text-slate-500">
                Updated {new Date(lastMetricTs).toLocaleTimeString()}
              </span>
            ) : null}
          </div>
          <UPlotChart data={latencyData} series={LATENCY_SERIES} yUnit="ms" height={190} />
          <LatencyHistogram
            buckets={buckets}
            onSelectBucket={(b) =>
              void handleDrilldown({
                title: `latency bucket ${b.label}`,
                region: region || null,
                centerIso: new Date().toISOString(),
              })
            }
          />
        </div>

        <div className="flex flex-col gap-3 rounded-xl border border-slate-800/90 bg-slate-950/70 p-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-white">Throughput &amp; Error Rate</h2>
              <p className="text-[11px] text-slate-400">
                Requests/sec and 5xx error ratio synchronized to {range} window
              </p>
            </div>
            <span className="font-mono text-[10px] text-slate-500">
              {rps.length} pts buffered
            </span>
          </div>
          <UPlotChart data={throughputData} series={THROUGHPUT_SERIES} height={268} />
        </div>
      </section>

      {/* LIVE LOG TAIL */}
      <LogExplorer
        logs={logs}
        paused={paused}
        newWhilePaused={newWhilePaused}
        droppedCount={droppedCount}
        lokiUnavailable={lokiUnavailable}
        search={logSearch}
        severityFilter={severityFilter}
        drilldownBanner={drilldownBanner}
        onSearchChange={setLogSearch}
        onSeverityChange={setSeverityFilter}
        onResumeLive={handleResumeLive}
        onTogglePause={() => setPaused((p) => !p)}
      />

      <PipelineDrawer
        open={pipelineOpen}
        health={pipelineHealth}
        onClose={() => setPipelineOpen(false)}
      />
    </div>
  );
}
