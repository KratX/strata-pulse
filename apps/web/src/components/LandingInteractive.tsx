"use client";

import { useEffect, useState } from "react";

export function RedactionComparison() {
  const [highlightSecrets, setHighlightSecrets] = useState(true);

  const rawLines = [
    { text: "{", key: "a" },
    { text: '  "service": "auth-service",', key: "b" },
    { text: '  "status": 429,', key: "c" },
    { text: '  "msg": "Rate limit hit on login",', key: "d" },
    { text: '  "authorization": "Bearer eyJhbGciOiJIUzI1Ni...",', key: "e", secret: true },
    { text: '  "password": "hunter2_example_value"', key: "f", secret: true },
    { text: "}", key: "g" },
  ];

  const storedLines = [
    { text: "{", key: "a" },
    { text: '  "service": "auth-service",', key: "b" },
    { text: '  "status": 429,', key: "c" },
    { text: '  "msg": "Rate limit hit on login",', key: "d" },
    { text: '  "authorization": "[REDACTED]",', key: "e", redacted: true },
    { text: '  "password": "[REDACTED]"', key: "f", redacted: true },
    { text: "}", key: "g" },
  ];

  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2">
        <div className="min-w-0 overflow-hidden rounded-xl border border-[var(--hairline)] bg-[#090f17]">
          <div className="flex items-center justify-between border-b border-[var(--hairline)] bg-[#0d1520] px-4 py-2.5 text-xs">
            <span className="flex items-center gap-2 font-medium text-[var(--ink)]">
              <span className="h-2 w-2 rounded-full bg-[var(--err)]" aria-hidden="true" />
              Incoming log payload
            </span>
            <span className="font-mono text-[11px] text-[var(--ink-faint)]">input.json</span>
          </div>
          <pre className="p-4 whitespace-pre-wrap break-words font-mono text-[12.5px] leading-6 text-[var(--ink-muted)]">
            {rawLines.map((line, idx) => (
              <div
                key={line.key}
                className={`-mx-2 flex gap-3 rounded px-2 transition-colors duration-300 ${
                  highlightSecrets && line.secret
                    ? "bg-[rgba(216,101,101,0.14)] text-[#f0a5a5]"
                    : "bg-transparent"
                }`}
              >
                <span className="w-4 shrink-0 select-none text-right text-[var(--ink-faint)]/60">
                  {idx + 1}
                </span>
                <span className="min-w-0 break-all sm:break-words">{line.text}</span>
              </div>
            ))}
          </pre>
        </div>

        <div className="min-w-0 overflow-hidden rounded-xl border border-[rgba(70,168,122,0.28)] bg-[#090f17]">
          <div className="flex items-center justify-between border-b border-[var(--hairline)] bg-[#0d1817] px-4 py-2.5 text-xs">
            <span className="flex items-center gap-2 font-medium text-[var(--ink)]">
              <span className="h-2 w-2 rounded-full bg-[var(--ok)]" aria-hidden="true" />
              Stored in Loki
            </span>
            <span className="font-mono text-[11px] text-[#8fd4b2]">scrubbed.json</span>
          </div>
          <pre className="p-4 whitespace-pre-wrap break-words font-mono text-[12.5px] leading-6 text-[var(--ink-muted)]">
            {storedLines.map((line, idx) => (
              <div
                key={line.key}
                className={`-mx-2 flex gap-3 rounded px-2 transition-colors duration-300 ${
                  highlightSecrets && line.redacted
                    ? "bg-[rgba(70,168,122,0.14)] text-[#8fd4b2]"
                    : "bg-transparent"
                }`}
              >
                <span className="w-4 shrink-0 select-none text-right text-[var(--ink-faint)]/60">
                  {idx + 1}
                </span>
                <span className="min-w-0 break-all sm:break-words">{line.text}</span>
              </div>
            ))}
          </pre>
        </div>
      </div>

      <button
        type="button"
        onClick={() => setHighlightSecrets((v) => !v)}
        className="text-sm font-medium text-[var(--accent-strong)] underline decoration-[var(--hairline-strong)] underline-offset-4 hover:text-white"
      >
        {highlightSecrets ? "Clear field highlight" : "Highlight changed fields"}
      </button>
    </div>
  );
}

const TIMEOUT_PRESETS = [200, 500, 1500, 3000] as const;

