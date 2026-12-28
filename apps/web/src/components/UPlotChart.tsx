"use client";

import { useEffect, useRef } from "react";
import uPlot from "uplot";

export interface UPlotSeriesConfig {
  label: string;
  stroke: string;
  fill?: string;
  width?: number;
  dash?: number[];
}

interface UPlotChartProps {
  /** AlignedData: [timestampsSec[], series1[], series2[], ...] */
  data: uPlot.AlignedData;
  series: UPlotSeriesConfig[];
  height?: number;
  yUnit?: string;
  emptyLabel?: string;
  syncKey?: string;
}

/**
 * Lightweight Canvas2D uPlot wrapper that updates via requestAnimationFrame
 * without destroying/recreating the canvas or triggering full React tree work.
 */
export function UPlotChart({
  data,
  series,
  height = 200,
  yUnit = "",
  emptyLabel = "No data in selected window",
  syncKey,
}: UPlotChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const plotRef = useRef<uPlot | null>(null);
  const rafRef = useRef<number | null>(null);
  const latestDataRef = useRef<uPlot.AlignedData>(data);

  const hasPoints = Array.isArray(data[0]) && data[0].length > 0;

  useEffect(() => {
    latestDataRef.current = data;
    if (!plotRef.current) return;
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      if (plotRef.current) {
        plotRef.current.setData(latestDataRef.current, true);
      }
      rafRef.current = null;
    });
  }, [data]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const measureWidth = (raw: number) => (raw > 0 ? Math.max(120, Math.floor(raw)) : 240);
    const width = measureWidth(el.getBoundingClientRect().width || el.clientWidth);
    const opts: uPlot.Options = {
      width,
      height,
      cursor: {
        drag: { x: true, y: false },
        ...(syncKey ? { sync: { key: syncKey } } : {}),
      },
      scales: {
        x: {
          time: true,
          range: (_u, min, max) => {
            if (min == null || max == null || !Number.isFinite(min) || !Number.isFinite(max) || min === max) {
              const now = Math.floor(Date.now() / 1000);
              return [now - 900, now];
            }
            return [min, max];
          },
        },
        y: {
          range: (_u, min, max) => {
            if (min == null || max == null || !Number.isFinite(min) || !Number.isFinite(max)) {
              return [0, 100];
            }
            if (min === max) {
              return [Math.max(0, min - 1), max + 1];
            }
            return [min, max];
          },
        },
      },
      axes: [
        {
          stroke: "#64748b",
          grid: { stroke: "rgba(148,163,184,0.08)" },
          ticks: { stroke: "rgba(148,163,184,0.16)" },
          font: "11px ui-monospace, monospace",
        },
        {
          stroke: "#64748b",
          size: 56,
          grid: { stroke: "rgba(148,163,184,0.08)" },
          ticks: { stroke: "rgba(148,163,184,0.16)" },
          font: "11px ui-monospace, monospace",
          values: (_u, vals) => vals.map((v) => (v == null ? "" : `${formatNum(v)}${yUnit}`)),
        },
      ],
      series: [
        { label: "Time" },
        ...series.map((s) => ({
          label: s.label,
          stroke: s.stroke,
          fill: s.fill,
          width: s.width ?? 2,
          dash: s.dash,
          value: (_u: uPlot, v: number | null) =>
            v == null ? "—" : `${formatNum(v)}${yUnit}`,
        })),
      ],
    };

    const instance = new uPlot(opts, latestDataRef.current, el);
    plotRef.current = instance;

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry || !plotRef.current) return;
      const nextWidth = measureWidth(entry.contentRect.width);
      if (nextWidth !== plotRef.current.width) {
        plotRef.current.setSize({ width: nextWidth, height });
      }
    });
    observer.observe(el);

    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      observer.disconnect();
      instance.destroy();
      plotRef.current = null;
    };
  }, [height, yUnit, series, syncKey]);

  return (
    <div className="relative w-full min-w-0 overflow-hidden">
      <div
        ref={containerRef}
        className={hasPoints ? "w-full min-w-0 overflow-hidden" : "w-full min-w-0 overflow-hidden opacity-25"}
      />
      {!hasPoints ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="rounded border border-slate-700/80 bg-slate-900/90 px-3 py-1 text-xs text-slate-400">
            {emptyLabel}
          </span>
        </div>
      ) : null}
    </div>
  );
}

function formatNum(v: number): string {
  if (Math.abs(v) >= 1000) return `${(v / 1000).toFixed(1)}k`;
  if (Math.abs(v) >= 10) return v.toFixed(0);
  if (Math.abs(v) >= 1) return v.toFixed(1);
  return v.toFixed(2);
}
