"use client";

import { useState } from "react";

/* ── Section 2: Matched Input / Output Secret Redaction ───────────────────── */

export function RedactionComparison() {
  const [highlightSecrets, setHighlightSecrets] = useState(true);

  const rawLines = [
    { text: '{', key: "a" },
    { text: '  "service": "auth-service",', key: "b" },
    { text: '  "status": 429,', key: "c" },
    { text: '  "msg": "Rate limit hit on login",', key: "d" },
    { text: '  "authorization": "Bearer eyJhbGciOiJIUzI1Ni...",', key: "e", secret: true },
    { text: '  "password": "hunter2_example_value"', key: "f", secret: true },
    { text: '}', key: "g" },
  ];

  const storedLines = [
    { text: '{', key: "a" },
    { text: '  "service": "auth-service",', key: "b" },
    { text: '  "status": 429,', key: "c" },
    { text: '  "msg": "Rate limit hit on login",', key: "d" },
    { text: '  "authorization": "[REDACTED]",', key: "e", redacted: true },
    { text: '  "password": "[REDACTED]"', key: "f", redacted: true },
    { text: '}', key: "g" },
  ];

  return (
    <div className="space-y-5">
      <div className="grid gap-4 md:grid-cols-2">
        <div className="min-w-0 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-5">
          <div className="flex items-center justify-between border-b border-[var(--hairline)] pb-3 text-sm">
            <span className="font-medium text-[var(--ink)]">Incoming log payload</span>
            <span className="text-xs text-[var(--ink-faint)]">Sample input</span>
          </div>
          <pre className="mt-4 whitespace-pre-wrap break-words font-mono text-[13px] leading-6 text-[var(--ink-muted)]">
            {rawLines.map((line) => (
              <div
                key={line.key}
                className={`-mx-2 rounded px-2 transition-colors duration-300 ${
                  highlightSecrets && line.secret
                    ? "bg-[rgba(216,101,101,0.14)] text-[#f0a5a5]"
                    : "bg-transparent"
                }`}
              >
                {line.text}
              </div>
            ))}
          </pre>
        </div>

        <div className="min-w-0 rounded-xl border border-[var(--hairline)] bg-[var(--surface-raised)] p-5">
          <div className="flex items-center justify-between border-b border-[var(--hairline)] pb-3 text-sm">
            <span className="font-medium text-[var(--ink)]">Stored in Loki</span>
            <span className="text-xs text-[var(--ok)]">After collector pass</span>
          </div>
          <pre className="mt-4 whitespace-pre-wrap break-words font-mono text-[13px] leading-6 text-[var(--ink-muted)]">
            {storedLines.map((line) => (
              <div
                key={line.key}
                className={`-mx-2 rounded px-2 transition-colors duration-300 ${
                  highlightSecrets && line.redacted
                    ? "bg-[rgba(70,168,122,0.14)] text-[#8fd4b2]"
                    : "bg-transparent"
                }`}
              >
                {line.text}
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

/* ── Section 3: Interactive Sample Probe Timeout Editor ───────────────────── */

export function ProbeTimeoutSandbox() {
  const [timeoutMs, setTimeoutMs] = useState(200);
  const simulatedLatencyMs = 340;
  const passes = timeoutMs >= simulatedLatencyMs;

  return (
    <div className="rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-6 md:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-[var(--ink)]">
            Sample probe simulation: <span className="font-mono text-[var(--ink-muted)]">https://example-site.app/</span>
          </p>
          <p className="mt-1 text-sm text-[var(--ink-muted)]">
            Simulated HTTPS TLS handshake and response time: <strong>{simulatedLatencyMs} ms</strong>
          </p>
        </div>
        <button
          type="button"
          onClick={() => setTimeoutMs(3000)}
          className="rounded-md border border-[var(--hairline-strong)] px-3 py-1.5 text-sm text-[var(--ink)] hover:bg-white/5"
        >
          Reset to 3000 ms
        </button>
      </div>

      <div className="mt-6">
        <div className="relative h-3 w-full overflow-hidden rounded-full bg-[#090e15]">
          {/* Response latency bar */}
          <div
            className="h-full transition-all duration-200"
            style={{
              width: `${Math.min(100, (simulatedLatencyMs / 4000) * 100)}%`,
              backgroundColor: passes ? "var(--ok)" : "var(--err)",
            }}
          />
          {/* Timeout marker */}
          <div
            className="absolute top-0 h-full w-0.5 bg-[var(--ink)] transition-[left] duration-150 ease-out"
            style={{ left: `${Math.min(100, (timeoutMs / 4000) * 100)}%` }}
          />
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm">
          <span className={passes ? "font-medium text-[#8fd4b2]" : "font-medium text-[#f0a5a5]"}>
            {passes
              ? `Result: HTTP 200 OK in ${simulatedLatencyMs} ms (within ${timeoutMs} ms limit)`
              : `Result: Aborted due to timeout at ${timeoutMs} ms (needs > ${simulatedLatencyMs} ms)`}
          </span>
        </div>
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-4 border-t border-[var(--hairline)] pt-5">
        <label htmlFor="probe-timeout-slider" className="text-sm text-[var(--ink)]">
          Timeout (ms)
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

/* ── Section 5: Interactive Incident Timeline ─────────────────────────────── */

const STEPS = [
  {
    at: "0.0 s",
    title: "Timeout injected on eu-central",
    detail:
      "The prober sends an HTTP GET to the eu-central target with a 1500 ms limit. The target stalls past the limit and the TCP check aborts.",
  },
  {
    at: "5.0 s",
    title: "Failure recorded in Prometheus and Loki",
    detail:
      "probe_success drops to 0 for eu-central and a structured JSON error log is scrubbed by the collector and written to Loki.",
  },
  {
    at: "15.0 s",
    title: "Alert rule evaluates fast 30 s window",
    detail:
      "The evaluator queries stratapulse:probe_availability:30s rather than a slow 5-minute trend rule, catching the outage on the next tick.",
  },
  {
    at: "20.1 s",
    title: "One deduplicated incident opens",
    detail:
      "A PostgreSQL partial unique index prevents duplicate open rows. The incident banner appears live even if you paused the log tail.",
  },
  {
    at: "50.0 s",
    title: "Recovery waits for hysteresis",
    detail:
      "After the target returns HTTP 200, the rule holds in resolving state for 30 seconds before closing the incident to avoid flapping.",
  },
];

export function IncidentTimeline() {
  const [active, setActive] = useState(0);
  const current = STEPS[active]!;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Incident timeline">
        {STEPS.map((step, idx) => (
          <button
            key={step.at}
            type="button"
            role="tab"
            aria-selected={idx === active}
            onClick={() => setActive(idx)}
            className={`rounded-full px-4 py-2 text-sm transition-colors ${
              idx === active
                ? "bg-[var(--ink)] font-medium text-[var(--paper)]"
                : "border border-[var(--hairline)] bg-[var(--surface)] text-[var(--ink-muted)] hover:text-[var(--ink)]"
            }`}
          >
            <span className="font-mono">{step.at}</span>
          </button>
        ))}
      </div>

      <div
        key={current.at}
        className="sp-panel-open rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-6 md:p-8"
      >
        <p className="font-mono text-sm text-[var(--accent-strong)]">{current.at}</p>
        <h3 className="mt-2 text-xl font-medium text-[var(--ink)]">{current.title}</h3>
        <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-[var(--ink-muted)]">
          {current.detail}
        </p>
      </div>
    </div>
  );
}

/* ── Section 7: Live Ingest Snippet Switcher ──────────────────────────────── */

export function LandingIngestSnippet() {
  const [lang, setLang] = useState<"curl" | "node" | "python">("node");
  const [copied, setCopied] = useState(false);

  const codeByLang = {
    node: `await fetch("https://strata-pulse-mu.vercel.app/api/ingest/logs", {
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
    curl: `curl -X POST "https://strata-pulse-mu.vercel.app/api/ingest/logs" \\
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
    python: `import json, time, requests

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
  };

  async function copy() {
    await navigator.clipboard.writeText(codeByLang[lang]);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }

  return (
    <div className="overflow-hidden rounded-xl border border-[var(--hairline)] bg-[#080d14]">
      <div className="flex items-center justify-between border-b border-[var(--hairline)] px-4 py-2.5">
        <div className="flex gap-1.5">
          {(["node", "curl", "python"] as const).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setLang(key)}
              className={`rounded px-2.5 py-1 text-xs font-medium capitalize ${
                lang === key
                  ? "bg-white/10 text-[var(--ink)]"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
              }`}
            >
              {key === "node" ? "Node.js" : key === "curl" ? "curl" : "Python"}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => void copy()}
          className="rounded border border-[var(--hairline-strong)] px-3 py-1 text-xs text-[var(--ink)] hover:bg-white/5"
        >
          {copied ? "Copied" : "Copy snippet"}
        </button>
      </div>
      <pre
        key={lang}
        className="sp-panel-open whitespace-pre-wrap break-all p-5 font-mono text-[12.5px] leading-6 text-[#c7dae6] sm:break-words"
      >
        {codeByLang[lang]}
      </pre>
    </div>
  );
}