export function ProbeTimeoutSandbox() {
  const [timeoutMs, setTimeoutMs] = useState(200);
  const simulatedLatencyMs = 340;
  const passes = timeoutMs >= simulatedLatencyMs;

  return (
    <div className="sp-showcase-shell p-6 md:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-[var(--ink)]">
            Sample probe simulation{" "}
            <span className="ml-1 rounded bg-white/[0.06] px-2 py-0.5 font-mono text-xs text-[var(--accent-strong)]">
              https://example-site.app/
            </span>
          </p>
          <p className="mt-1.5 text-sm text-[var(--ink-muted)]">
            Simulated TLS handshake and HTTP response time is{" "}
            <strong className="font-mono text-[var(--ink)]">{simulatedLatencyMs} ms</strong>.
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {TIMEOUT_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => setTimeoutMs(preset)}
              className={`rounded-md border px-2.5 py-1 font-mono text-xs transition-colors ${
                timeoutMs === preset
                  ? "border-[var(--accent)] bg-[rgba(91,164,199,0.16)] text-[var(--ink)]"
                  : "border-[var(--hairline-strong)] bg-[#090f17] text-[var(--ink-muted)] hover:text-[var(--ink)]"
              }`}
            >
              {preset} ms
            </button>
          ))}
        </div>
      </div>

      <div className="mt-7">
        <div className="relative h-4 w-full overflow-hidden rounded-full border border-[var(--hairline)] bg-[#080d14]">
          <div
            className="h-full transition-all duration-200"
            style={{
              width: `${Math.min(100, (simulatedLatencyMs / 4000) * 100)}%`,
              backgroundColor: passes ? "var(--ok)" : "var(--err)",
            }}
          />
          <div
            className="absolute top-0 h-full w-0.5 bg-[var(--ink)] shadow-[0_0_10px_rgba(237,241,245,0.8)] transition-[left] duration-150 ease-out"
            style={{ left: `${Math.min(100, (timeoutMs / 4000) * 100)}%` }}
          />
        </div>
        <div className="mt-1.5 flex justify-between font-mono text-[10px] text-[var(--ink-faint)]">
          <span>0 ms</span>
          <span>1000 ms</span>
          <span>2000 ms</span>
          <span>3000 ms</span>
          <span>4000 ms</span>
        </div>

        <div
          className={`mt-4 inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 font-mono text-xs ${
            passes
              ? "border-[rgba(70,168,122,0.4)] bg-[rgba(70,168,122,0.1)] text-[#8fd4b2]"
              : "border-[rgba(216,101,101,0.45)] bg-[rgba(216,101,101,0.1)] text-[#f0a5a5]"
          }`}
        >
          <span className={`h-2 w-2 rounded-full ${passes ? "bg-[var(--ok)]" : "bg-[var(--err)]"}`} />
          <span>
            {passes
              ? `HTTP 200 OK in ${simulatedLatencyMs} ms (within ${timeoutMs} ms limit)`
              : `Aborted due to timeout at ${timeoutMs} ms (needs > ${simulatedLatencyMs} ms)`}
          </span>
        </div>
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-4 border-t border-[var(--hairline)] pt-5">
        <label htmlFor="probe-timeout-slider" className="text-sm text-[var(--ink)]">
          Timeout limit
        </label>
        <input
          id="probe-timeout-slider"
          type="range"
          min={150}
          max={4000}
          step={50}
          value={timeoutMs}
          onChange={(e) => setTimeoutMs(Number(e.target.value))}
          className="h-1.5 flex-1 cursor-pointer accent-[#5ba4c7]"
        />
        <span className="w-20 text-right font-mono text-sm text-[var(--ink)]">{timeoutMs} ms</span>
      </div>
    </div>
  );
}

interface TimelineStep {
  at: string;
  phase: string;
  title: string;
  detail: string;
  tone: "warn" | "err" | "ok";
}

const STEPS: ReadonlyArray<TimelineStep> = [
  {
    at: "0.0 s",
    phase: "Timeout",
    title: "Timeout injected on eu-central",
    detail:
      "The prober sends an HTTP GET to the eu-central target with a 1500 ms limit. The target stalls past the limit and the TCP check aborts.",
    tone: "warn",
  },
  {
    at: "5.0 s",
    phase: "Recorded",
    title: "Failure recorded in Prometheus and Loki",
    detail:
      "probe_success drops to 0 for eu-central and a structured JSON error log is scrubbed by the collector and written to Loki.",
    tone: "err",
  },
  {
    at: "15.0 s",
    phase: "Evaluated",
    title: "Alert rule evaluates fast 30 s window",
    detail:
      "The evaluator queries stratapulse:probe_availability:30s rather than a slow 5-minute trend rule, catching the outage on the next tick.",
    tone: "warn",
  },
  {
    at: "20.1 s",
    phase: "Incident",
    title: "One deduplicated incident opens",
    detail:
      "A PostgreSQL partial unique index prevents duplicate open rows. The incident banner appears live even if you paused the log tail.",
    tone: "err",
  },
  {
    at: "50.0 s",
    phase: "Recovery",
    title: "Recovery waits for hysteresis",
    detail:
      "After the target returns HTTP 200, the rule holds in resolving state for 30 seconds before closing the incident to avoid flapping.",
    tone: "ok",
  },
];

