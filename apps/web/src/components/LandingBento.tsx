"use client";

import Link from "next/link";
import { useState, type MouseEvent, type ReactNode } from "react";

type FsmState = "ok" | "pending" | "firing" | "resolving";

const FSM_META = {
  ok: {
    label: "ok",
    tone: "border-[rgba(70,168,122,0.45)] bg-[rgba(70,168,122,0.12)] text-[#8fd4b2]",
    note: "Rule is inside threshold. Zero open incident rows.",
  },
  pending: {
    label: "pending",
    tone: "border-[rgba(212,155,66,0.45)] bg-[rgba(212,155,66,0.12)] text-[#edd09d]",
    note: "Breach detected. Waiting for forDurationSeconds before paging.",
  },
  firing: {
    label: "firing",
    tone: "border-[rgba(216,101,101,0.5)] bg-[rgba(216,101,101,0.14)] text-[#f0a5a5]",
    note: "One deduplicated incident opens and dispatches signed webhooks.",
  },
  resolving: {
    label: "resolving",
    tone: "border-[rgba(91,164,199,0.45)] bg-[rgba(91,164,199,0.14)] text-[#74b8d8]",
    note: "Metric recovered. Holds through resolve window to stop flapping.",
  },
} as const satisfies Record<FsmState, { label: string; tone: string; note: string }>;

const FSM_ORDER: ReadonlyArray<FsmState> = ["ok", "pending", "firing", "resolving"];

const REGIONS_PREVIEW = [
  { id: "us-east", ms: "34 ms", avail: "99.98%", ok: true },
  { id: "us-west", ms: "48 ms", avail: "99.94%", ok: true },
  { id: "eu-central", ms: "76 ms", avail: "98.90%", ok: false },
  { id: "ap-south", ms: "52 ms", avail: "99.82%", ok: true },
] as const;

const MCP_TRACE = [
  { tool: "get_workspace_status", arg: "{}", result: "overall: degraded" },
  { tool: "query_logs", arg: 'severity="error"', result: "2 redacted lines" },
  { tool: "create_silence", arg: "60m deploy", result: "audit source=mcp" },
] as const;

