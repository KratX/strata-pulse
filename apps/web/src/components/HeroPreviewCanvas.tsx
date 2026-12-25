"use client";

import { useEffect, useRef } from "react";

/**
 * Subtle matte oscilloscope waveform crossing the spectrum axis join.
 * Respects prefers-reduced-motion (renders a still frame).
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
    let phase = 0.6;

    const draw = () => {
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

      // Hairline horizontal reference grid
      ctx.strokeStyle = "rgba(203, 213, 225, 0.06)";
      ctx.lineWidth = 1;
      for (let i = 1; i < 6; i += 1) {
        const y = Math.round((h / 6) * i) + 0.5;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      const drawTrace = (
        color: string,
        lineWidth: number,
        baseline: number,
        amp: number,
        freq: number,
        offset: number,
        dashed = false
      ) => {
        ctx.save();
        ctx.beginPath();
        if (dashed) ctx.setLineDash([5, 6]);
        for (let x = 0; x <= w; x += 3) {
          const norm = x / w;
          const t = x * freq + phase + offset;
          const hump = Math.exp(-Math.pow((norm - 0.56) * 10, 2)) * amp * 2.1;
          const y =
            baseline -
            Math.sin(t) * amp -
            Math.cos(t * 2.3) * (amp * 0.28) -
            hump;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = color;
        ctx.lineWidth = lineWidth;
        ctx.stroke();
        ctx.restore();
      };

      drawTrace("rgba(91, 164, 199, 0.55)", 1.6, h * 0.72, 9, 0.011, 0);
      drawTrace("rgba(212, 155, 66, 0.65)", 1.5, h * 0.58, 12, 0.011, 1.1);
      drawTrace("rgba(216, 101, 101, 0.45)", 1.25, h * 0.45, 14, 0.011, 2.0, true);

      if (!prefersReduced) {
        phase += 0.009;
        rafId = requestAnimationFrame(draw);
      }
    };

    draw();
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full"
    />
  );
}
