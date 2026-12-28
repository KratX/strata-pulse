"use client";

import { useEffect, useState } from "react";
import type { PipelineHealth } from "@stratapulse/contracts";

interface PipelineDrawerProps {
  open: boolean;
  health: PipelineHealth | null;
  onClose: () => void;
}

function MetricRow({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="flex items-center justify-between rounded-lg border border-[var(--hairline)] bg-[var(--surface)] px-3.5 py-2.5">
      <span className="text-xs text-[var(--ink-muted)]">{label}</span>
      <span className={`font-mono text-xs font-medium ${warn ? "text-[#edd09d]" : "text-[var(--ink)]"}`}>
        {value}
      </span>
    </div>
  );
}

export function PipelineDrawer({ open, health, onClose }: PipelineDrawerProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const hasFaults = (health?.activeFaults.length ?? 0) > 0;

  useEffect(() => {
    if (!open || !hasFaults) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [open, hasFaults]);

  return (
    <div
      role="dialog"
      aria-modal={open}
      aria-hidden={!open}
      aria-label="Pipeline Health"
      data-open={open}
      className="sp-drawer-root fixed inset-0 z-50 flex justify-end"
    >
      <div
        className="sp-drawer-backdrop absolute inset-0 bg-black/60 backdrop-blur-[2px]"
        onClick={onClose}
      />
      <div
        className="sp-drawer-sheet relative flex h-full w-full max-w-md flex-col gap-4 border-l border-[var(--hairline-strong)] bg-[#090e15] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-800 pb-4">
          <div>
            <h2 className="text-base font-semibold text-white">Pipeline Health</h2>
            <p className="text-xs text-slate-400">Self-observability of the StrataPulse stack</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800"
          >
            Close
          </button>
        </div>

        {!health ? (
          <p className="text-xs text-slate-400">Waiting for pipeline health telemetry...</p>
        ) : (
          <div className="flex flex-col gap-2.5">
            <MetricRow
              label="Overall status"
              value={health.status === "healthy" ? "● HEALTHY" : "▲ DEGRADED"}
              warn={health.status !== "healthy"}
            />
            <MetricRow
              label="PostgreSQL 16"
              value={health.postgresReachable ? "● UP" : "▲ DOWN"}
              warn={!health.postgresReachable}
            />
            <MetricRow
              label="Prometheus"
              value={health.prometheusReachable ? "● UP" : "▲ DOWN"}
              warn={!health.prometheusReachable}
            />
            <MetricRow
              label="Grafana Loki"
              value={health.lokiReachable ? "● UP" : "▲ DOWN"}
              warn={!health.lokiReachable}
            />
            <MetricRow
              label="OTel dropped metrics"
              value={health.collectorDroppedMetrics !== null ? String(health.collectorDroppedMetrics) : "—"}
              warn={(health.collectorDroppedMetrics ?? 0) > 0}
            />
            <MetricRow
              label="OTel dropped logs"
              value={health.collectorDroppedLogs !== null ? String(health.collectorDroppedLogs) : "—"}
              warn={(health.collectorDroppedLogs ?? 0) > 0}
            />
            <MetricRow
              label="Prometheus scrape lag"
              value={health.scrapeLagSeconds !== null ? `${health.scrapeLagSeconds}s` : "—"}
              warn={(health.scrapeLagSeconds ?? 0) > 15}
            />
            <MetricRow label="Active SSE clients" value={String(health.activeSseClients)} />
            <MetricRow
              label="Alert evaluator tick"
              value={
                health.evaluatorLastTickMs !== null
                  ? `${health.evaluatorLastTickMs}ms (${health.evaluatorStatus ?? "ok"})`
                  : "—"
              }
              warn={health.evaluatorStatus === "eval_error"}
            />

            {health.activeFaults.length > 0 ? (
              <div className="mt-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3">
                <p className="text-xs font-semibold text-amber-200">Active Simulated Faults</p>
                <ul className="mt-1.5 space-y-1 font-mono text-[11px] text-amber-100">
                  {health.activeFaults.map((f) => {
                    const secLeft = Math.max(
                      0,
                      Math.round((new Date(f.expiresAt).getTime() - nowMs) / 1000)
                    );
                    return (
                      <li key={`${f.region}-${f.expiresAt}`}>
                        {f.region}: {f.mode} ({secLeft}s remaining)
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null}

            <p className="pt-2 text-[11px] text-slate-500">
              Last checked: {new Date(health.checkedAt).toLocaleTimeString()}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
