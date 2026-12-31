"use client";

import Link from "next/link";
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
  type Severity,
  type TimeRange,
} from "@stratapulse/contracts";
import { useWorkspaceSession } from "./AppShell";
import { workspaceCache } from "@/lib/workspace-cache";
import { consumePendingConsoleCommand, type ConsoleCommandDetail } from "./CommandPalette";
import { useToast } from "./ToastProvider";
import { UptimeBars } from "./UptimeBars";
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
  { label: "req/s", stroke: "#34d399", fill: "rgba(52,211,153,0.08)", width: 2, scale: "y" },
  { label: "err %", stroke: "#fb7185", width: 2, scale: "y1", unit: "%" },
];

interface Point {
  t: number;
  v: number | null;
}

function alignSeries(...seriesList: Point[][]): uPlot.AlignedData {
  const tsSet = new Set<number>();
  const maps = seriesList.map((arr) => {
    const m = new Map<number, number | null>();
    for (const p of arr) {
      tsSet.add(p.t);
      m.set(p.t, p.v);
    }
    return m;
  });
  const ts = Array.from(tsSet).sort((a, b) => a - b);
  const cols = maps.map((m) => ts.map((t) => m.get(t) ?? null));
  return [ts, ...cols] as uPlot.AlignedData;
}

export function DashboardClient() {
  const { user, refreshUser } = useWorkspaceSession();
  const { showToast } = useToast();
  const cached = workspaceCache.console;

  // URL-synced filters
  const [environment, setEnvironment] = useState<Environment>("prod");
  const [range, setRange] = useState<TimeRange>("15m");
  const [region, setRegion] = useState<Region | "">("");
  const [serviceSlug, setServiceSlug] = useState<string>("");
  const [severityFilter, setSeverityFilter] = useState<Severity | "">("");
  const [logSearch, setLogSearch] = useState("");

  // Live telemetry state (hydrated from workspaceCache so tab switches never flash empty)
  const [services, setServices] = useState<ServiceSummary[]>(cached?.services ?? []);
  const [servicesLoaded, setServicesLoaded] = useState<boolean>(cached?.servicesLoaded ?? false);
  const [servicesError, setServicesError] = useState<string | null>(null);
  const [incidents, setIncidents] = useState<Incident[]>(cached?.incidents ?? []);
  const [p50, setP50] = useState<Point[]>(cached?.p50 ?? []);
  const [p95, setP95] = useState<Point[]>(cached?.p95 ?? []);
  const [p99, setP99] = useState<Point[]>(cached?.p99 ?? []);
  const [rps, setRps] = useState<Point[]>(cached?.rps ?? []);
  const [errRate, setErrRate] = useState<Point[]>(cached?.errRate ?? []);
  const [buckets, setBuckets] = useState<HistogramBucket[]>(cached?.buckets ?? []);
  const [logs, setLogs] = useState<LogEntry[]>(cached?.logs ?? []);
  const [nextLogCursor, setNextLogCursor] = useState<string | null>(null);
  const [loadingMoreLogs, setLoadingMoreLogs] = useState(false);
  const [metricsUnavailable, setMetricsUnavailable] = useState(false);
  const [metricsLoading, setMetricsLoading] = useState(false);
  const [zoomResetVersion, setZoomResetVersion] = useState(0);
  const [lokiUnavailable, setLokiUnavailable] = useState(false);
  const [lastMetricTs, setLastMetricTs] = useState<string | null>(cached?.lastMetricTs ?? null);
  const [metricsSource, setMetricsSource] = useState<"live" | "demo-synthetic" | null>(
    cached?.metricsSource ?? null
  );
  const [streamStatus, setStreamStatus] = useState<"connecting" | "connected" | "reconnecting">(
    "connecting"
  );
  const [pollMode, setPollMode] = useState(false);

  // Pause & drill-down state (Incident Strip stays live even while log tail is paused!)
  const [paused, setPaused] = useState(false);
  const [newWhilePaused, setNewWhilePaused] = useState(0);
  const [droppedCount, setDroppedCount] = useState(0);
  const [drilldownBanner, setDrilldownBanner] = useState<string | null>(null);
  const pausedRef = useRef(false);
  pausedRef.current = paused;

  // Pipeline Health drawer & Demo Fault trigger
  const [pipelineOpen, setPipelineOpen] = useState(false);
  const [pipelineHealth, setPipelineHealth] = useState<PipelineHealth | null>(
    cached?.pipelineHealth ?? null
  );
  const [incidentAnnouncement, setIncidentAnnouncement] = useState("");

  const lastCursorNsRef = useRef<string | null>(null);
  const seenEventIdsRef = useRef<Set<string>>(new Set());
  const urlInitializedRef = useRef(false);
  const fetchSeqRef = useRef(0);
  const fetchAbortRef = useRef<AbortController | null>(null);
  const lastMetaFetchRef = useRef(0);
  const drilldownWindowRef = useRef<{ from: string; to: string; service?: string; region?: Region | null } | null>(null);
  // Tracks which filter scope has completed a snapshot load so an early SSE point
  // from a newly selected service is NEVER appended onto the previous service's curve.
  const scopeKey = `${environment}|${range}|${region}|${serviceSlug}`;
  const activeScopeKeyRef = useRef(scopeKey);
  const loadedScopeKeyRef = useRef<string | null>(null);
  activeScopeKeyRef.current = scopeKey;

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
    urlInitializedRef.current = true;
  }, []);

  // Sync filters back to URL only after reading initial query string
  useEffect(() => {
    if (!urlInitializedRef.current) return;
    const sp = new URLSearchParams();
    sp.set("env", environment);
    sp.set("range", range);
    if (region) sp.set("region", region);
    if (serviceSlug) sp.set("service", serviceSlug);
    window.history.replaceState(null, "", `?${sp.toString()}`);
  }, [environment, range, region, serviceSlug]);

  // Reset log cursor & zoom guard whenever active query scope changes
  useEffect(() => {
    lastCursorNsRef.current = null;
    setNextLogCursor(null);
    seenEventIdsRef.current.clear();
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

  // Listen to Command Palette (Cmd+K / Ctrl+K) actions, including queued cross-route actions
  useEffect(() => {
    const applyCommand = (detail: ConsoleCommandDetail) => {
      if (detail.type === "set_range") {
        setRange(detail.value);
        showToast(`Time range set to Last ${detail.value}`, "info");
      } else if (detail.type === "toggle_pause") {
        setPaused((p) => {
          showToast(!p ? "Log tail paused" : "Log tail resumed", "info");
          return !p;
        });
      } else if (detail.type === "open_pipeline") {
        setPipelineOpen(true);
      } else if (detail.type === "filter_service") {
        setServiceSlug(detail.slug);
        showToast(`Filtered to ${detail.slug}`, "info");
      }
    };
    const pending = consumePendingConsoleCommand();
    if (pending) applyCommand(pending);
    const onCommand = (evt: Event) => {
      const detail = (evt as CustomEvent<ConsoleCommandDetail>).detail;
      if (detail) applyCommand(detail);
    };
    window.addEventListener("stratapulse:command", onCommand);
    return () => window.removeEventListener("stratapulse:command", onCommand);
  }, [showToast]);

  // Keep workspaceCache synced so switching tabs preserves state smoothly without pop-in
  useEffect(() => {
    workspaceCache.console = {
      services,
      servicesLoaded,
      incidents,
      p50,
      p95,
      p99,
      rps,
      errRate,
      buckets,
      logs,
      pipelineHealth,
      lastMetricTs,
      metricsSource,
    };
  }, [services, servicesLoaded, incidents, p50, p95, p99, rps, errRate, buckets, logs, pipelineHealth, lastMetricTs, metricsSource]);

  const fetchSnapshots = useCallback(async (forceMeta = false) => {
    if (!user) return;
    fetchAbortRef.current?.abort();
    const controller = new AbortController();
    fetchAbortRef.current = controller;
    const seq = ++fetchSeqRef.current;
    const requestedScope = `${environment}|${range}|${region}|${serviceSlug}`;
    setMetricsLoading(true);

    const qs = new URLSearchParams({ env: environment, range });
    if (region) qs.set("region", region);
    if (serviceSlug) qs.set("service", serviceSlug);

    const shouldFetchMeta = forceMeta || Date.now() - lastMetaFetchRef.current > 30_000 || !workspaceCache.console?.servicesLoaded;

    try {
      const [svcRes, incRes, latRes, thrRes, logRes] = await Promise.all([
        shouldFetchMeta ? fetch("/api/services", { credentials: "include", signal: controller.signal }) : Promise.resolve(null),
        shouldFetchMeta ? fetch("/api/incidents?limit=25", { credentials: "include", signal: controller.signal }) : Promise.resolve(null),
        fetch(`/api/metrics/latency?${qs.toString()}`, { credentials: "include", signal: controller.signal }),
        fetch(`/api/metrics/throughput?${qs.toString()}`, { credentials: "include", signal: controller.signal }),
        pausedRef.current
          ? Promise.resolve(null)
          : fetch(`/api/logs?${qs.toString()}&limit=100`, { credentials: "include", signal: controller.signal }),
      ]);
      if (seq !== fetchSeqRef.current) return;

      if (svcRes) {
        if (svcRes.ok) {
          const d = (await svcRes.json()) as { services: ServiceSummary[] };
          setServices(d.services);
          setServicesError(null);
          lastMetaFetchRef.current = Date.now();
        } else {
          setServicesError("Could not load services.");
        }
        setServicesLoaded(true);
      }
      if (incRes?.ok) {
        const d = (await incRes.json()) as { incidents: Incident[] };
        setIncidents(d.incidents);
      }
      if (latRes.ok) {
        setMetricsUnavailable(false);
        const d = (await latRes.json()) as {
          source?: string;
          series: { p50: Point[]; p95: Point[]; p99: Point[] };
          histogram: HistogramBucket[];
          fetchedAt: string;
        };
        setP50(d.series.p50);
        setP95(d.series.p95);
        setP99(d.series.p99);
        setBuckets(d.histogram);
        setLastMetricTs(d.fetchedAt);
        setMetricsSource(d.source === "demo-synthetic" ? "demo-synthetic" : "live");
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
      if (latRes.ok && thrRes.ok) {
        loadedScopeKeyRef.current = requestedScope;
      }
      setMetricsLoading(false);
      if (logRes) {
        if (logRes.ok) {
          setLokiUnavailable(false);
          const d = (await logRes.json()) as { logs: LogEntry[]; nextCursor?: string | null };
          setLogs(d.logs);
          setNextLogCursor(d.nextCursor ?? null);
          for (const l of d.logs) seenEventIdsRef.current.add(l.event_id);
          if (d.logs[0]) lastCursorNsRef.current = d.logs[0].ts_ns;
        } else if (logRes.status === 503) {
          setLokiUnavailable(true);
          setNextLogCursor(null);
        }
      }
    } catch (err) {
      if ((err as { name?: string })?.name === "AbortError" || seq !== fetchSeqRef.current) return;
      setMetricsLoading(false);
      setServicesError("Could not reach the API.");
      setServicesLoaded(true);
    }
  }, [user, environment, range, region, serviceSlug]);

  const fetchPipelineHealth = useCallback(async () => {
    if (!user) return;
    try {
      const res = await fetch("/api/pipeline/health", { credentials: "include" });
      if (res.ok) {
        setPipelineHealth((await res.json()) as PipelineHealth);
      }
    } catch {
      // Keep existing health snapshot if transient error occurs
    }
  }, [user]);

  useEffect(() => {
    void fetchSnapshots();
    void fetchPipelineHealth();
  }, [fetchSnapshots, fetchPipelineHealth]);

  // Single multiplexed SSE connection with exponential backoff (1s -> 2s -> 4s -> 15s cap)
  useEffect(() => {
    if (!user) return;
    let es: EventSource | null = null;
    let retryTimer: number | null = null;
    let attempt = 0;
    let cancelled = false;

    const connect = () => {
      if (cancelled || document.hidden) return;
      let receivedEventThisAttempt = false;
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

      es.addEventListener("heartbeat", () => {
        receivedEventThisAttempt = true;
        attempt = 0;
        setStreamStatus("connected");
      });

      es.addEventListener("metrics", (evt) => {
        receivedEventThisAttempt = true;
        // Ignore SSE points until the matching filter scope's snapshot has finished loading,
        // preventing mixed-service spikes when clicking quickly between services.
        const thisScope = `${environment}|${range}|${region}|${serviceSlug}`;
        if (loadedScopeKeyRef.current !== thisScope || activeScopeKeyRef.current !== thisScope) {
          return;
        }
        const payload = JSON.parse((evt as MessageEvent<string>).data) as {
          ts: string;
          source?: string;
          points: Array<{ metric: string; timestamp: number; value: number | null }>;
        };
        setMetricsUnavailable(false);
        setLastMetricTs(payload.ts);
        if (payload.source === "demo-synthetic") {
          setMetricsSource("demo-synthetic");
        } else if (payload.points.some((p) => p.value !== null)) {
          setMetricsSource("live");
        }
        const byMetric = new Map(payload.points.map((p) => [p.metric, p]));
        const append = (prev: Point[], pt?: { timestamp: number; value: number | null }) => {
          if (!pt || pt.value === null) return prev;
          const last = prev[prev.length - 1];
          if (last) {
            if (pt.timestamp < last.t) return prev;
            if (pt.timestamp === last.t) {
              const copy = prev.slice(0, -1);
              copy.push({ t: pt.timestamp, v: pt.value });
              return copy;
            }
          }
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
        // Edge snapshot-poll endpoints (e.g. Cloudflare Workers) intentionally close
        // after delivering valid SSE frames. Treat that as a healthy 5s refresh cycle
        // instead of flashing "Reconnecting..." with exponential backoff.
        if (receivedEventThisAttempt) {
          attempt = 0;
          setPollMode(true);
          setStreamStatus("connected");
          if (!document.hidden) {
            retryTimer = window.setTimeout(connect, 5_000);
          }
          return;
        }
        // Check whether the session expired so we stop looping on HTTP 401.
        void fetch("/api/auth/me", { credentials: "include" })
          .then((res) => {
            if (cancelled) return;
            if (res.status === 401) {
              cancelled = true;
              void refreshUser();
              return;
            }
            setStreamStatus("reconnecting");
            const delayMs = Math.min(15_000, 1000 * Math.pow(2, attempt));
            attempt += 1;
            retryTimer = window.setTimeout(connect, delayMs);
          })
          .catch(() => {
            if (cancelled) return;
            setStreamStatus("reconnecting");
            const delayMs = Math.min(15_000, 1000 * Math.pow(2, attempt));
            attempt += 1;
            retryTimer = window.setTimeout(connect, delayMs);
          });
      };
    };

    const onVisibility = () => {
      if (cancelled) return;
      if (document.hidden) {
        if (retryTimer !== null) {
          window.clearTimeout(retryTimer);
          retryTimer = null;
        }
        es?.close();
        es = null;
      } else {
        connect();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    connect();
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibility);
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      es?.close();
    };
  }, [user, refreshUser, environment, range, region, serviceSlug, severityFilter]);

  const handleDrilldown = useCallback(
    async (opts: { title: string; service?: string; region?: Region | null; centerIso: string }) => {
      setPaused(true);
      setNewWhilePaused(0);
      setDrilldownBanner(`Paused on ${opts.title}`);
      const centerMs = new Date(opts.centerIso).getTime();
      const from = new Date(centerMs - 2 * 60 * 1000).toISOString();
      const to = new Date(centerMs + 2 * 60 * 1000).toISOString();
      drilldownWindowRef.current = { from, to, service: opts.service, region: opts.region };
      const qs = new URLSearchParams({ env: environment, from, to, limit: "150" });
      if (opts.service) qs.set("service", opts.service);
      if (opts.region) qs.set("region", opts.region);
      const res = await fetch(`/api/logs?${qs.toString()}`, { credentials: "include" });
      if (res.ok) {
        const d = (await res.json()) as { logs: LogEntry[]; nextCursor?: string | null };
        seenEventIdsRef.current.clear();
        for (const l of d.logs) seenEventIdsRef.current.add(l.event_id);
        setLogs(d.logs);
        setNextLogCursor(d.nextCursor ?? null);
      }
    },
    [environment]
  );

  const handleResumeLive = useCallback(() => {
    drilldownWindowRef.current = null;
    setPaused(false);
    setNewWhilePaused(0);
    setDrilldownBanner(null);
    void fetchSnapshots(true);
  }, [fetchSnapshots]);

  const handleResetZoom = useCallback(() => {
    setZoomResetVersion((v) => v + 1);
  }, []);

  const handleSelectBucket = useCallback(
    (b: HistogramBucket) => {
      void handleDrilldown({
        title: `latency bucket ${b.label}`,
        region: region || null,
        centerIso: new Date().toISOString(),
      });
    },
    [handleDrilldown, region]
  );

  const handleFilterService = useCallback(
    (slug: string) => {
      setServiceSlug(slug);
      showToast(`Filtered logs & charts to ${slug}`, "info");
    },
    [showToast]
  );

  const handleFilterRegion = useCallback(
    (reg: Region) => {
      setRegion(reg);
      showToast(`Filtered logs & charts to ${reg}`, "info");
    },
    [showToast]
  );

  const handleTogglePause = useCallback(() => {
    setPaused((p) => !p);
  }, []);

  const handleLoadMoreLogs = useCallback(async () => {
    if (!nextLogCursor || loadingMoreLogs) return;
    setLoadingMoreLogs(true);
    try {
      const dd = drilldownWindowRef.current;
      const qs = new URLSearchParams({ env: environment, limit: "100", cursor: nextLogCursor });
      if (dd) {
        qs.set("from", dd.from);
        qs.set("to", dd.to);
        if (dd.service) qs.set("service", dd.service);
        if (dd.region) qs.set("region", dd.region);
      } else {
        qs.set("range", range);
        if (region) qs.set("region", region);
        if (serviceSlug) qs.set("service", serviceSlug);
      }
      if (severityFilter) qs.set("severity", severityFilter);
      const res = await fetch(`/api/logs?${qs.toString()}`, { credentials: "include" });
      if (res.ok) {
        const d = (await res.json()) as { logs: LogEntry[]; nextCursor?: string | null };
        const fresh = d.logs.filter((l) => !seenEventIdsRef.current.has(l.event_id));
        for (const l of fresh) seenEventIdsRef.current.add(l.event_id);
        setLogs((prev) => [...prev, ...fresh]);
        setNextLogCursor(d.nextCursor ?? null);
      }
    } finally {
      setLoadingMoreLogs(false);
    }
  }, [nextLogCursor, loadingMoreLogs, environment, range, region, serviceSlug, severityFilter]);

  async function triggerDemoFault() {
    if (!user) return;
    showToast("Injecting 60s timeout fault on eu-central...", "info");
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
      showToast(body.message ?? "Fault injection failed", "error");
      return;
    }
    showToast("Fault active on eu-central (60s auto-expiry).", "success");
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

  const latestP95 = useMemo(() => {
    for (let i = p95.length - 1; i >= 0; i -= 1) {
      const v = p95[i]?.v;
      if (typeof v === "number" && Number.isFinite(v)) return v;
    }
    return null;
  }, [p95]);
  const latestRps = useMemo(() => {
    for (let i = rps.length - 1; i >= 0; i -= 1) {
      const v = rps[i]?.v;
      if (typeof v === "number" && Number.isFinite(v)) return v;
    }
    return null;
  }, [rps]);
  const latencyData = useMemo(() => alignSeries(p50, p95, p99), [p50, p95, p99]);
  const throughputData = useMemo(() => alignSeries(rps, errRate), [rps, errRate]);
  const activeIncidents = useMemo(
    () => incidents.filter((i) => i.status !== "resolved"),
    [incidents]
  );

  return (
    <div className="mx-auto flex min-h-full w-full max-w-[1600px] min-w-0 flex-col gap-4 overflow-x-hidden px-4 py-5 sm:px-6">
      {/* Screen-reader live region ONLY for incident transitions */}
      <div className="sr-only" aria-live="polite">
        {incidentAnnouncement}
      </div>

      {/* TOP BAR */}
      <header className="sp-card flex min-w-0 flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className="text-sm font-semibold tracking-[-0.01em] text-[var(--ink)]">Console</h1>
          <span className="inline-flex items-center gap-2 text-xs text-[var(--ink-muted)]">
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 rounded-full ${
                streamStatus === "connected"
                  ? "sp-live-dot bg-[var(--ok)]"
                  : streamStatus === "connecting"
                    ? "bg-[var(--accent)]"
                    : "bg-[var(--warn)]"
              }`}
            />
            {streamStatus === "connected"
              ? pollMode
                ? "Live · refreshing every 5s"
                : "Live stream connected"
              : streamStatus === "connecting"
                ? "Connecting..."
                : "Reconnecting..."}
          </span>
          {user.isDemo ? (
            <span className="rounded-full border border-[var(--hairline)] bg-[var(--surface-raised)] px-2 py-0.5 text-[11px] text-[var(--ink-faint)]">
              Demo workspace
            </span>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Environment"
            value={environment}
            onChange={(e) => setEnvironment(e.target.value as Environment)}
            className="sp-input"
          >
            <option value="prod">env: prod</option>
            <option value="staging">env: staging</option>
          </select>

          <select
            aria-label="Time range"
            value={range}
            onChange={(e) => setRange(e.target.value as TimeRange)}
            className="sp-input"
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
            className="sp-input"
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
            className="sp-input max-w-[210px] truncate"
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
            className="rounded-lg border border-[rgba(212,155,66,0.4)] bg-[rgba(212,155,66,0.08)] px-3 py-1.5 text-xs font-medium text-[#edd09d] hover:bg-[rgba(212,155,66,0.16)]"
          >
            Inject fault
          </button>

          <Link
            href={`/status/${user.workspaceSlug}`}
            target="_blank"
            className="sp-btn-secondary"
          >
            Status page
          </Link>

          <button
            type="button"
            onClick={() => {
              setPipelineOpen(true);
              void fetchPipelineHealth();
            }}
            className="sp-btn-secondary"
          >
            {pipelineHealth?.status === "degraded" ? "Pipeline degraded" : "Pipeline health"}
          </button>
        </div>
      </header>

      {/* KPI SUMMARY STRIP */}
      <section aria-label="Workspace telemetry summary" className="grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="sp-card px-4 py-3.5">
          <p className="text-[11px] font-medium text-[var(--ink-faint)]">Services</p>
          <p className="mt-1 font-mono text-2xl font-medium tracking-[-0.02em] text-[var(--ink)]">
            {servicesLoaded ? services.length : "—"}
          </p>
        </div>
        <div className="sp-card px-4 py-3.5">
          <p className="text-[11px] font-medium text-[var(--ink-faint)]">Active incidents</p>
          <p
            className={`mt-1 font-mono text-2xl font-medium tracking-[-0.02em] ${
              activeIncidents.length > 0 ? "text-[var(--err)]" : "text-[var(--ok)]"
            }`}
          >
            {activeIncidents.length}
          </p>
        </div>
        <div className="sp-card px-4 py-3.5">
          <p className="text-[11px] font-medium text-[var(--ink-faint)]">Latest p95 latency</p>
          <p className="mt-1 font-mono text-2xl font-medium tracking-[-0.02em] text-[var(--ink)]">
            {latestP95 !== null ? `${latestP95.toFixed(0)} ms` : "—"}
          </p>
        </div>
        <div className="sp-card px-4 py-3.5">
          <p className="text-[11px] font-medium text-[var(--ink-faint)]">Throughput</p>
          <p className="mt-1 font-mono text-2xl font-medium tracking-[-0.02em] text-[var(--ink)]">
            {latestRps !== null ? `${latestRps.toFixed(1)} req/s` : "—"}
          </p>
        </div>
      </section>

      {/* SERVICE HEALTH & ALWAYS-LIVE INCIDENT STRIP */}
      <section className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {!servicesLoaded && services.length === 0 ? (
          <div className="sp-card sm:col-span-2 xl:col-span-4 px-4 py-3.5 text-xs text-[var(--ink-faint)]">
            Loading monitored services...
          </div>
        ) : servicesError && services.length === 0 ? (
          <div className="sm:col-span-2 xl:col-span-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[rgba(216,101,101,0.4)] bg-[rgba(216,101,101,0.08)] px-4 py-3 text-xs text-[#f0a5a5]">
            <span>{servicesError}</span>
            <button
              type="button"
              onClick={() => void fetchSnapshots(true)}
              className="sp-btn-danger"
            >
              Retry
            </button>
          </div>
        ) : services.length === 0 ? (
          <div className="sp-card sm:col-span-2 xl:col-span-4 p-5">
            <h2 className="text-sm font-semibold text-[var(--ink)]">Get started with StrataPulse</h2>
            <p className="mt-1 text-xs text-[var(--ink-muted)]">
              Finish these three quick steps to start seeing live uptime checks, metrics, and logs.
            </p>
            <div className="mt-4 grid gap-3 md:grid-cols-3">
              <Link
                href="/app/services"
                className="rounded-lg border border-[var(--hairline)] bg-[var(--surface-raised)] p-3.5 hover:border-[var(--hairline-strong)]"
              >
                <p className="font-mono text-[10px] text-[var(--accent-strong)]">STEP 1</p>
                <p className="mt-1 text-sm font-medium text-[var(--ink)]">Add a service &amp; probe</p>
                <p className="mt-1 text-xs text-[var(--ink-muted)]">
                  Monitor any public HTTPS endpoint with regional checks.
                </p>
              </Link>
              <Link
                href="/app/settings"
                className="rounded-lg border border-[var(--hairline)] bg-[var(--surface-raised)] p-3.5 hover:border-[var(--hairline-strong)]"
              >
                <p className="font-mono text-[10px] text-[var(--accent-strong)]">STEP 2</p>
                <p className="mt-1 text-sm font-medium text-[var(--ink)]">Send a sample event</p>
                <p className="mt-1 text-xs text-[var(--ink-muted)]">
                  Verify secret redaction and log ingestion in one click.
                </p>
              </Link>
              <Link
                href="/app/alerts"
                className="rounded-lg border border-[var(--hairline)] bg-[var(--surface-raised)] p-3.5 hover:border-[var(--hairline-strong)]"
              >
                <p className="font-mono text-[10px] text-[var(--accent-strong)]">STEP 3</p>
                <p className="mt-1 text-sm font-medium text-[var(--ink)]">Create an alert rule</p>
                <p className="mt-1 text-xs text-[var(--ink-muted)]">
                  Open deduplicated incidents with hysteresis protection.
                </p>
              </Link>
            </div>
          </div>
        ) : (
          services.map((svc) => {
            const selected = serviceSlug === svc.slug;
            const badge =
              svc.status === "firing"
                ? "border-[rgba(216,101,101,0.45)] bg-[rgba(216,101,101,0.1)] text-[#f0a5a5]"
                : svc.status === "degraded"
                  ? "border-[rgba(212,155,66,0.42)] bg-[rgba(212,155,66,0.1)] text-[#edd09d]"
                  : svc.status === "stale" || svc.status === "no_data"
                    ? "border-[var(--hairline-strong)] bg-[var(--surface-raised)] text-[var(--ink-muted)]"
                    : "border-[rgba(70,168,122,0.4)] bg-[rgba(70,168,122,0.1)] text-[#8fd4b2]";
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
                className={`flex min-w-0 flex-col gap-2 overflow-hidden rounded-xl border p-4 text-left transition-colors ${
                  selected
                    ? "border-[var(--accent)] bg-[var(--surface-raised)]"
                    : "border-[var(--hairline)] bg-[var(--surface)] hover:border-[var(--hairline-strong)]"
                }`}
              >
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <span className="truncate text-sm font-medium text-[var(--ink)]" title={svc.name}>
                    {svc.name}
                  </span>
                  <span
                    className={`shrink-0 rounded border px-2 py-0.5 text-[10px] font-medium uppercase ${badge}`}
                  >
                    {icon} {svc.status.replace("_", " ")}
                  </span>
                </div>
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-0.5 font-mono text-xs text-[var(--ink-muted)]">
                  <span>
                    Avail:{" "}
                    {svc.availability !== null ? `${(svc.availability * 100).toFixed(2)}%` : "No data"}
                  </span>
                  <span>
                    {svc.lastLatencyMs !== null && svc.lastLatencyMs !== undefined
                      ? `${svc.lastLatencyMs} ms`
                      : svc.activeIncidents > 0
                        ? `${svc.activeIncidents} active`
                        : "0 incidents"}
                  </span>
                </div>
                <UptimeBars history={svc.history} slots={24} heightClass="h-3" />
              </button>
            );
          })
        )}
      </section>

      {activeIncidents.length > 0 ? (
        <section className="sp-fade-up flex min-w-0 flex-col gap-2 rounded-xl border border-[rgba(216,101,101,0.4)] bg-[rgba(216,101,101,0.08)] p-3.5">
          {activeIncidents.map((inc) => (
            <div key={inc.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-xs">
              <button
                type="button"
                onClick={() =>
                  void handleDrilldown({
                    title: `incident window (${inc.summary})`,
                    region: inc.region,
                    centerIso: inc.startedAt,
                  })
                }
                className="min-w-0 break-words text-left font-medium text-[#f5c2c2] hover:underline"
              >
                ✖ [{inc.status.toUpperCase()}] {inc.summary} — click to inspect window logs
              </button>
              {inc.status === "open" && user.role !== "viewer" ? (
                <button
                  type="button"
                  onClick={() => void acknowledgeIncident(inc.id)}
                  className="sp-btn-danger"
                >
                  Acknowledge
                </button>
              ) : null}
            </div>
          ))}
        </section>
      ) : null}

      {/* MAIN METRICS CANVASES (uPlot Canvas2D) */}
      <section className="grid min-w-0 gap-4 lg:grid-cols-2">
        <div className="sp-card flex min-w-0 flex-col gap-3 overflow-hidden p-4">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-medium text-[var(--ink)]">Regional latency percentiles</h2>
                {metricsSource === "demo-synthetic" ? (
                  <span
                    title="Generated synthetic telemetry for the public demo workspace"
                    className="rounded border border-[var(--hairline-strong)] bg-[var(--surface-raised)] px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wide text-[var(--ink-faint)]"
                  >
                    Simulated
                  </span>
                ) : null}
              </div>
              <p className="text-[11px] text-[var(--ink-faint)]">
                p50 / p95 / p99 via dynamic-step PromQL (uPlot Canvas2D)
              </p>
            </div>
            {metricsUnavailable ? (
              <span className="rounded border border-[rgba(212,155,66,0.4)] bg-[rgba(212,155,66,0.08)] px-2 py-0.5 text-[10px] text-[#edd09d]">
                ▲ Metrics unavailable
              </span>
            ) : lastMetricTs ? (
              <span className="font-mono text-[10px] text-[var(--ink-faint)]">
                Updated {new Date(lastMetricTs).toLocaleTimeString()}
              </span>
            ) : null}
          </div>
          <UPlotChart
            data={latencyData}
            series={LATENCY_SERIES}
            yUnit="ms"
            height={190}
            syncKey="stratapulse-charts"
            scopeKey={scopeKey}
            loading={metricsLoading}
            resetZoomVersion={zoomResetVersion}
            onResetZoom={handleResetZoom}
          />
          <LatencyHistogram
            buckets={buckets}
            onSelectBucket={handleSelectBucket}
          />
        </div>

        <div className="sp-card flex min-w-0 flex-col gap-3 overflow-hidden p-4">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-medium text-[var(--ink)]">Throughput &amp; error rate</h2>
                {metricsSource === "demo-synthetic" ? (
                  <span
                    title="Generated synthetic telemetry for the public demo workspace"
                    className="rounded border border-[var(--hairline-strong)] bg-[var(--surface-raised)] px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wide text-[var(--ink-faint)]"
                  >
                    Simulated
                  </span>
                ) : null}
              </div>
              <p className="text-[11px] text-[var(--ink-faint)]">
                Requests/sec and 5xx error ratio synchronized to {range} window
              </p>
            </div>
            <span className="font-mono text-[10px] text-[var(--ink-faint)]">
              {rps.length} pts buffered
            </span>
          </div>
          <UPlotChart
            data={throughputData}
            series={THROUGHPUT_SERIES}
            y1Unit="%"
            height={268}
            syncKey="stratapulse-charts"
            scopeKey={scopeKey}
            loading={metricsLoading}
            resetZoomVersion={zoomResetVersion}
            onResetZoom={handleResetZoom}
          />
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
        nextCursor={nextLogCursor}
        loadingMore={loadingMoreLogs}
        onSearchChange={setLogSearch}
        onSeverityChange={setSeverityFilter}
        onFilterService={handleFilterService}
        onFilterRegion={handleFilterRegion}
        onLoadMore={() => void handleLoadMoreLogs()}
        onResumeLive={handleResumeLive}
        onTogglePause={handleTogglePause}
      />

      <PipelineDrawer
        open={pipelineOpen}
        health={pipelineHealth}
        onClose={() => setPipelineOpen(false)}
      />
    </div>
  );
}
