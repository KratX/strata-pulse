"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

type RegionKey = "all" | "us-east" | "us-west" | "eu-central" | "ap-south";

interface RegionTelemetry {
  key: RegionKey;
  label: string;
  p50: number;
  p95: number;
  p99: number;
  rps: number;
  errPct: number;
  avail: string;
  state: "operational" | "degraded";
  bars: ReadonlyArray<boolean>;
  logs: ReadonlyArray<{ ts: string; sev: "INFO" | "WARN" | "ERROR"; svc: string; msg: string; lat: string }>;
}

const REGION_DATA = [
  {
    key: "all",
    label: "All regions",
    p50: 44,
    p95: 138,
    p99: 214,
    rps: 363,
    errPct: 0.34,
    avail: "99.91%",
    state: "degraded",
    bars: [true, true, true, true, true, true, true, true, true, true, false, true, true, true, true, true, true, true, true, true, true, true, true, true],
    logs: [
      { ts: "18:04:12.114", sev: "INFO", svc: "api-gateway", msg: "GET /v1/health forwarded cleanly", lat: "38ms" },
      { ts: "18:04:11.882", sev: "WARN", svc: "checkout-api", msg: "Payment handshake slower than baseline", lat: "242ms" },
      { ts: "18:04:10.409", sev: "INFO", svc: "auth-service", msg: "Session token verified (authorization=[REDACTED])", lat: "61ms" },
      { ts: "18:04:09.120", sev: "ERROR", svc: "checkout-api", msg: "Upstream payment provider returned 503", lat: "498ms" },
    ],
  },
  {
    key: "us-east",
    label: "us-east",
    p50: 34,
    p95: 86,
    p99: 129,
    rps: 185,
    errPct: 0.14,
    avail: "99.98%",
    state: "operational",
    bars: [true, true, true, true, true, true, true, true, true, true, true, true, true, true, true, true, true, true, true, true, true, true, true, true],
    logs: [
      { ts: "18:04:12.114", sev: "INFO", svc: "api-gateway", msg: "GET /v1/health forwarded cleanly", lat: "31ms" },
      { ts: "18:04:11.201", sev: "INFO", svc: "api-gateway", msg: "POST /v1/orders routed to checkout-api", lat: "42ms" },
      { ts: "18:04:09.615", sev: "INFO", svc: "api-gateway", msg: "TLS session resumed cleanly", lat: "29ms" },
      { ts: "18:04:08.110", sev: "WARN", svc: "api-gateway", msg: "Edge cache miss triggered origin fetch", lat: "96ms" },
    ],
  },
  {
    key: "us-west",
    label: "us-west",
    p50: 48,
    p95: 124,
    p99: 188,
    rps: 94,
    errPct: 0.22,
    avail: "99.94%",
    state: "operational",
    bars: [true, true, true, true, true, true, true, true, true, true, true, true, true, true, true, true, true, true, true, true, true, true, true, true],
    logs: [
      { ts: "18:04:11.490", sev: "INFO", svc: "auth-service", msg: "PBKDF2 credential check verified", lat: "54ms" },
      { ts: "18:04:10.409", sev: "INFO", svc: "auth-service", msg: "Session token verified (authorization=[REDACTED])", lat: "47ms" },
      { ts: "18:04:09.104", sev: "WARN", svc: "auth-service", msg: "Rate limit nearing threshold for client bucket", lat: "62ms" },
      { ts: "18:04:07.882", sev: "INFO", svc: "auth-service", msg: "OAuth check returned configured=false", lat: "18ms" },
    ],
  },
  {
    key: "eu-central",
    label: "eu-central",
    p50: 76,
    p95: 238,
    p99: 342,
    rps: 56,
    errPct: 0.85,
    avail: "98.90%",
    state: "degraded",
    bars: [true, true, true, true, true, true, true, false, true, true, false, true, true, true, true, true, true, true, true, false, true, true, true, true],
    logs: [
      { ts: "18:04:11.882", sev: "WARN", svc: "checkout-api", msg: "Payment handshake slower than baseline", lat: "242ms" },
      { ts: "18:04:09.120", sev: "ERROR", svc: "checkout-api", msg: "Upstream payment provider returned 503", lat: "498ms" },
      { ts: "18:04:07.302", sev: "INFO", svc: "checkout-api", msg: "Webhook HMAC signature dispatched", lat: "91ms" },
      { ts: "18:04:05.910", sev: "WARN", svc: "checkout-api", msg: "Alert rule held in resolving hysteresis", lat: "188ms" },
    ],
  },
  {
    key: "ap-south",
    label: "ap-south",
    p50: 52,
    p95: 146,
    p99: 210,
    rps: 28,
    errPct: 0.31,
    avail: "99.82%",
    state: "operational",
    bars: [true, true, true, true, true, true, true, true, true, true, true, true, true, false, true, true, true, true, true, true, true, true, true, true],
    logs: [
      { ts: "18:04:12.012", sev: "INFO", svc: "billing-worker", msg: "Processed scheduled invoice sync batch", lat: "112ms" },
      { ts: "18:04:10.144", sev: "INFO", svc: "billing-worker", msg: "Neon Postgres query completed cleanly", lat: "48ms" },
      { ts: "18:04:08.510", sev: "INFO", svc: "billing-worker", msg: "Probe check HTTP 200 recorded", lat: "64ms" },
      { ts: "18:04:06.192", sev: "INFO", svc: "billing-worker", msg: "Pruned probe rows older than 7 days", lat: "81ms" },
    ],
  },
] as const satisfies ReadonlyArray<RegionTelemetry>;

