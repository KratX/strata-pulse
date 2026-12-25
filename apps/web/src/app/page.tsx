import Link from "next/link";
import { SiteNav } from "@/components/SiteNav";
import { SiteFooter } from "@/components/SiteFooter";
import { HeroPreviewCanvas } from "@/components/HeroPreviewCanvas";

const FEATURES = [
  {
    title: "Multi-tenant OTLP Ingestion",
    desc: "Generate hashed workspace API keys (`sp_live_...`) and push standard OpenTelemetry metrics and JSON logs straight into isolated tenants.",
  },
  {
    title: "Pre-storage Secret Redaction",
    desc: "OTel Collector OTTL processors scrub Authorization headers, cookies, passwords, and API tokens before logs ever reach Loki.",
  },
  {
    title: "Single Multiplexed SSE Stream",
    desc: "Metrics, structured logs, incident transitions, and pipeline health stream over one resilient SSE connection per browser tab.",
  },
  {
    title: "Fast Alerting & Deduplication",
    desc: "30-second probe rules detect failures quickly with recovery hysteresis, outage eval-freeze, and PostgreSQL partial-unique dedup.",
  },
  {
    title: "Cross-signal Log Drill-down",
    desc: "Click any latency bucket or incident marker to pause the live tail on that exact window while the top incident strip stays live.",
  },
  {
    title: "Pipeline Self-Observability",
    desc: "Inspect StrataPulse's own OTel drop counters, Prometheus scrape lag, active SSE clients, and evaluator tick time live.",
  },
];

const STACK = [
  "OpenTelemetry",
  "Prometheus",
  "Grafana Loki",
  "PostgreSQL 16",
  "Fastify + Zod",
  "Drizzle ORM",
  "Next.js App Router",
  "uPlot Canvas2D",
];

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-[#050914] text-slate-100">
      <SiteNav />

      <main>
        {/* HERO */}
        <section className="mx-auto max-w-6xl px-6 pb-20 pt-16 md:pt-24">
          <div className="mx-auto max-w-3xl text-center">
            <span className="inline-flex items-center gap-2 rounded-full border border-sky-400/30 bg-sky-500/10 px-3 py-1 text-xs font-medium text-sky-300">
              Free Forever SaaS • No Credit Card Required
            </span>
            <h1 className="mt-6 text-4xl font-semibold tracking-tight text-white sm:text-6xl">
              Cloud telemetry built for 60 FPS clarity.
            </h1>
            <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-slate-400 sm:text-lg">
              Correlate cluster health, regional latency histograms, request throughput, structured
              logs, and rule-based incidents inside one fast workspace — completely free to use and
              self-host.
            </p>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
              <Link
                href="/signup"
                className="rounded-lg bg-sky-500 px-6 py-3 text-sm font-semibold text-slate-950 hover:bg-sky-400"
              >
                Start Free — $0/mo
              </Link>
              <Link
                href="/app"
                className="rounded-lg border border-slate-700 bg-slate-900 px-6 py-3 text-sm font-medium text-slate-100 hover:bg-slate-800"
              >
                Launch Live Console
              </Link>
              <Link
                href="/docs"
                className="rounded-lg px-4 py-3 text-sm font-medium text-slate-400 hover:text-white"
              >
                Read Docs →
              </Link>
            </div>
          </div>

          <div className="mx-auto mt-14 max-w-4xl">
            <HeroPreviewCanvas />
            <p className="mt-3 text-center text-[11px] text-slate-500">
              Numbers shown above come from our local 5-client API benchmark &amp; fault test (`9.2ms`
              latency p95, `17.6ms` cached log query p95, `20.1s` fault-to-incident lag). Waveform is
              an illustrative Canvas2D preview.
            </p>
          </div>
        </section>

        {/* OPEN STANDARDS STRIP */}
        <section id="architecture" className="border-y border-slate-800/80 bg-slate-950/60 py-10">
          <div className="mx-auto max-w-6xl px-6">
            <p className="text-center text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">
              Built on open standards — zero vendor lock-in
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              {STACK.map((item) => (
                <span
                  key={item}
                  className="rounded-md border border-slate-800 bg-slate-900/70 px-3.5 py-1.5 font-mono text-xs text-slate-300"
                >
                  {item}
                </span>
              ))}
            </div>
          </div>
        </section>

        {/* FEATURES */}
        <section id="features" className="mx-auto max-w-6xl px-6 py-20">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-sky-400">
              Why StrataPulse
            </p>
            <h2 className="mt-2 text-3xl font-semibold tracking-tight text-white">
              Signal clarity without enterprise bloat.
            </h2>
            <p className="mt-3 text-sm text-slate-400">
              Every workspace includes real ingestion API keys, regional HTTP probes, fast alerting,
              immutable audit logs, and graceful degradation when downstream stores hiccup.
            </p>
          </div>

          <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f) => (
              <div
                key={f.title}
                className="rounded-xl border border-slate-800/90 bg-slate-950/60 p-6"
              >
                <h3 className="text-sm font-semibold text-white">{f.title}</h3>
                <p className="mt-2 text-xs leading-relaxed text-slate-400">{f.desc}</p>
              </div>
            ))}
          </div>
        </section>

        {/* QUICKSTART */}
        <section className="mx-auto max-w-6xl px-6 pb-20">
          <div className="grid gap-8 rounded-2xl border border-slate-800 bg-slate-950/70 p-8 lg:grid-cols-2 lg:items-center">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-emerald-400">
                30-Second Onboarding
              </p>
              <h2 className="mt-2 text-2xl font-semibold text-white">
                Create a workspace. Send real telemetry.
              </h2>
              <p className="mt-3 text-sm text-slate-400">
                Sign up for a free isolated workspace to receive a starter ingest key (`sp_live_...`)
                or trigger a real sample OTLP event straight from Settings.
              </p>
              <div className="mt-6 flex gap-3">
                <Link
                  href="/signup"
                  className="rounded-md bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
                >
                  Create Free Account
                </Link>
                <Link
                  href="/pricing"
                  className="rounded-md border border-slate-700 px-4 py-2 text-sm text-slate-200 hover:bg-slate-800"
                >
                  View Free Limits
                </Link>
              </div>
            </div>
            <pre className="overflow-x-auto rounded-xl border border-slate-800 bg-[#040812] p-5 font-mono text-xs leading-relaxed text-sky-200">
{`curl -X POST http://localhost:4000/api/ingest/logs \\
  -H "Authorization: Bearer sp_live_your_key" \\
  -H "Content-Type: application/json" \\
  -d '{
    "resourceLogs": [{
      "resource": { "attributes": [
        { "key": "service.name", "value": { "stringValue": "my-api" } }
      ]},
      "scopeLogs": [{ "logRecords": [{
        "body": { "stringValue": "{\\"msg\\":\\"Hello StrataPulse\\"}" }
      }]}]
    }]
  }'`}
            </pre>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
