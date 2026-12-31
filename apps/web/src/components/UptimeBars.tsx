"use client";

import { memo } from "react";
import type { ProbeHistoryPoint } from "@stratapulse/contracts";

interface UptimeBarsProps {
  history?: ProbeHistoryPoint[];
  slots?: number;
  heightClass?: string;
}

/**
 * Compact uptime sparkline showing the most recent HTTP probe checks (oldest -> newest).
 */
export const UptimeBars = memo(function UptimeBars({ history = [], slots = 24, heightClass = "h-4" }: UptimeBarsProps) {
  const recent = history.slice(-slots);
  const padCount = Math.max(0, slots - recent.length);

  return (
    <div className={`flex w-full min-w-0 items-end gap-[2px] ${heightClass}`} aria-label="Recent probe checks">
      {Array.from({ length: padCount }).map((_, idx) => (
        <span
          key={`empty-${idx}`}
          className="h-full min-w-0 flex-1 rounded-[1.5px] bg-white/[0.06]"
          title="No check recorded yet"
        />
      ))}
      {recent.map((pt, idx) => {
        const when = new Date(pt.checkedAt).toLocaleTimeString();
        const label = `${pt.ok ? "UP" : "DOWN"} · HTTP ${pt.statusCode || "ERR"} · ${pt.durationMs}ms${pt.region ? ` · ${pt.region}` : ""} (${when})`;
        return (
          <span
            key={`${pt.checkedAt}-${idx}`}
            title={label}
            className={`h-full min-w-0 flex-1 rounded-[1.5px] transition-opacity hover:opacity-80 ${
              pt.ok ? "bg-[var(--ok)]/85" : "bg-[var(--err)]/90"
            }`}
          />
        );
      })}
    </div>
  );
});
