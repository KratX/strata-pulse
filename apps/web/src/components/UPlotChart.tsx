"use client";

import { memo, useEffect, useRef, useState } from "react";
import uPlot from "uplot";

export interface UPlotSeriesConfig {
  label: string;
  stroke: string;
  fill?: string;
  width?: number;
  dash?: number[];
  scale?: "y" | "y1";
  unit?: string;
}

interface UPlotChartProps {
  /** AlignedData: [timestampsSec[], series1[], series2[], ...] */
  data: uPlot.AlignedData;
  series: UPlotSeriesConfig[];
  height?: number;
  yUnit?: string;
  y1Unit?: string;
  emptyLabel?: string;
  syncKey?: string;
  /** Changing this key resets any manual zoom so the new filter scope fits cleanly. */
  scopeKey?: string;
  /** Optional smooth loading dim while switching filters. */
  loading?: boolean;
  /** Optional shared reset counter so resetting zoom resets synced charts together. */
  resetZoomVersion?: number;
  onResetZoom?: () => void;
}

/**
 * Lightweight Canvas2D uPlot wrapper that updates via requestAnimationFrame
 * without destroying/recreating the canvas or triggering full React tree work.
 */
export const UPlotChart = memo(function UPlotChart({
  data,
  series,
  height = 200,
  yUnit = "",
  y1Unit = "",
  emptyLabel = "No data in selected window",
  syncKey,
  scopeKey,
  loading = false,
  resetZoomVersion,
  onResetZoom,
}: UPlotChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const plotRef = useRef<uPlot | null>(null);
  const rafRef = useRef<number | null>(null);
  const latestDataRef = useRef<uPlot.AlignedData>(data);
  const zoomedRef = useRef(false);
  const prevScopeRef = useRef(scopeKey);
  const [isZoomed, setIsZoomed] = useState(false);

  const hasPoints = Array.isArray(data[0]) && data[0].length > 0;
  const hasY1 = series.some((s) => s.scale === "y1");

  // Reset zoom automatically whenever the active filter scope (env/range/region/service) changes
  useEffect(() => {
    if (prevScopeRef.current === scopeKey) return;
    prevScopeRef.current = scopeKey;
    zoomedRef.current = false;
    setIsZoomed(false);
    if (plotRef.current) {
      plotRef.current.setData(latestDataRef.current, true);
    }
  }, [scopeKey]);

  // Reset zoom when a synced sibling chart triggers a shared reset
  useEffect(() => {
    if (resetZoomVersion === undefined) return;
    zoomedRef.current = false;
    setIsZoomed(false);
    if (plotRef.current) {
      plotRef.current.setData(latestDataRef.current, true);
    }
  }, [resetZoomVersion]);

  useEffect(() => {
    latestDataRef.current = data;
    if (!plotRef.current) return;
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      if (plotRef.current) {
        // Preserve manual X-zoom during live ticks within the same scope.
        plotRef.current.setData(latestDataRef.current, !zoomedRef.current);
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
      hooks: {
        setSelect: [
          (u) => {
            if (u.select.width > 4) {
              zoomedRef.current = true;
              setIsZoomed(true);
            }
          },
        ],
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
            if (max <= 0) {
              return [0, 10];
            }
            // Anchor non-negative telemetry at 0 with subtle headroom so small fluctuations
            // do not stretch vertically across the entire canvas when switching services.
            const lo = min >= 0 ? 0 : min * 1.1;
            const hi = Math.max(lo + 1, max * 1.12);
            return [lo, hi];
          },
        },
        ...(hasY1
          ? {
              y1: {
                range: (_u: uPlot, min: number | null, max: number | null) => {
                  if (min == null || max == null || !Number.isFinite(min) || !Number.isFinite(max)) {
                    return [0, 5] as [number, number];
                  }
                  if (min === max) {
                    return [0, Math.max(1, max * 2)] as [number, number];
                  }
                  return [0, max * 1.15] as [number, number];
                },
              },
            }
          : {}),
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
        ...(hasY1
          ? [
              {
                scale: "y1",
                side: 1 as const,
                stroke: "#fb7185",
                size: 46,
                grid: { show: false },
                ticks: { stroke: "rgba(251,113,133,0.25)" },
                font: "10px ui-monospace, monospace",
                values: (_u: uPlot, vals: Array<number | null>) =>
                  vals.map((v) => (v == null ? "" : `${formatNum(v)}${y1Unit}`)),
              },
            ]
          : []),
      ],
      series: [
        { label: "Time" },
        ...series.map((s) => ({
          label: s.label,
          stroke: s.stroke,
          fill: s.fill,
          width: s.width ?? 2,
          dash: s.dash,
          scale: s.scale ?? "y",
          value: (_u: uPlot, v: number | null) =>
            v == null ? "—" : `${formatNum(v)}${s.unit ?? (s.scale === "y1" ? y1Unit : yUnit)}`,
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
  }, [height, yUnit, y1Unit, hasY1, series, syncKey]);

  function resetZoom() {
    zoomedRef.current = false;
    setIsZoomed(false);
    plotRef.current?.setData(latestDataRef.current, true);
    onResetZoom?.();
  }

  return (
    <div className="relative w-full min-w-0 overflow-hidden">
      {isZoomed ? (
        <button
          type="button"
          onClick={resetZoom}
          className="absolute right-2 top-1 z-10 rounded border border-[var(--hairline-strong)] bg-[var(--surface-raised)]/95 px-2 py-0.5 font-mono text-[10px] text-[var(--ink-muted)] hover:text-[var(--ink)]"
        >
          Reset zoom
        </button>
      ) : null}
      <div
        ref={containerRef}
        onDoubleClick={resetZoom}
        className={`w-full min-w-0 overflow-hidden transition-opacity duration-200 ${
          !hasPoints ? "opacity-25" : loading ? "opacity-60" : "opacity-100"
        }`}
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
});

function formatNum(v: number): string {
  if (Math.abs(v) >= 1000) return `${(v / 1000).toFixed(1)}k`;
  if (Math.abs(v) >= 10) return v.toFixed(0);
  if (Math.abs(v) >= 1) return v.toFixed(1);
  return v.toFixed(2);
}
