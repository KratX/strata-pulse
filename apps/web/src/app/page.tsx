import Link from "next/link";
import { SiteNav } from "@/components/SiteNav";
import { SiteFooter } from "@/components/SiteFooter";
import { HeroPreviewCanvas } from "@/components/HeroPreviewCanvas";
import { HeroCommandShowcase } from "@/components/HeroCommandShowcase";
import { LandingBento } from "@/components/LandingBento";
import { Reveal } from "@/components/Reveal";
import {
  IncidentTimeline,
  LandingIngestSnippet,
  ProbeTimeoutSandbox,
  RedactionComparison,
} from "@/components/LandingInteractive";

const STACK_ITEMS = [
  "OpenTelemetry",
  "Prometheus",
  "Grafana Loki",
  "uPlot Canvas2D",
  "Cloudflare Workers",
  "Neon Postgres",
  "MCP Server",
  "Next.js 15",
] as const;

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-[var(--paper)] text-[var(--ink)]">
      <section className="ts-spectrum-bg relative flex flex-col overflow-hidden border-b border-[var(--hairline)]">
        <div className="sp-hero-grid pointer-events-none absolute inset-0" aria-hidden="true" />
        <HeroPreviewCanvas />
        <SiteNav overlay />

        <div className="relative z-10 mx-auto flex w-full max-w-6xl flex-col items-center px-6 pb-20 pt-14 text-center md:pb-24 md:pt-20">
          <Link
            href="/status/demo"
            className="sp-fade-up inline-flex items-center gap-2.5 rounded-full border border-[var(--hairline-strong)] bg-[#0b1118]/75 px-3.5 py-1.5 text-xs text-[#c7d2df] backdrop-blur-sm hover:border-[rgba(116,184,216,0.5)] hover:text-[var(--ink)]"
          >
            <span className="sp-live-dot h-2 w-2 rounded-full bg-[var(--ok)]" aria-hidden="true" />
            <span>Demo fleet live on Cloudflare Workers</span>
            <span className="font-mono text-[var(--accent-strong)]">Status →</span>
          </Link>

          <h1 className="sp-fade-up ts-title mt-7 max-w-4xl text-[clamp(2.5rem,6vw,5.25rem)] leading-[1.02] text-[var(--ink)]">
            Cloud telemetry built for 60 FPS clarity.
          </h1>
          <p className="sp-fade-up mt-6 max-w-2xl text-[clamp(1.02rem,1.45vw,1.22rem)] leading-[1.58] text-[#b9c6d6]">
            Check websites every minute from the edge, scrub secrets before storage, and inspect
            latency, traffic, incidents, and MCP agent queries inside one fast workspace.
          </p>

          <div className="sp-fade-up mt-9 flex flex-wrap items-center justify-center gap-3.5">
            <Link href="/signup" className="ts-button">
              Create workspace
            </Link>
            <Link href="/app" className="ts-button-secondary">
              Open live demo
            </Link>
            <Link
              href="/docs#mcp"
              className="px-2 py-2 text-sm font-medium text-[var(--ink-muted)] hover:text-[var(--ink)]"
            >
              Read MCP docs
            </Link>
          </div>

          <div className="mt-14 w-full">
            <HeroCommandShowcase />
          </div>
        </div>
      </section>

      <div className="overflow-hidden border-b border-[var(--hairline)] bg-[#0a0f16] py-5">
        <div className="sp-marquee-track font-mono text-xs uppercase tracking-[0.16em] text-[var(--ink-faint)]">
          {[...STACK_ITEMS, ...STACK_ITEMS].map((item, idx) => (
            <span key={`${item}-${idx}`} className="inline-flex items-center gap-10 whitespace-nowrap">
              <span>{item}</span>
              <span className="h-1 w-1 rounded-full bg-[var(--accent)]/60" aria-hidden="true" />
            </span>
          ))}
        </div>
      </div>

      <main className="mx-auto max-w-6xl px-6">
        <section id="features" className="py-24 md:py-32">
          <Reveal>
            <div className="mb-12 max-w-2xl">
              <p className="font-mono text-xs uppercase tracking-[0.14em] text-[var(--accent-strong)]">
                Built on open standards
              </p>
              <h2 className="ts-title mt-3 text-3xl text-[var(--ink)] sm:text-5xl">
                Every signal in one calm workspace.
              </h2>
              <p className="mt-4 text-[16px] leading-relaxed text-[var(--ink-muted)]">
                No vendor lock-in. Runs on Vercel, Cloudflare Workers, Neon Postgres, and Grafana
                Cloud Free with zero monthly hosting bill.
              </p>
            </div>
            <LandingBento />
          </Reveal>
        </section>

        <section id="redaction" className="border-t border-[var(--hairline)] py-24 md:py-32">
          <Reveal>
            <div className="mb-10 max-w-2xl">
              <p className="font-mono text-xs uppercase tracking-[0.14em] text-[#8fd4b2]">
                Security by default
              </p>
              <h2 className="ts-title mt-3 text-3xl text-[var(--ink)] sm:text-4xl">
                Secrets stay out of your logs.
              </h2>
              <p className="mt-3 text-[16px] leading-relaxed text-[var(--ink-muted)]">
                Incoming log lines often carry session tokens or passwords by mistake. StrataPulse
                replaces those fields before writing anything to Loki, whether data arrives through
                the OpenTelemetry Collector or the serverless ingest endpoint.
              </p>
            </div>
            <RedactionComparison />
          </Reveal>
        </section>

        <section className="border-t border-[var(--hairline)] py-24 md:py-32">
          <Reveal>
            <div className="mb-10 max-w-2xl">
              <p className="font-mono text-xs uppercase tracking-[0.14em] text-[var(--accent-strong)]">
                Interactive sandbox
              </p>
              <h2 className="ts-title mt-3 text-3xl text-[var(--ink)] sm:text-4xl">
                Test probe timeouts before an alert fires.
              </h2>
              <p className="mt-3 text-[16px] leading-relaxed text-[var(--ink-muted)]">
                A 200 ms timeout cuts off a normal HTTPS handshake. Drag the limit or pick a preset
                to see when a check passes and when it aborts.
              </p>
            </div>
            <ProbeTimeoutSandbox />
          </Reveal>
        </section>

        <section className="border-t border-[var(--hairline)] py-24 md:py-32">
          <Reveal>
            <div className="grid gap-12 lg:grid-cols-12 lg:items-end">
              <div className="lg:col-span-5">
                <p className="font-mono text-xs uppercase tracking-[0.14em] text-[#8fd4b2]">
                  Measured performance
                </p>
                <h2 className="ts-title mt-3 text-3xl text-[var(--ink)] sm:text-4xl">
                  One cache cut log query latency by 35×.
                </h2>
                <p className="mt-4 text-[16px] leading-relaxed text-[var(--ink-muted)]">
                  In a local 5-client benchmark (50 requests per endpoint on Docker), uncached Loki
                  queries hit 626 ms at p95. Coalescing identical requests with a 2-second
                  single-flight cache brought p95 down to 17.6 ms.
                </p>
                <p className="mt-3 text-sm text-[var(--ink-faint)]">
                  Measured across 50 requests per endpoint with 5 concurrent clients against the
                  self-hosted stack.
                </p>
              </div>

              <div className="space-y-4 lg:col-span-7">
                <div className="sp-showcase-shell space-y-5 p-6">
                  <div>
                    <div className="flex items-baseline justify-between text-sm">
                      <span className="text-[var(--ink-muted)]">Logs API p95 before cache</span>
                      <span className="font-mono text-2xl font-medium text-[#f0a5a5]">626 ms</span>
                    </div>
                    <div className="mt-2 h-3 w-full overflow-hidden rounded-full bg-white/[0.06]">
                      <div className="h-full w-full rounded-full bg-[#d86565]/80" />
                    </div>
                  </div>
                  <div>
                    <div className="flex items-baseline justify-between text-sm">
                      <span className="text-[var(--ink-muted)]">Logs API p95 after 2s cache</span>
                      <span className="font-mono text-2xl font-medium text-[#8fd4b2]">17.6 ms</span>
                    </div>
                    <div className="mt-2 h-3 w-full overflow-hidden rounded-full bg-white/[0.06]">
                      <div className="h-full w-[2.8%] min-w-[10px] rounded-full bg-[#46a87a]" />
                    </div>
                  </div>
                </div>

                <dl className="grid gap-4 sm:grid-cols-3">
                  <div className="rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-4">
                    <dt className="text-xs text-[var(--ink-muted)]">Latency API p95</dt>
                    <dd className="mt-1 font-mono text-2xl text-[var(--ink)]">9.2 ms</dd>
                  </div>
                  <div className="rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-4">
                    <dt className="text-xs text-[var(--ink-muted)]">Throughput API p95</dt>
                    <dd className="mt-1 font-mono text-2xl text-[var(--ink)]">9.7 ms</dd>
                  </div>
                  <div className="rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-4">
                    <dt className="text-xs text-[var(--ink-muted)]">Fault-to-incident lag</dt>
                    <dd className="mt-1 font-mono text-2xl text-[var(--ink)]">20.1 s</dd>
                  </div>
                </dl>
              </div>
            </div>
          </Reveal>
        </section>

        <section id="timeline" className="border-t border-[var(--hairline)] py-24 md:py-32">
          <Reveal>
            <div className="mb-10 max-w-2xl">
              <p className="font-mono text-xs uppercase tracking-[0.14em] text-[#edd09d]">
                Alert lifecycle
              </p>
              <h2 className="ts-title mt-3 text-3xl text-[var(--ink)] sm:text-4xl">
                Follow a probe failure from timeout to recovery.
              </h2>
              <p className="mt-3 text-[16px] leading-relaxed text-[var(--ink-muted)]">
                Step through the five stages from our fault test (
                <code className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[0.9em] text-[var(--ink)]">
                  eu-central
                </code>
                , 1500 ms probe timeout, fast 30-second availability rule).
              </p>
            </div>
            <IncidentTimeline />
          </Reveal>
        </section>

        <section className="border-t border-[var(--hairline)] py-24 md:py-32">
          <Reveal>
            <div className="mb-10 max-w-2xl">
              <p className="font-mono text-xs uppercase tracking-[0.14em] text-[var(--accent-strong)]">
                Honest failure modes
              </p>
              <h2 className="ts-title mt-3 text-3xl text-[var(--ink)] sm:text-4xl">
                When a store goes down, alerts stay honest.
              </h2>
              <p className="mt-3 text-[16px] leading-relaxed text-[var(--ink-muted)]">
                Missing telemetry never turns green. Each failure mode isolates the affected panel.
              </p>
            </div>

            <div className="grid gap-4 md:grid-cols-3">
              <div className="rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-6">
                <span className="inline-flex h-2 w-2 rounded-full bg-[var(--warn)]" aria-hidden="true" />
                <h3 className="mt-4 text-base font-medium text-[var(--ink)]">
                  Prometheus unavailable
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-[var(--ink-muted)]">
                  Alert rules freeze in place instead of closing open incidents. Logs keep streaming
                  and Pipeline Health reports the outage.
                </p>
              </div>
              <div className="rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-6">
                <span className="inline-flex h-2 w-2 rounded-full bg-[var(--err)]" aria-hidden="true" />
                <h3 className="mt-4 text-base font-medium text-[var(--ink)]">Loki unavailable</h3>
                <p className="mt-2 text-sm leading-relaxed text-[var(--ink-muted)]">
                  The log explorer shows a clear unavailable message while metrics, probes, and
                  incidents continue unaffected.
                </p>
              </div>
              <div className="rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-6">
                <span className="inline-flex h-2 w-2 rounded-full bg-[var(--accent)]" aria-hidden="true" />
                <h3 className="mt-4 text-base font-medium text-[var(--ink)]">Slow browser tab</h3>
                <p className="mt-2 text-sm leading-relaxed text-[var(--ink-muted)]">
                  The backend caps each SSE client buffer at 500 lines, drops the oldest entries, and
                  displays the exact count dropped.
                </p>
              </div>
            </div>
          </Reveal>
        </section>

        <section id="mcp" className="border-t border-[var(--hairline)] py-24 md:py-32">
          <Reveal>
            <div className="mb-10 max-w-2xl">
              <p className="font-mono text-xs uppercase tracking-[0.14em] text-[var(--accent-strong)]">
                SDK, MCP, and OTLP
              </p>
              <h2 className="ts-title mt-3 text-3xl text-[var(--ink)] sm:text-4xl">
                Connect your backend or AI agent in one minute.
              </h2>
              <p className="mt-3 text-[16px] leading-relaxed text-[var(--ink-muted)]">
                Use the zero-dependency <code className="text-[var(--ink)]">@stratapulse/sdk</code>,
                point Antigravity or Cursor at <code className="text-[var(--ink)]">/api/mcp</code>,
                or post OTLP/HTTP JSON straight from any runtime. Replace{" "}
                <code className="text-[var(--ink)]">sp_live_YOUR_KEY</code> with your key.
              </p>
            </div>
            <LandingIngestSnippet />
          </Reveal>
        </section>

        <section className="py-20 md:py-28">
          <Reveal>
            <div className="sp-cta-frame px-6 py-16 text-center sm:px-12 md:py-20">
              <p className="font-mono text-xs uppercase tracking-[0.16em] text-[var(--accent-strong)]">
                Free multi-tenant workspaces
              </p>
              <h2 className="ts-title mx-auto mt-4 max-w-2xl text-4xl text-[var(--ink)] sm:text-5xl">
                Start monitoring your site today.
              </h2>
              <p className="mx-auto mt-5 max-w-xl text-[16px] leading-relaxed text-[var(--ink-muted)]">
                Create an isolated workspace with hashed API keys, regional HTTP probes, signed
                webhooks, maintenance windows, and 14 days of Grafana Cloud retention.
              </p>
              <div className="mt-9 flex flex-wrap justify-center gap-3.5">
                <Link href="/signup" className="ts-button">
                  Create workspace
                </Link>
                <Link href="/status/demo" className="ts-button-secondary">
                  View status page
                </Link>
                <Link href="/docs" className="ts-button-secondary">
                  Read docs
                </Link>
              </div>
            </div>
          </Reveal>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
