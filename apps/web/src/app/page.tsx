import Link from "next/link";
import { FREE_TIER_QUOTAS } from "@stratapulse/contracts";
import { SiteNav } from "@/components/SiteNav";
import { SiteFooter } from "@/components/SiteFooter";
import { HeroPreviewCanvas } from "@/components/HeroPreviewCanvas";
import { Reveal } from "@/components/Reveal";
import {
  IncidentTimeline,
  LandingIngestSnippet,
  ProbeTimeoutSandbox,
  RedactionComparison,
} from "@/components/LandingInteractive";

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-[var(--paper)] text-[var(--ink)]">
      {/* 1. OPENING — Spectrum axis join, title upper-right, action low-right */}
      <section className="ts-spectrum-bg relative flex min-h-[92svh] flex-col overflow-hidden border-b border-[var(--hairline)]">
        <HeroPreviewCanvas />
        <SiteNav overlay />

        <div className="relative z-10 mx-auto flex w-full max-w-6xl flex-1 flex-col justify-between px-6 py-14 md:py-20">
          <div className="ml-auto max-w-3xl md:text-right">
            <h1 className="ts-title text-[clamp(2.4rem,5.8vw,5.4rem)] leading-[1.01] text-[var(--ink)]">
              Cloud telemetry built for 60 FPS clarity.
            </h1>
            <p className="mt-6 max-w-xl text-[clamp(1.05rem,1.45vw,1.25rem)] leading-[1.5] text-[#c7d2df] md:ml-auto">
              StrataPulse checks your websites every minute, removes secrets from incoming logs, and
              keeps latency, traffic, and incidents in one fast workspace.
            </p>
          </div>

          <div className="mt-16 flex flex-wrap items-center gap-4 md:ml-auto md:justify-end">
            <Link href="/app" className="ts-button-secondary">
              Open live demo
            </Link>
            <Link href="/signup" className="ts-button">
              Create workspace
            </Link>
          </div>
        </div>
      </section>

      <main className="mx-auto max-w-6xl px-6">
        {/* 2. PROBLEM — Matched input & redacted output */}
        <section id="redaction" className="py-24 md:py-32">
          <Reveal>
            <div className="mb-10 max-w-2xl">
              <h2 className="ts-title text-3xl text-[var(--ink)] sm:text-4xl">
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

        {/* 3. FIRST EDIT — Interactive labeled probe timeout sandbox */}
        <section className="border-t border-[var(--hairline)] py-24 md:py-32">
          <Reveal>
            <div className="mb-10 max-w-2xl">
              <h2 className="ts-title text-3xl text-[var(--ink)] sm:text-4xl">
                Test probe timeouts before an alert fires.
              </h2>
              <p className="mt-3 text-[16px] leading-relaxed text-[var(--ink-muted)]">
                A 200 ms timeout cuts off a normal HTTPS handshake. Adjust the sample limit below to
                see when a check passes and when it aborts.
              </p>
            </div>
            <ProbeTimeoutSandbox />
          </Reveal>
        </section>

        {/* 4. PRECISION — Measured benchmark improvement */}
        <section className="border-t border-[var(--hairline)] py-24 md:py-32">
          <Reveal>
            <div className="grid gap-12 lg:grid-cols-12 lg:items-end">
            <div className="lg:col-span-5">
              <h2 className="ts-title text-3xl text-[var(--ink)] sm:text-4xl">
                One cache cut log query latency by 35×.
              </h2>
              <p className="mt-4 text-[16px] leading-relaxed text-[var(--ink-muted)]">
                In a local 5-client benchmark (50 requests per endpoint on Docker), uncached Loki
                queries hit 626 ms at p95. Coalescing identical requests with a 2-second
                single-flight cache brought p95 down to 17.6 ms.
              </p>
              <p className="mt-3 text-sm text-[var(--ink-faint)]">
                Measured 2026-12-25 on the local Docker Compose stack. Browser canvas frame rate
                remains a target until run in Chromium Playwright.
              </p>
            </div>

            <div className="space-y-4 lg:col-span-7">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-6">
                  <p className="text-sm text-[var(--ink-muted)]">Logs API p95 before cache</p>
                  <p className="mt-2 font-mono text-4xl font-medium text-[#f0a5a5]">626 ms</p>
                </div>
                <div className="rounded-xl border border-[var(--hairline)] bg-[var(--surface-raised)] p-6">
                  <p className="text-sm text-[var(--ink-muted)]">Logs API p95 after cache</p>
                  <p className="mt-2 font-mono text-4xl font-medium text-[#8fd4b2]">17.6 ms</p>
                </div>
              </div>
              <dl className="grid gap-4 border-t border-[var(--hairline)] pt-5 text-sm sm:grid-cols-3">
                <div>
                  <dt className="text-[var(--ink-muted)]">Latency API p95</dt>
                  <dd className="mt-1 font-mono text-lg text-[var(--ink)]">9.2 ms</dd>
                </div>
                <div>
                  <dt className="text-[var(--ink-muted)]">Throughput API p95</dt>
                  <dd className="mt-1 font-mono text-lg text-[var(--ink)]">9.7 ms</dd>
                </div>
                <div>
                  <dt className="text-[var(--ink-muted)]">Fault-to-incident lag</dt>
                  <dd className="mt-1 font-mono text-lg text-[var(--ink)]">20.1 s</dd>
                </div>
              </dl>
            </div>
          </div>
          </Reveal>
        </section>

        {/* 5. COVERAGE — Interactive incident sequence */}
        <section id="timeline" className="border-t border-[var(--hairline)] py-24 md:py-32">
          <Reveal>
            <div className="mb-10 max-w-2xl">
              <h2 className="ts-title text-3xl text-[var(--ink)] sm:text-4xl">
                Follow a probe failure from timeout to recovery.
              </h2>
              <p className="mt-3 text-[16px] leading-relaxed text-[var(--ink-muted)]">
                Step through the five stages from our local fault test (`eu-central`, 1500 ms probe
                timeout, fast 30-second availability rule).
              </p>
            </div>
            <IncidentTimeline />
          </Reveal>
        </section>

        {/* 6. EDGE CASE — Outage & degraded mode behavior */}
        <section className="border-t border-[var(--hairline)] py-24 md:py-32">
          <Reveal>
            <div className="mb-10 max-w-2xl">
              <h2 className="ts-title text-3xl text-[var(--ink)] sm:text-4xl">
                When a store goes down, alerts stay honest.
              </h2>
              <p className="mt-3 text-[16px] leading-relaxed text-[var(--ink-muted)]">
                Missing telemetry never turns green. Each failure mode isolates the affected panel.
              </p>
            </div>

            <div className="divide-y divide-[var(--hairline)] border-y border-[var(--hairline)]">
              <div className="grid gap-2 py-5 md:grid-cols-12 md:items-baseline">
                <p className="font-medium text-[var(--ink)] md:col-span-4">Prometheus unavailable</p>
                <p className="text-sm text-[var(--ink-muted)] md:col-span-8">
                  Alert rules freeze in place instead of closing open incidents. Logs keep streaming
                  and Pipeline Health reports the outage.
                </p>
              </div>
              <div className="grid gap-2 py-5 md:grid-cols-12 md:items-baseline">
                <p className="font-medium text-[var(--ink)] md:col-span-4">Loki unavailable</p>
                <p className="text-sm text-[var(--ink-muted)] md:col-span-8">
                  The log explorer shows a clear unavailable message while metrics, probes, and
                  incidents continue unaffected.
                </p>
              </div>
              <div className="grid gap-2 py-5 md:grid-cols-12 md:items-baseline">
                <p className="font-medium text-[var(--ink)] md:col-span-4">Slow browser tab</p>
                <p className="text-sm text-[var(--ink-muted)] md:col-span-8">
                  The backend caps each SSE client buffer at 500 lines, drops the oldest entries, and
                  displays the exact count dropped.
                </p>
              </div>
            </div>
          </Reveal>
        </section>

        {/* 7. REAL INPUT — Working ingest snippet */}
        <section className="border-t border-[var(--hairline)] py-24 md:py-32">
          <Reveal>
            <div className="mb-10 max-w-2xl">
              <h2 className="ts-title text-3xl text-[var(--ink)] sm:text-4xl">
                Send logs from any backend with one request.
              </h2>
              <p className="mt-3 text-[16px] leading-relaxed text-[var(--ink-muted)]">
                Create a workspace to get a hashed ingest key. StrataPulse stamps your workspace ID
                server-side so one tenant cannot write into another. Replace{" "}
                <code className="text-[var(--ink)]">sp_live_YOUR_KEY</code> with your key.
              </p>
            </div>
            <LandingIngestSnippet />
          </Reveal>
        </section>

        {/* 8. OUTPUT — Free tier terms right beside the action */}
        <section className="border-t border-[var(--hairline)] py-24 md:py-32">
          <Reveal>
            <div className="max-w-2xl">
              <h2 className="ts-title text-4xl text-[var(--ink)] sm:text-5xl">
                Start monitoring your site today.
              </h2>
              <p className="mt-5 text-[16px] leading-relaxed text-[var(--ink-muted)]">
                Free plan: $0/month, no card required. Includes up to {FREE_TIER_QUOTAS.maxServices}{" "}
                services, {FREE_TIER_QUOTAS.maxProbes} HTTP probes, {FREE_TIER_QUOTAS.maxAlertRules}{" "}
                alert rules, {FREE_TIER_QUOTAS.maxApiKeys} API keys, and{" "}
                {FREE_TIER_QUOTAS.maxMembers} members per workspace. Hosted retention is 14 days on
                Grafana Cloud Free.
              </p>
              <div className="mt-8 flex flex-wrap gap-4">
                <Link href="/signup" className="ts-button">
                  Create workspace
                </Link>
                <Link href="/docs" className="ts-button-secondary">
                  Read documentation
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
