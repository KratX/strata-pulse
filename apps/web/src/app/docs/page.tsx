import Link from "next/link";
import { INDEXED_LABEL_ALLOWLIST } from "@stratapulse/contracts";
import { SiteNav } from "@/components/SiteNav";
import { SiteFooter } from "@/components/SiteFooter";

export default function DocsPage() {
  return (
    <div className="min-h-screen bg-[#050914] text-slate-100">
      <SiteNav />
      <main className="mx-auto max-w-4xl px-6 py-16">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-sky-400">
          Documentation
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-white">
          Developer Integration Guide
        </h1>
        <p className="mt-2 text-sm text-slate-400">
          Send OpenTelemetry metrics and structured logs into your free StrataPulse workspace in
          minutes.
        </p>

        <div className="mt-10 space-y-12 text-sm leading-relaxed text-slate-300">
          <section id="quickstart" className="space-y-3">
            <h2 className="text-xl font-semibold text-white">1. Quickstart</h2>
            <ol className="list-decimal space-y-1.5 pl-5">
              <li>
                <Link href="/signup" className="text-sky-400 hover:underline">
                  Create a free workspace
                </Link>{" "}
                — you automatically get a starter ingest key (`sp_live_...`).
              </li>
              <li>
                Open <strong>Settings → Send Sample Event</strong> to push a real metric + redacted
                log through OpenTelemetry Collector into your isolated workspace.
              </li>
              <li>
                Inspect live charts in the <Link href="/app" className="text-sky-400 hover:underline">Console</Link>{" "}
                and configure HTTP probes &amp; alert rules.
              </li>
            </ol>
          </section>

          <section id="otlp" className="space-y-3">
            <h2 className="text-xl font-semibold text-white">2. Multi-Tenant OTLP Ingestion</h2>
            <p className="text-slate-400">
              Send standard OTLP/HTTP JSON payloads to `/api/ingest/metrics` or `/api/ingest/logs`
              with your workspace API key. StrataPulse automatically validates the key and enforces
              `workspace_id` server-side so tenants cannot spoof one another.
            </p>
            <pre className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950 p-4 font-mono text-xs text-sky-200">
{`POST /api/ingest/logs
Authorization: Bearer sp_live_YOUR_KEY
Content-Type: application/json

{
  "resourceLogs": [{
    "resource": { "attributes": [
      { "key": "service.name", "value": { "stringValue": "checkout-api" } }
    ]},
    "scopeLogs": [{ "logRecords": [{
      "timeUnixNano": "1766670000000000000",
      "severityText": "error",
      "body": { "stringValue": "{\\"msg\\":\\"Payment timeout\\",\\"duration_ms\\":1510,\\"status\\":504}" },
      "attributes": [
        { "key": "service", "value": { "stringValue": "checkout-api" } },
        { "key": "environment", "value": { "stringValue": "prod" } },
        { "key": "region", "value": { "stringValue": "us-east" } },
        { "key": "severity", "value": { "stringValue": "error" } }
      ]
    }]}]
  }]
}`}
            </pre>
          </section>

          <section id="cardinality" className="space-y-3">
            <h2 className="text-xl font-semibold text-white">3. Label Cardinality Allowlist</h2>
            <p className="text-slate-400">
              Keep indexed labels strictly bounded to prevent TSDB explosions. High-cardinality
              fields (`request_id`, `trace_id`, `user_id`, `url_path`, `client_ip`) belong inside
              the JSON log body only.
            </p>
            <div className="flex flex-wrap gap-2">
              {INDEXED_LABEL_ALLOWLIST.map((lbl) => (
                <code
                  key={lbl}
                  className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-emerald-300"
                >
                  {lbl}
                </code>
              ))}
            </div>
          </section>

          <section id="redaction" className="space-y-3">
            <h2 className="text-xl font-semibold text-white">4. Pre-Storage Secret Redaction</h2>
            <p className="text-slate-400">
              The OpenTelemetry Collector runs an OTTL `transform/redact` processor before logs are
              persisted to Loki. Any JSON field or attribute matching `authorization`, `cookie`,
              `set-cookie`, `password`, `token`, `api_key`, or `secret` is scrubbed to{" "}
              <code className="text-amber-300">[REDACTED]</code> before storage.
            </p>
          </section>

          <section id="alerts" className="space-y-3">
            <h2 className="text-xl font-semibold text-white">5. Alerting &amp; Hysteresis</h2>
            <p className="text-slate-400">
              The Alert Evaluator runs every `15s` with state transitions{" "}
              <code className="text-slate-200">ok → pending → firing → resolving → ok</code>. If
              Prometheus is unreachable or returns `no_data`, open incidents stay frozen instead of
              falsely resolving.
            </p>
          </section>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