function SpotlightCard({
  className = "",
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  function onMove(e: MouseEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty("--mx", `${e.clientX - rect.left}px`);
    e.currentTarget.style.setProperty("--my", `${e.clientY - rect.top}px`);
  }

  return (
    <div onMouseMove={onMove} className={`sp-bento-card p-6 ${className}`}>
      {children}
    </div>
  );
}

export function LandingBento() {
  const [fsmState, setFsmState] = useState<FsmState>("firing");
  const activeFsm = FSM_META[fsmState];

  return (
    <div className="grid gap-4 lg:grid-cols-12">
      <SpotlightCard className="flex flex-col justify-between gap-6 lg:col-span-7">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-wider text-[var(--accent-strong)]">
            uPlot Canvas2D
          </p>
          <h3 className="mt-2 text-2xl font-medium tracking-[-0.02em] text-[var(--ink)]">
            Synchronized charts that stay calm when you click fast.
          </h3>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-[var(--ink-muted)]">
            Scope-gated SSE prevents cross-service spike bleed. Non-negative Y-scales anchor at
            zero so small jitter stops stretching across the full canvas.
          </p>
        </div>

        <div className="grid grid-cols-11 items-end gap-1.5 rounded-lg border border-[var(--hairline)] bg-[#090f17] p-4">
          {[14, 24, 48, 86, 100, 74, 42, 26, 18, 11, 6].map((pct, idx) => (
            <div key={idx} className="flex flex-col items-center gap-1.5">
              <div className="flex h-20 w-full items-end">
                <div
                  className={`w-full rounded-t ${
                    idx >= 7 ? "bg-[#d49b42]/80" : "bg-[#5ba4c7]/80"
                  }`}
                  style={{ height: `${pct}%` }}
                />
              </div>
              <span className="font-mono text-[9px] text-[var(--ink-faint)]">
                {["5ms", "10", "25", "50", "100", "250", "500", "1s", "2.5s", "5s", ">5s"][idx]}
              </span>
            </div>
          ))}
        </div>
      </SpotlightCard>

      <SpotlightCard className="flex flex-col justify-between gap-6 lg:col-span-5">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-wider text-[#8fd4b2]">
            Pre-storage redaction
          </p>
          <h3 className="mt-2 text-2xl font-medium tracking-[-0.02em] text-[var(--ink)]">
            Secrets get scrubbed before Loki writes a byte.
          </h3>
          <p className="mt-2 text-sm leading-relaxed text-[var(--ink-muted)]">
            Both the OTel Collector and Cloudflare Worker mask tokens, cookies, passwords, and API
            keys to <code className="text-[var(--ink)]">[REDACTED]</code>.
          </p>
        </div>

        <div className="space-y-2 rounded-lg border border-[var(--hairline)] bg-[#090f17] p-4 font-mono text-[11.5px]">
          <div className="flex items-center justify-between gap-2 rounded bg-[rgba(216,101,101,0.1)] px-2.5 py-1.5 text-[#f0a5a5]">
            <span className="truncate">&quot;authorization&quot;: &quot;Bearer eyJ...&quot;</span>
            <span className="shrink-0 text-[9px] uppercase">Dropped</span>
          </div>
          <div className="flex items-center justify-between gap-2 rounded bg-[rgba(70,168,122,0.12)] px-2.5 py-1.5 text-[#8fd4b2]">
            <span className="truncate">&quot;authorization&quot;: &quot;[REDACTED]&quot;</span>
            <span className="shrink-0 text-[9px] uppercase">Stored</span>
          </div>
        </div>
      </SpotlightCard>

      <SpotlightCard className="flex flex-col justify-between gap-5 lg:col-span-4">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-wider text-[var(--accent-strong)]">
            Edge cron probes
          </p>
          <h3 className="mt-2 text-lg font-medium text-[var(--ink)]">
            Minute-level checks with SSRF blocking.
          </h3>
          <p className="mt-1.5 text-sm leading-relaxed text-[var(--ink-muted)]">
            Blocks loopback, RFC1918, metadata, NAT64, 6to4, Teredo, and trailing-dot bypasses.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
          {REGIONS_PREVIEW.map((r) => (
            <div key={r.id} className="rounded-lg border border-[var(--hairline)] bg-[#090f17] p-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[var(--ink)]">{r.id}</span>
                <span
                  className={`h-1.5 w-1.5 rounded-full ${r.ok ? "bg-[var(--ok)]" : "bg-[var(--warn)]"}`}
                />
              </div>
              <p className="mt-1 text-[10px] text-[var(--ink-faint)]">
                {r.ms} · {r.avail}
              </p>
            </div>
          ))}
        </div>
      </SpotlightCard>

      <SpotlightCard className="flex flex-col justify-between gap-5 lg:col-span-4">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-wider text-[#edd09d]">
            Alert state machine
          </p>
          <h3 className="mt-2 text-lg font-medium text-[var(--ink)]">
            Hysteresis stops noisy flapping.
          </h3>
          <p className="mt-1.5 text-sm leading-relaxed text-[var(--ink-muted)]">
            Click a state below to see how incidents open, freeze on outages, and resolve cleanly.
          </p>
        </div>

        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {FSM_ORDER.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setFsmState(s)}
                className={`rounded-md border px-2 py-1 font-mono text-[10.5px] uppercase transition-colors ${
                  s === fsmState
                    ? FSM_META[s].tone
                    : "border-[var(--hairline)] bg-[#090f17] text-[var(--ink-faint)] hover:text-[var(--ink)]"
                }`}
              >
                {s}
              </button>
            ))}
          </div>
          <p className="rounded-lg border border-[var(--hairline)] bg-[#090f17] p-3 text-xs leading-relaxed text-[var(--ink-muted)]">
            {activeFsm.note}
          </p>
        </div>
      </SpotlightCard>

      <SpotlightCard className="flex flex-col justify-between gap-5 lg:col-span-4">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-wider text-[var(--accent-strong)]">
            Native MCP server
          </p>
          <h3 className="mt-2 text-lg font-medium text-[var(--ink)]">
            12 tools for AI triage from your editor.
          </h3>
          <p className="mt-1.5 text-sm leading-relaxed text-[var(--ink-muted)]">
            Remote <code className="text-[var(--ink)]">POST /api/mcp</code> plus a zero-dep stdio
            bridge in <code className="text-[var(--ink)]">packages/mcp</code>.
          </p>
        </div>

        <div className="space-y-1.5 rounded-lg border border-[var(--hairline)] bg-[#090f17] p-3 font-mono text-[10.5px]">
          {MCP_TRACE.map((row) => (
            <div key={row.tool} className="flex items-center justify-between gap-2">
              <span className="truncate text-[#74b8d8]">{row.tool}</span>
              <span className="shrink-0 text-[var(--ink-faint)]">{row.result}</span>
            </div>
          ))}
        </div>
      </SpotlightCard>

      <SpotlightCard className="flex flex-col justify-between gap-5 md:flex-row md:items-center lg:col-span-12">
        <div className="max-w-2xl">
          <p className="font-mono text-[11px] uppercase tracking-wider text-[#8fd4b2]">
            Zero-dep SDK and status pages
          </p>
          <h3 className="mt-1.5 text-xl font-medium text-[var(--ink)]">
            Ship structured logs with <code className="text-[#74b8d8]">@stratapulse/sdk</code> and
            share live uptime pages with zero PII.
          </h3>
          <p className="mt-1.5 text-sm text-[var(--ink-muted)]">
            Public status routes cache at the edge for 30 seconds and expose sparklines plus
            incident history without leaking probe or webhook URLs.
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap gap-3">
          <Link href="/status/demo" className="ts-button-secondary">
            View live status page
          </Link>
          <Link href="/docs#mcp" className="ts-button">
            Explore MCP docs
          </Link>
        </div>
      </SpotlightCard>
    </div>
  );
}
