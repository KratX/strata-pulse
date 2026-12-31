"use client";

import { useEffect, useRef } from "react";

interface TraceSpec {
  stroke: string;
  fillTop: string;
  baselineRatio: number;
  amp: number;
  freq: number;
  offset: number;
  dashed?: boolean;
}

const TRACES: ReadonlyArray<TraceSpec> = [
  {
    stroke: "rgba(91, 164, 199, 0.42)",
    fillTop: "rgba(91, 164, 199, 0.1)",
    baselineRatio: 0.78,
    amp: 10,
    freq: 0.0095,
    offset: 0,
  },
  {
    stroke: "rgba(212, 155, 66, 0.45)",
    fillTop: "rgba(212, 155, 66, 0.06)",
    baselineRatio: 0.64,
    amp: 13,
    freq: 0.0095,
    offset: 1.15,
  },
  {
    stroke: "rgba(216, 101, 101, 0.34)",
    fillTop: "rgba(216, 101, 101, 0.04)",
    baselineRatio: 0.5,
    amp: 15,
    freq: 0.0095,
    offset: 2.05,
    dashed: true,
  },
];

export function HeroPreviewCanvas() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let rafId = 0;
    let phase = 0.6;
    let inView = true;
    let pageVisible = !document.hidden;
    let disposed = false;

    const scheduleNext = () => {
      if (prefersReduced || disposed || !inView || !pageVisible || rafId) return;
      rafId = requestAnimationFrame(draw);
    };

    const draw = () => {
      rafId = 0;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(320, Math.floor(rect.width));
      const h = Math.max(240, Math.floor(rect.height));
      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      for (const spec of TRACES) {
        const baseline = h * spec.baselineRatio;
        ctx.save();
        ctx.beginPath();
        if (spec.dashed) ctx.setLineDash([5, 6]);
        for (let x = 0; x <= w; x += 4) {
          const norm = x / w;
          const t = x * spec.freq + phase + spec.offset;
          const hump = Math.exp(-Math.pow((norm - 0.52) * 8.5, 2)) * spec.amp * 2.2;
          const y = baseline - Math.sin(t) * spec.amp - Math.cos(t * 2.1) * (spec.amp * 0.28) - hump;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = spec.stroke;
        ctx.lineWidth = 1.4;
        ctx.stroke();

        if (!spec.dashed) {
          ctx.setLineDash([]);
          ctx.lineTo(w, h);
          ctx.lineTo(0, h);
          ctx.closePath();
          const grad = ctx.createLinearGradient(0, baseline - spec.amp * 3, 0, h);
          grad.addColorStop(0, spec.fillTop);
          grad.addColorStop(1, "rgba(12, 18, 26, 0)");
          ctx.fillStyle = grad;
          ctx.fill();
        }
        ctx.restore();
      }

      if (!prefersReduced && inView && pageVisible) {
        phase += 0.008;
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

    draw();
    return () => {
      disposed = true;
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full opacity-80"
    />
  );
}