const SEV_COLOR = {
  INFO: "border-[rgba(91,164,199,0.35)] bg-[rgba(91,164,199,0.1)] text-[#74b8d8]",
  WARN: "border-[rgba(212,155,66,0.38)] bg-[rgba(212,155,66,0.12)] text-[#edd09d]",
  ERROR: "border-[rgba(216,101,101,0.42)] bg-[rgba(216,101,101,0.12)] text-[#f0a5a5]",
} as const;

function LiveMiniChart({
  baseP50,
  baseP95,
  baseP99,
}: {
  baseP50: number;
  baseP95: number;
  baseP99: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hoverXRef = useRef<number | null>(null);
  const drawOnceRef = useRef<(() => void) | null>(null);
  const paramsRef = useRef({ baseP50, baseP95, baseP99 });
  paramsRef.current = { baseP50, baseP95, baseP99 };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let rafId = 0;
    let phase = 0;
    let inView = true;
    let pageVisible = !document.hidden;
    let disposed = false;

    const scheduleNext = () => {
      if (prefersReduced || disposed || !inView || !pageVisible || rafId) return;
      rafId = requestAnimationFrame(render);
    };

    const render = () => {
      rafId = 0;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(240, Math.floor(rect.width));
      const h = Math.max(150, Math.floor(rect.height));
      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const padX = 12;
      const padY = 16;
      const plotW = w - padX * 2;
      const plotH = h - padY * 2;

      ctx.strokeStyle = "rgba(203, 213, 225, 0.07)";
      ctx.lineWidth = 1;
      for (let i = 0; i <= 4; i += 1) {
        const y = Math.round(padY + (plotH / 4) * i) + 0.5;
        ctx.beginPath();
        ctx.moveTo(padX, y);
        ctx.lineTo(w - padX, y);
        ctx.stroke();
      }

      const { baseP50: p50, baseP95: p95, baseP99: p99 } = paramsRef.current;
      const maxVal = Math.max(160, p99 * 1.4);

      const sampleAt = (norm: number, base: number, jitterSeed: number) => {
        const wave = 1 + 0.08 * Math.sin(norm * 8 + phase + jitterSeed);
        const spike = Math.exp(-Math.pow((norm - 0.62) * 8.5, 2)) * 0.24;
        return base * (wave + spike);
      };

      const seriesDefs = [
        { base: p99, color: "#d86565", fill: "rgba(216, 101, 101, 0.08)", dash: [4, 4], seed: 2.1, label: "p99" },
        { base: p95, color: "#d49b42", fill: "rgba(212, 155, 66, 0.1)", dash: [], seed: 1.0, label: "p95" },
        { base: p50, color: "#5ba4c7", fill: "rgba(91, 164, 199, 0.16)", dash: [], seed: 0.2, label: "p50" },
      ] as const;

      for (const s of seriesDefs) {
        ctx.save();
        ctx.beginPath();
        if (s.dash.length > 0) ctx.setLineDash([...s.dash]);
        const steps = 64;
        for (let i = 0; i <= steps; i += 1) {
          const norm = i / steps;
          const val = sampleAt(norm, s.base, s.seed);
          const x = padX + norm * plotW;
          const y = padY + plotH - Math.min(1, val / maxVal) * plotH;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = s.color;
        ctx.lineWidth = 1.8;
        ctx.stroke();

        ctx.setLineDash([]);
        ctx.lineTo(padX + plotW, padY + plotH);
        ctx.lineTo(padX, padY + plotH);
        ctx.closePath();
        const grad = ctx.createLinearGradient(0, padY, 0, padY + plotH);
        grad.addColorStop(0, s.fill);
        grad.addColorStop(1, "rgba(12, 18, 26, 0)");
        ctx.fillStyle = grad;
        ctx.fill();
        ctx.restore();
      }

      const hoverX = hoverXRef.current;
      if (hoverX !== null && hoverX >= padX && hoverX <= padX + plotW) {
        const norm = (hoverX - padX) / plotW;
        ctx.save();
        ctx.strokeStyle = "rgba(237, 241, 245, 0.35)";
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(hoverX, padY);
        ctx.lineTo(hoverX, padY + plotH);
        ctx.stroke();
        ctx.restore();

        const boxW = 104;
        const boxH = 56;
        const bx = hoverX + 12 + boxW > w - padX ? hoverX - boxW - 12 : hoverX + 12;
        const by = padY + 6;
        ctx.fillStyle = "rgba(10, 15, 22, 0.94)";
        ctx.strokeStyle = "rgba(203, 213, 225, 0.2)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(bx, by, boxW, boxH, 6);
        ctx.fill();
        ctx.stroke();

        ctx.font = "11px ui-monospace, monospace";
        seriesDefs.forEach((s, idx) => {
          const val = Math.round(sampleAt(norm, s.base, s.seed));
          const sy = padY + plotH - Math.min(1, val / maxVal) * plotH;
          ctx.fillStyle = s.color;
          ctx.beginPath();
          ctx.arc(hoverX, sy, 3.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillText(`${s.label}  ${val} ms`, bx + 10, by + 18 + idx * 16);
        });
      }

      if (!prefersReduced && inView && pageVisible) {
        phase += 0.015;
        scheduleNext();
      }
    };

    const observer = new IntersectionObserver(
      (entries) => {
        inView = entries[0]?.isIntersecting ?? true;
        if (inView) scheduleNext();
        else if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      },
      { threshold: 0 }
    );
    observer.observe(canvas);

    const onVisibility = () => {
      pageVisible = !document.hidden;
      if (pageVisible) scheduleNext();
      else if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    drawOnceRef.current = () => {
      if (prefersReduced || !inView || !pageVisible) render();
    };
    render();
    return () => {
      disposed = true;
      drawOnceRef.current = null;
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, []);

  useEffect(() => {
    drawOnceRef.current?.();
  }, [baseP50, baseP95, baseP99]);

  return (
    <canvas
      ref={canvasRef}
      onMouseMove={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        hoverXRef.current = e.clientX - rect.left;
        drawOnceRef.current?.();
      }}
      onMouseLeave={() => {
        hoverXRef.current = null;
        drawOnceRef.current?.();
      }}
      className="h-[190px] w-full cursor-crosshair sm:h-[220px]"
    />
  );
}

export function HeroCommandShowcase() {
  const [selectedKey, setSelectedKey] = useState<RegionKey>("all");
  const active = REGION_DATA.find((r) => r.key === selectedKey) ?? REGION_DATA[0];

  return (
    <div className="sp-showcase-shell mx-auto w-full max-w-5xl overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--hairline)] bg-[#0b1118]/90 px-4 py-3">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5" aria-hidden="true">
            <span className="h-2.5 w-2.5 rounded-full bg-[#d86565]/75" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#d49b42]/75" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#46a87a]/75" />
          </div>
          <span className="font-mono text-xs text-[var(--ink-muted)]">stratapulse / console</span>
          <span className="rounded border border-[var(--hairline-strong)] bg-[var(--surface-raised)] px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-[var(--ink-faint)]">
            Simulated preview
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Preview region">
          {REGION_DATA.map((region) => {
            const isSelected = region.key === selectedKey;
            return (
              <button
                key={region.key}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => setSelectedKey(region.key)}
                className={`rounded-md px-2.5 py-1 font-mono text-[11px] transition-colors ${
                  isSelected
                    ? "bg-[var(--ink)] font-medium text-[var(--paper)]"
                    : "text-[var(--ink-muted)] hover:bg-white/[0.06] hover:text-[var(--ink)]"
                }`}
              >
                {region.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid gap-4 p-4 sm:p-5 lg:grid-cols-12">
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-8">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-lg border border-[var(--hairline)] bg-[#0c131c] px-3 py-2.5">
              <p className="text-[10px] uppercase tracking-wider text-[var(--ink-faint)]">p95 latency</p>
              <p className="mt-1 font-mono text-xl font-medium text-[#edd09d]">{active.p95} ms</p>
            </div>
            <div className="rounded-lg border border-[var(--hairline)] bg-[#0c131c] px-3 py-2.5">
              <p className="text-[10px] uppercase tracking-wider text-[var(--ink-faint)]">Throughput</p>
              <p className="mt-1 font-mono text-xl font-medium text-[#8fd4b2]">{active.rps} rps</p>
            </div>
            <div className="rounded-lg border border-[var(--hairline)] bg-[#0c131c] px-3 py-2.5">
              <p className="text-[10px] uppercase tracking-wider text-[var(--ink-faint)]">Error rate</p>
              <p className="mt-1 font-mono text-xl font-medium text-[var(--ink)]">{active.errPct.toFixed(2)}%</p>
            </div>
            <div className="rounded-lg border border-[var(--hairline)] bg-[#0c131c] px-3 py-2.5">
              <p className="text-[10px] uppercase tracking-wider text-[var(--ink-faint)]">Availability</p>
              <p
                className={`mt-1 font-mono text-xl font-medium ${
                  active.state === "degraded" ? "text-[#edd09d]" : "text-[#8fd4b2]"
                }`}
              >
                {active.avail}
              </p>
            </div>
          </div>

          <div className="rounded-lg border border-[var(--hairline)] bg-[#090f17] p-3">
            <div className="mb-1 flex flex-wrap items-center justify-between gap-2 px-1 text-[11px]">
              <span className="font-medium text-[var(--ink)]">Regional latency percentiles (hover to inspect)</span>
              <span className="flex items-center gap-3 font-mono text-[10px] text-[var(--ink-muted)]">
                <span className="inline-flex items-center gap-1">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#5ba4c7]" /> p50 {active.p50} ms
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#d49b42]" /> p95 {active.p95} ms
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#d86565]" /> p99 {active.p99} ms
                </span>
              </span>
            </div>
            <LiveMiniChart baseP50={active.p50} baseP95={active.p95} baseP99={active.p99} />
          </div>
        </div>

        <div className="flex min-w-0 flex-col gap-3 lg:col-span-4">
          <div className="rounded-lg border border-[var(--hairline)] bg-[#0c131c] p-3.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[var(--ink)]">24-check uptime</span>
              <span
                className={`inline-flex items-center gap-1.5 font-mono text-[10px] uppercase ${
                  active.state === "degraded" ? "text-[#edd09d]" : "text-[#8fd4b2]"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    active.state === "degraded" ? "bg-[var(--warn)]" : "sp-live-dot bg-[var(--ok)]"
                  }`}
                />
                {active.state}
              </span>
            </div>
            <div className="mt-3 flex h-5 items-end gap-[2px]" aria-hidden="true">
              {active.bars.map((ok, idx) => (
                <span
                  key={`${active.key}-${idx}`}
                  className={`h-full flex-1 rounded-[2px] ${ok ? "bg-[var(--ok)]/85" : "bg-[var(--err)]/90"}`}
                />
              ))}
            </div>
            <p className="mt-2 font-mono text-[10px] text-[var(--ink-faint)]">
              Cloudflare Cron checks every 60 seconds.
            </p>
          </div>

          <div className="flex-1 rounded-lg border border-[var(--hairline)] bg-[#090f17] p-3.5">
            <div className="flex items-center justify-between border-b border-[var(--hairline)] pb-2 text-xs">
              <span className="font-medium text-[var(--ink)]">Redacted log tail</span>
              <span className="font-mono text-[10px] text-[#8fd4b2]">Live</span>
            </div>
            <div className="mt-2.5 space-y-2 font-mono text-[10.5px]">
              {active.logs.map((line) => (
                <div key={`${active.key}-${line.ts}`} className="flex items-start gap-2 leading-4">
                  <span className={`shrink-0 rounded border px-1 py-[1px] text-[9px] font-semibold ${SEV_COLOR[line.sev]}`}>
                    {line.sev}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[var(--ink)]">{line.msg}</p>
                    <p className="text-[9.5px] text-[var(--ink-faint)]">
                      {line.svc} · {line.lat}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <Link
            href="/app"
            className="flex items-center justify-between rounded-lg border border-[rgba(116,184,216,0.3)] bg-[rgba(91,164,199,0.08)] px-3.5 py-2.5 text-xs font-medium text-[var(--ink)] hover:border-[rgba(116,184,216,0.55)] hover:bg-[rgba(91,164,199,0.14)]"
          >
            <span>Open the real live console</span>
            <span className="font-mono text-[var(--accent-strong)]">→</span>
          </Link>
        </div>
      </div>
    </div>
  );
}
