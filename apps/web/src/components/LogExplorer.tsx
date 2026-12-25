"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { LogEntry, Severity } from "@stratapulse/contracts";

interface LogExplorerProps {
  logs: LogEntry[];
  paused: boolean;
  newWhilePaused: number;
  droppedCount: number;
  lokiUnavailable: boolean;
  search: string;
  severityFilter: Severity | "";
  drilldownBanner: string | null;
  nextCursor?: string | null;
  loadingMore?: boolean;
  onSearchChange: (q: string) => void;
  onSeverityChange: (s: Severity | "") => void;
  onFilterService?: (slug: string) => void;
  onFilterRegion?: (region: LogEntry["region"]) => void;
  onLoadMore?: () => void;
  onResumeLive: () => void;
  onTogglePause: () => void;
}

function downloadFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function csvCell(v: unknown): string {
  const s = String(v ?? "");
  return `"${s.replace(/"/g, '""')}"`;
}

const SEV_STYLES: Record<Severity, string> = {
  debug: "bg-slate-800 text-slate-400 border-slate-700",
  info: "bg-sky-500/10 text-sky-300 border-sky-500/30",
  warn: "bg-amber-500/10 text-amber-300 border-amber-500/30",
  error: "bg-rose-500/10 text-rose-300 border-rose-500/30",
};

/** Renders plain text with highlighted matches as React nodes (never dangerouslySetInnerHTML). */
function HighlightedText({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  if (!q) return <>{text}</>;
  const lower = text.toLowerCase();
  const qLower = q.toLowerCase();
  const idx = lower.indexOf(qLower);
  if (idx === -1) return <>{text}</>;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="rounded bg-amber-400/30 px-0.5 text-amber-100">
        {text.slice(idx, idx + q.length)}
      </mark>
      {text.slice(idx + q.length)}
    </>
  );
}

