"use client";

import { useEffect, useRef } from "react";

/**
 * Interactive illustrative Canvas2D telemetry waveform preview for the public landing page.
 * Explicitly labeled as an interactive preview in the UI (never disguised as production SLA).
 */
export function HeroPreviewCanvas() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let rafId = 0;
    let phase = 0;

    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(300, Math.floor(rect.width));
      const h = 190;
      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // Subtle grid
      ctx.strokeStyle = "rgba(148,163,184,0.08)";
      ctx.lineWidth = 1;
      for (let y = 30; y < h; y += 38) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }
      for (let x = 0; x < w; x += 64) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }

      const drawWave = (
        color: string,
        fill: string | null,
        amp: number,
        base: number,
        freq: number,
        offset: number,
        dashed = false
      ) => {
        ctx.save();
        ctx.beginPath();
        if (dashed) ctx.setLineDash([4, 4]);
        for (let x = 0; x <= w; x += 3) {
          const t = x * freq + phase + offset;
          const spike = Math.exp(-Math.pow((x / w - 0.68) * 14, 2)) * amp * 1.6;
          const y = base - Math.sin(t) * amp - Math.cos(t * 2.1) * (amp * 0.35) - spike;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.stroke();
        if (fill) {
          ctx.lineTo(w, h);
          ctx.lineTo(0, h);
          ctx.closePath();
          ctx.fillStyle = fill;
          ctx.fill();
        }
        ctx.restore();
      };

      drawWave("#38bdf8", "rgba(56,189,248,0.08)", 10, 145, 0.018, 0);
      drawWave("#f59e0b", null, 14, 112, 0.018, 0.8);
      drawWave("#fb7185", null, 18, 82, 0.018, 1.5, true);

      if (!prefersReduced) {
        phase += 0.025;
        rafId = requestAnimationFrame(draw);
      }
    };

    draw();
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-800 bg-[#070e1d] shadow-2xl shadow-sky-950/30">
      <div className="flex items-center justify-between border-b border-slate-800/90 px-4 py-2.5 text-[11px]">
        <div className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full bg-rose-500/70" />
          <span className="h-2.5 w-2.5 rounded-full bg-amber-400/70" />
          <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/70" />
          <span className="ml-2 font-mono text-slate-400">stratapulse / console / prod</span>
        </div>
        <span className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-[10px] text-slate-400">
          Interactive canvas preview
        </span>
      </div>
      <div className="grid gap-3 border-b border-slate-800/70 px-4 py-3 sm:grid-cols-3">
        <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2">
          <p className="text-[10px] uppercase tracking-wider text-slate-500">API Latency (p95)</p>
          <p className="mt-0.5 font-mono text-sm font-semibold text-amber-300">9.2 ms</p>
        </div>
        <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2">
          <p className="text-[10px] uppercase tracking-wider text-slate-500">Logs Query (p95)</p>
          <p className="mt-0.5 font-mono text-sm font-semibold text-sky-300">17.6 ms</p>
        </div>
        <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2">
          <p className="text-[10px] uppercase tracking-wider text-slate-500">Alert Detection</p>
          <p className="mt-0.5 font-mono text-sm font-semibold text-emerald-300">≤ 25 s</p>
        </div>
      </div>
      <div className="px-4 py-3">
        <canvas ref={canvasRef} className="block h-[190px] w-full" />
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-slate-500">
          <div className="flex items-center gap-4">
            <span className="text-sky-300">● p50</span>
            <span className="text-amber-300">● p95</span>
            <span className="text-rose-300">--- p99</span>
          </div>
          <span>OTLP → OTel (OTTL Redact) → Prometheus / Loki → SSE → uPlot</span>
        </div>
      </div>
    </div>
  );
}
