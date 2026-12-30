import Link from "next/link";
import { INDEXED_LABEL_ALLOWLIST } from "@stratapulse/contracts";
import { SiteNav } from "@/components/SiteNav";
import { SiteFooter } from "@/components/SiteFooter";

export default function DocsPage() {
  return (
    <div className="min-h-screen bg-[var(--paper)] text-[var(--ink)]">
      <SiteNav />
      <main className="mx-auto max-w-3xl px-6 py-20 md:py-24">
        <h1 className="ts-title text-4xl text-[var(--ink)] sm:text-5xl">Documentation</h1>
        <p className="mt-4 text-[16px] leading-relaxed text-[var(--ink-muted)]">
          Connect a website, verify incoming logs, and set up uptime checks in a few minutes.
        </p>

        <div className="mt-14 space-y-14 text-[15px] leading-relaxed text-[var(--ink-muted)]">
          <section id="quickstart" className="space-y-4 border-t border-[var(--hairline)] pt-10">
            <h2 className="text-2xl font-medium text-[var(--ink)]">Quickstart</h2>
            <ol className="list-decimal space-y-2 pl-5">
              <li>
                <Link href="/signup" className="text-[var(--accent-strong)] hover:underline">
                  Create a workspace
                </Link>{" "}
                and save the <code className="text-[var(--ink)]">sp_live_...</code> key shown once
                after signup.
              </li>
              <li>
                Open <strong>Services &amp; Probes</strong>, add a service, and enter your public{" "}
                <code className="text-[var(--ink)]">https://</code> URL with a{" "}
                <code className="text-[var(--ink)]">3000</code> ms timeout.
              </li>
              <li>
                Open <strong>Settings &amp; Keys</strong> and click{" "}
                <strong>Send sample event</strong> to verify logs arrive in the live console.
              </li>
            </ol>
          </section>

          <section id="sdk" className="space-y-4 border-t border-[var(--hairline)] pt-10">
            <h2 className="text-2xl font-medium text-[var(--ink)]">TypeScript SDK (@stratapulse/sdk)</h2>
            <p>
              Use the zero-dependency <code className="text-[var(--ink)]">@stratapulse/sdk</code>{" "}
              workspace package (<code className="text-[var(--ink)]">packages/sdk</code>) in any
              Node.js 20+, Cloudflare Workers, or edge backend to emit structured logs, capture
              exceptions, and wrap <code className="text-[var(--ink)]">fetch()</code>.
            </p>
            <pre className="whitespace-pre-wrap break-all rounded-xl border border-[var(--hairline)] bg-[#080d14] p-5 font-mono text-[12.5px] leading-6 text-[#c7dae6] sm:break-words">
{`import { createPulse } from "@stratapulse/sdk";

const pulse = createPulse({
  apiKey: process.env.STRATAPULSE_API_KEY!, // sp_live_... (server-side only)
  endpoint: "https://strata-pulse-mu.vercel.app",
  service: "checkout-api",
  environment: "prod",
  region: "us-east",
});

await pulse.info("Order processed", { status: 200, duration_ms: 42 });
const trackedFetch = pulse.wrapFetch(fetch);`}
            </pre>
          </section>

          <section id="otlp" className="space-y-4 border-t border-[var(--hairline)] pt-10">
            <h2 className="text-2xl font-medium text-[var(--ink)]">Send logs over HTTP</h2>
            <p>
              Send OTLP/HTTP JSON payloads to{" "}
              <code className="text-[var(--ink)]">POST /api/ingest/logs</code> from your backend
              (never from browser JavaScript). StrataPulse overwrites{" "}
              <code className="text-[var(--ink)]">workspace_id</code> using your API key so tenants
              cannot write into another workspace.
            </p>
            <pre className="whitespace-pre-wrap break-all rounded-xl border border-[var(--hairline)] bg-[#080d14] p-5 font-mono text-[12.5px] leading-6 text-[#c7dae6] sm:break-words">
{`POST https://strata-pulse-mu.vercel.app/api/ingest/logs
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

          <section id="cardinality" className="space-y-4 border-t border-[var(--hairline)] pt-10">
            <h2 className="text-2xl font-medium text-[var(--ink)]">Allowed indexed labels</h2>
            <p>
              Keep indexed labels small and predictable. Put high-cardinality values like{" "}
              <code className="text-[var(--ink)]">request_id</code>,{" "}
              <code className="text-[var(--ink)]">user_id</code>, or{" "}
              <code className="text-[var(--ink)]">url_path</code> inside the JSON log body only.
            </p>
            <div className="flex flex-wrap gap-2">
              {INDEXED_LABEL_ALLOWLIST.map((lbl) => (
                <code
                  key={lbl}
                  className="rounded border border-[var(--hairline-strong)] bg-[var(--surface)] px-2.5 py-1 text-xs text-[var(--ink)]"
                >
                  {lbl}
                </code>
              ))}
            </div>
          </section>

          <section id="redaction" className="space-y-4 border-t border-[var(--hairline)] pt-10">
            <h2 className="text-2xl font-medium text-[var(--ink)]">Secret redaction</h2>
            <p>
              Before logs are written to Loki, StrataPulse scrubs JSON fields and attributes named{" "}
              <code className="text-[var(--ink)]">authorization</code>,{" "}
              <code className="text-[var(--ink)]">cookie</code>,{" "}
              <code className="text-[var(--ink)]">set-cookie</code>,{" "}
              <code className="text-[var(--ink)]">password</code>,{" "}
              <code className="text-[var(--ink)]">token</code>,{" "}
              <code className="text-[var(--ink)]">api_key</code>, and{" "}
              <code className="text-[var(--ink)]">secret</code> to{" "}
              <code className="text-[#8fd4b2]">[REDACTED]</code>.
            </p>
          </section>

          <section id="mcp" className="space-y-4 border-t border-[var(--hairline)] pt-10">
            <h2 className="text-2xl font-medium text-[var(--ink)]">MCP Server (AI Agents)</h2>
            <p>
              Connect AI assistants (Antigravity, Claude Code, Cursor, etc.) to your workspace via
              StrataPulse&apos;s stateless remote MCP endpoint{" "}
              <code className="text-[var(--ink)]">POST /api/mcp</code> or the zero-dependency local{" "}
              <code className="text-[var(--ink)]">@stratapulse/mcp</code> stdio bridge in{" "}
              <code className="text-[var(--ink)]">packages/mcp</code>. Authenticate with your{" "}
              <code className="text-[var(--ink)]">sp_live_...</code> API key.
            </p>
            <pre className="whitespace-pre-wrap break-all rounded-xl border border-[var(--hairline)] bg-[#080d14] p-5 font-mono text-[12.5px] leading-6 text-[#c7dae6] sm:break-words">
{`{
  "mcpServers": {
    "stratapulse": {
      "url": "https://stratapulse-api.kartikrawat9.workers.dev/api/mcp",
      "headers": {
        "Authorization": "Bearer sp_live_YOUR_KEY"
      }
    }
  }
}`}
            </pre>
            <p className="text-sm">
              <strong>Read tools:</strong>{" "}
              <code className="text-[var(--ink)]">get_workspace_status</code>,{" "}
              <code className="text-[var(--ink)]">list_services</code>,{" "}
              <code className="text-[var(--ink)]">list_probes</code>,{" "}
              <code className="text-[var(--ink)]">get_latency_metrics</code>,{" "}
              <code className="text-[var(--ink)]">get_throughput_metrics</code>,{" "}
              <code className="text-[var(--ink)]">query_logs</code>,{" "}
              <code className="text-[var(--ink)]">list_incidents</code>,{" "}
              <code className="text-[var(--ink)]">list_alert_rules</code>,{" "}
              <code className="text-[var(--ink)]">list_silences</code>.{" "}
              <strong>Action tools:</strong>{" "}
              <code className="text-[var(--ink)]">run_probe_now</code>,{" "}
              <code className="text-[var(--ink)]">acknowledge_incident</code>,{" "}
              <code className="text-[var(--ink)]">create_silence</code>.
            </p>
          </section>

          <section id="alerts" className="space-y-4 border-t border-[var(--hairline)] pt-10">
            <h2 className="text-2xl font-medium text-[var(--ink)]">Alert evaluation</h2>
            <p>
              Rules move through{" "}
              <code className="text-[var(--ink)]">ok → pending → firing → resolving → ok</code>.
              Waiting for the resolve window avoids flapping after a brief recovery. If Prometheus
              is unavailable or returns no data, open incidents stay open until metrics return.
            </p>
          </section>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