const TONE_BADGE = {
  warn: "border-[rgba(212,155,66,0.45)] bg-[rgba(212,155,66,0.12)] text-[#edd09d]",
  err: "border-[rgba(216,101,101,0.45)] bg-[rgba(216,101,101,0.12)] text-[#f0a5a5]",
  ok: "border-[rgba(70,168,122,0.45)] bg-[rgba(70,168,122,0.12)] text-[#8fd4b2]",
} as const;

export function IncidentTimeline() {
  const [active, setActive] = useState(0);
  const [playing, setPlaying] = useState(false);
  const current = STEPS[active] ?? STEPS[0]!;
  const progressPct = (active / Math.max(1, STEPS.length - 1)) * 100;

  useEffect(() => {
    if (!playing) return;
    if (active >= STEPS.length - 1) {
      setPlaying(false);
      return;
    }
    const id = window.setTimeout(() => {
      setActive((prev) => Math.min(STEPS.length - 1, prev + 1));
    }, 1800);
    return () => window.clearTimeout(id);
  }, [playing, active]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Incident timeline">
          {STEPS.map((step, idx) => (
            <button
              key={step.at}
              type="button"
              role="tab"
              aria-selected={idx === active}
              onClick={() => {
                setPlaying(false);
                setActive(idx);
              }}
              className={`rounded-full px-3.5 py-1.5 text-xs transition-colors ${
                idx === active
                  ? "bg-[var(--ink)] font-medium text-[var(--paper)]"
                  : "border border-[var(--hairline)] bg-[var(--surface)] text-[var(--ink-muted)] hover:text-[var(--ink)]"
              }`}
            >
              <span className="font-mono">{step.at}</span>
              <span className="ml-1.5 hidden sm:inline">{step.phase}</span>
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => {
            if (!playing && active >= STEPS.length - 1) setActive(0);
            setPlaying((p) => !p);
          }}
          className="rounded-full border border-[var(--hairline-strong)] bg-[var(--surface)] px-3.5 py-1.5 font-mono text-xs text-[var(--ink)] hover:bg-[var(--surface-raised)]"
        >
          {playing ? "Pause" : active >= STEPS.length - 1 ? "Replay" : "Play sequence"}
        </button>
      </div>

      <div className="h-1 w-full overflow-hidden rounded-full bg-white/[0.06]">
        <div
          className="h-full rounded-full bg-gradient-to-r from-[#5ba4c7] via-[#d49b42] to-[#46a87a] transition-[width] duration-500 ease-out"
          style={{ width: `${Math.max(8, progressPct)}%` }}
        />
      </div>

      <div
        key={current.at}
        className="sp-panel-open sp-showcase-shell p-6 md:p-8"
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="font-mono text-sm text-[var(--accent-strong)]">{current.at}</span>
          <span className={`rounded border px-2 py-0.5 font-mono text-[10px] uppercase ${TONE_BADGE[current.tone]}`}>
            {current.phase}
          </span>
        </div>
        <h3 className="mt-3 text-xl font-medium text-[var(--ink)]">{current.title}</h3>
        <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-[var(--ink-muted)]">
          {current.detail}
        </p>
      </div>
    </div>
  );
}

type SnippetLang = "sdk" | "mcp" | "node" | "curl" | "python";

const SNIPPETS = {
  sdk: {
    label: "SDK",
    code: `import { createPulse } from "@stratapulse/sdk";

const pulse = createPulse({
  apiKey: process.env.STRATAPULSE_API_KEY!, // sp_live_...
  endpoint: "https://strata-pulse-mu.vercel.app",
  service: "checkout-api",
  environment: "prod",
  region: "us-east",
});

await pulse.info("Order processed", { status: 200, duration_ms: 42 });

// Log slow (>=1500 ms) or failing (4xx/5xx) outbound HTTP calls
const trackedFetch = pulse.wrapFetch(fetch);
await trackedFetch("https://api.example.com/health");`,
  },
  mcp: {
    label: "MCP",
    code: `{
  "mcpServers": {
    "stratapulse": {
      "url": "https://stratapulse-api.kartikrawat9.workers.dev/api/mcp",
      "headers": {
        "Authorization": "Bearer sp_live_YOUR_KEY"
      }
    }
  }
}`,
  },
  node: {
    label: "Node.js",
    code: `await fetch("https://strata-pulse-mu.vercel.app/api/ingest/logs", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    Authorization: "Bearer sp_live_YOUR_KEY",
  },
  body: JSON.stringify({
    resourceLogs: [{
      resource: { attributes: [{ key: "service.name", value: { stringValue: "my-site" } }] },
      scopeLogs: [{ logRecords: [{
        timeUnixNano: String(BigInt(Date.now()) * 1_000_000n),
        severityText: "error",
        body: { stringValue: JSON.stringify({ msg: "Checkout failed", status: 500 }) },
        attributes: [
          { key: "service", value: { stringValue: "my-site" } },
          { key: "environment", value: { stringValue: "prod" } },
          { key: "region", value: { stringValue: "us-east" } },
          { key: "severity", value: { stringValue: "error" } }
        ]
      }]}]
    }]
  })
});`,
  },
  curl: {
    label: "curl",
    code: `curl -X POST "https://strata-pulse-mu.vercel.app/api/ingest/logs" \\
  -H "Authorization: Bearer sp_live_YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "resourceLogs": [{
      "resource": { "attributes": [{ "key": "service.name", "value": { "stringValue": "my-site" } }] },
      "scopeLogs": [{ "logRecords": [{
        "timeUnixNano": "'"$(date +%s)"'000000000",
        "severityText": "info",
        "body": { "stringValue": "{\\"msg\\":\\"Service started\\",\\"status\\":200}" },
        "attributes": [
          { "key": "service", "value": { "stringValue": "my-site" } },
          { "key": "environment", "value": { "stringValue": "prod" } },
          { "key": "region", "value": { "stringValue": "us-east" } },
          { "key": "severity", "value": { "stringValue": "info" } }
        ]
      }]}]
    }]
  }'`,
  },
  python: {
    label: "Python",
    code: `import json, time, requests

requests.post(
    "https://strata-pulse-mu.vercel.app/api/ingest/logs",
    headers={"Authorization": "Bearer sp_live_YOUR_KEY"},
    json={
        "resourceLogs": [{
            "resource": {"attributes": [{"key": "service.name", "value": {"stringValue": "my-site"}}]},
            "scopeLogs": [{ "logRecords": [{
                "timeUnixNano": str(int(time.time() * 1e9)),
                "severityText": "info",
                "body": {"stringValue": json.dumps({"msg": "Order paid", "status": 200})},
                "attributes": [
                    {"key": "service", "value": {"stringValue": "my-site"}},
                    {"key": "environment", "value": {"stringValue": "prod"}},
                    {"key": "region", "value": {"stringValue": "us-east"}},
                    {"key": "severity", "value": {"stringValue": "info"}},
                ],
            }]}]
        }]
    },
    timeout=3,
)`,
  },
} as const satisfies Record<SnippetLang, { label: string; code: string }>;

const SNIPPET_ORDER: ReadonlyArray<SnippetLang> = ["sdk", "mcp", "node", "curl", "python"];

export function LandingIngestSnippet() {
  const [lang, setLang] = useState<SnippetLang>("sdk");
  const [copied, setCopied] = useState(false);

  async function copy() {
    await navigator.clipboard.writeText(SNIPPETS[lang].code);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }

  return (
    <div className="sp-showcase-shell overflow-hidden bg-[#080d14]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--hairline)] bg-[#0b1118] px-4 py-2.5">
        <div className="flex flex-wrap gap-1.5">
          {SNIPPET_ORDER.map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setLang(key)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                lang === key
                  ? "bg-white/12 text-[var(--ink)]"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
              }`}
            >
              {SNIPPETS[key].label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => void copy()}
          className="rounded-md border border-[var(--hairline-strong)] bg-[var(--surface)] px-3 py-1 text-xs text-[var(--ink)] hover:bg-[var(--surface-raised)]"
        >
          {copied ? "Copied" : "Copy snippet"}
        </button>
      </div>
      <pre
        key={lang}
        className="sp-panel-open whitespace-pre-wrap break-all p-5 font-mono text-[12.5px] leading-6 text-[#c7dae6] sm:break-words"
      >
        {SNIPPETS[lang].code}
      </pre>
    </div>
  );
}