export function LogExplorer({
  logs,
  paused,
  newWhilePaused,
  droppedCount,
  lokiUnavailable,
  search,
  severityFilter,
  drilldownBanner,
  nextCursor,
  loadingMore,
  onSearchChange,
  onSeverityChange,
  onFilterService,
  onFilterRegion,
  onLoadMore,
  onResumeLive,
  onTogglePause,
}: LogExplorerProps) {
  const [selected, setSelected] = useState<LogEntry | null>(null);
  const [copiedJson, setCopiedJson] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Keyboard shortcuts: "/" focuses search, "Esc" closes detail drawer
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT";
      if (e.key === "/" && !isInput) {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === "Escape" && selected) {
        setSelected(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((l) => {
      if (severityFilter && l.severity !== severityFilter) return false;
      if (!q) return true;
      return (
        l.msg.toLowerCase().includes(q) ||
        l.service.toLowerCase().includes(q) ||
        l.region.toLowerCase().includes(q) ||
        (l.request_id?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [logs, search, severityFilter]);

  return (
    <section className="sp-card flex min-w-0 flex-col overflow-hidden">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--hairline)] px-4 py-3">
        <div className="flex items-center gap-2.5">
          <h2 className="text-sm font-medium text-[var(--ink)]">Structured logs</h2>
          <span className="font-mono text-xs text-[var(--ink-faint)]">
            {filtered.length} rows
          </span>
          {paused ? (
            <span className="text-xs font-medium text-[#edd09d]">
              · Paused{newWhilePaused > 0 ? ` (${newWhilePaused} new)` : ""}
            </span>
          ) : (
            <span className="text-xs text-[#8fd4b2]">· Live</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={searchInputRef}
            type="search"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Filter logs (press /)..."
            aria-label="Filter logs"
            className="sp-input w-full sm:w-52"
          />
          <select
            value={severityFilter}
            onChange={(e) => onSeverityChange(e.target.value as Severity | "")}
            aria-label="Severity filter"
            className="sp-input"
          >
            <option value="">All severities</option>
            <option value="error">ERROR</option>
            <option value="warn">WARN</option>
            <option value="info">INFO</option>
            <option value="debug">DEBUG</option>
          </select>
          <button
            type="button"
            onClick={paused ? onResumeLive : onTogglePause}
            className="sp-btn-secondary"
          >
            {paused ? "Resume live" : "Pause tail"}
          </button>
          {filtered.length > 0 ? (
            <>
              <button
                type="button"
                onClick={() =>
                  downloadFile(
                    `stratapulse-logs-${Date.now()}.json`,
                    JSON.stringify(filtered, null, 2),
                    "application/json"
                  )
                }
                className="sp-btn-secondary"
              >
                JSON
              </button>
              <button
                type="button"
                onClick={() => {
                  const header = "ts,severity,service,region,duration_ms,status,msg";
                  const rows = filtered.map((l) =>
                    [l.ts, l.severity, l.service, l.region, l.duration_ms ?? "", l.status ?? "", l.msg]
                      .map(csvCell)
                      .join(",")
                  );
                  downloadFile(
                    `stratapulse-logs-${Date.now()}.csv`,
                    [header, ...rows].join("\n"),
                    "text/csv"
                  );
                }}
                className="sp-btn-secondary"
              >
                CSV
              </button>
            </>
          ) : null}
        </div>
      </div>

      {drilldownBanner ? (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-sky-500/30 bg-sky-500/10 px-4 py-2 text-xs text-sky-200">
          <span className="min-w-0 break-words">{drilldownBanner}</span>
          <button
            type="button"
            onClick={onResumeLive}
            className="rounded border border-sky-400/50 bg-sky-500/20 px-2 py-0.5 font-medium text-sky-100 hover:bg-sky-500/30"
          >
            Resume live
          </button>
        </div>
      ) : null}

      {droppedCount > 0 ? (
        <div className="border-b border-amber-500/30 bg-amber-500/10 px-4 py-1.5 text-xs text-amber-200">
          ⚠ {droppedCount} log lines dropped (bounded 500-line slow-consumer ring buffer)
        </div>
      ) : null}

      {lokiUnavailable ? (
        <div className="px-4 py-8 text-center text-xs text-amber-300">
          ▲ Log store unavailable — metrics and incidents remain unaffected.
        </div>
      ) : filtered.length === 0 ? (
        <div className="px-4 py-8 text-center text-xs text-slate-500">
          No log events match the current filters.
        </div>
      ) : (
        <div className="max-h-72 min-w-0 overflow-y-auto overflow-x-hidden font-mono text-xs">
          <table className="w-full table-fixed border-collapse text-left">
            <thead className="sticky top-0 bg-slate-900/95 text-[10px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="w-20 px-2.5 py-2 sm:w-24 sm:px-3">Time</th>
                <th className="w-14 px-1.5 py-2 sm:w-16 sm:px-2">Sev</th>
                <th className="hidden w-28 px-2 py-2 sm:table-cell md:w-32">Service</th>
                <th className="hidden w-24 px-2 py-2 md:table-cell">Region</th>
                <th className="px-2.5 py-2 sm:px-3">Message</th>
                <th className="w-14 px-2 py-2 text-right sm:w-16 sm:px-3">Lat</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {filtered.map((entry) => (
                <tr
                  key={`${entry.event_id}-${entry.ts_ns}`}
                  onClick={() => setSelected(entry)}
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") setSelected(entry);
                  }}
                  className="cursor-pointer hover:bg-slate-800/50 focus:bg-slate-800/60 focus:outline-none"
                >
                  <td className="truncate whitespace-nowrap px-2.5 py-1.5 text-slate-400 sm:px-3">
                    {entry.ts.slice(11, 23)}
                  </td>
                  <td className="overflow-hidden px-1.5 py-1.5 sm:px-2">
                    <span
                      className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${SEV_STYLES[entry.severity]}`}
                    >
                      {entry.severity}
                    </span>
                  </td>
                  <td className="hidden truncate px-2 py-1.5 text-sky-300 sm:table-cell" title={entry.service}>
                    {entry.service}
                  </td>
                  <td className="hidden truncate whitespace-nowrap px-2 py-1.5 text-slate-400 md:table-cell">
                    {entry.region}
                  </td>
                  <td className="truncate px-2.5 py-1.5 text-slate-200 sm:px-3">
                    <HighlightedText text={entry.msg} query={search} />
                  </td>
                  <td className="truncate whitespace-nowrap px-2 py-1.5 text-right text-slate-400 sm:px-3">
                    {entry.duration_ms !== undefined ? `${entry.duration_ms}ms` : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {nextCursor && onLoadMore ? (
            <div className="flex justify-center border-t border-[var(--hairline)] py-2.5">
              <button
                type="button"
                disabled={loadingMore}
                onClick={onLoadMore}
                className="sp-btn-secondary disabled:opacity-50"
              >
                {loadingMore ? "Loading..." : "Load older logs"}
              </button>
            </div>
          ) : null}
        </div>
      )}

      <div
        role="dialog"
        aria-modal={Boolean(selected)}
        aria-hidden={!selected}
        aria-label="Structured log detail"
        data-open={Boolean(selected)}
        className="sp-drawer-root fixed inset-0 z-50 flex justify-end"
      >
        <div
          className="sp-drawer-backdrop absolute inset-0 bg-black/60 backdrop-blur-[2px]"
          onClick={() => setSelected(null)}
        />
        <div
          className="sp-drawer-sheet relative flex h-full w-full max-w-lg flex-col overflow-x-hidden border-l border-[var(--hairline-strong)] bg-[#090e15] p-6 shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between border-b border-slate-800 pb-4">
            <div>
              <h3 className="text-sm font-semibold text-white">Structured Log Detail</h3>
              <p className="font-mono text-xs text-slate-400">{selected?.event_id ?? ""}</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  if (!selected) return;
                  void navigator.clipboard.writeText(JSON.stringify(selected, null, 2));
                  setCopiedJson(true);
                  window.setTimeout(() => setCopiedJson(false), 1600);
                }}
                className="sp-btn-secondary !px-2.5 !py-1 !text-xs"
              >
                {copiedJson ? "Copied" : "Copy JSON"}
              </button>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="rounded border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800"
              >
                Close (Esc)
              </button>
            </div>
          </div>
          {selected ? (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {onFilterService ? (
                <button
                  type="button"
                  onClick={() => {
                    onFilterService(selected.service);
                    setSelected(null);
                  }}
                  className="rounded border border-[var(--hairline-strong)] bg-[var(--surface)] px-2 py-0.5 font-mono text-[11px] text-[var(--accent-strong)] hover:bg-[var(--surface-raised)]"
                >
                  Filter service: {selected.service}
                </button>
              ) : null}
              {onFilterRegion ? (
                <button
                  type="button"
                  onClick={() => {
                    onFilterRegion(selected.region);
                    setSelected(null);
                  }}
                  className="rounded border border-[var(--hairline-strong)] bg-[var(--surface)] px-2 py-0.5 font-mono text-[11px] text-[var(--ink-muted)] hover:bg-[var(--surface-raised)]"
                >
                  Filter region: {selected.region}
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  onSeverityChange(selected.severity);
                  setSelected(null);
                }}
                className="rounded border border-[var(--hairline-strong)] bg-[var(--surface)] px-2 py-0.5 font-mono text-[11px] text-[var(--ink-muted)] hover:bg-[var(--surface-raised)]"
              >
                Filter severity: {selected.severity}
              </button>
            </div>
          ) : null}
          <pre className="mt-4 flex-1 overflow-y-auto overflow-x-hidden whitespace-pre-wrap break-all rounded-lg border border-slate-800 bg-slate-900 p-4 font-mono text-xs text-emerald-200 sm:break-words">
            {selected ? JSON.stringify(selected, null, 2) : ""}
          </pre>
          <p className="mt-3 text-[11px] text-slate-500">
            Rendered safely as plain text. Sensitive headers/tokens are redacted before storage.
          </p>
        </div>
      </div>
    </section>
  );
}
