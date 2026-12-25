import Link from "next/link";
import { FREE_TIER_QUOTAS } from "@stratapulse/contracts";
import { SiteNav } from "@/components/SiteNav";
import { SiteFooter } from "@/components/SiteFooter";

export default function PricingPage() {
  return (
    <div className="min-h-screen bg-[var(--paper)] text-[var(--ink)]">
      <SiteNav />
      <main className="mx-auto max-w-5xl px-6 py-20 md:py-24">
        <div className="max-w-2xl">
          <h1 className="ts-title text-4xl text-[var(--ink)] sm:text-5xl">Pricing</h1>
          <p className="mt-4 text-[16px] leading-relaxed text-[var(--ink-muted)]">
            StrataPulse is free to use in the hosted cloud sandbox and free to run on your own
            server. No credit card is required.
          </p>
        </div>

        <div className="mt-14 grid gap-6 md:grid-cols-2">
          <section className="flex flex-col rounded-xl border border-[var(--hairline-strong)] bg-[var(--surface-raised)] p-8">
            <h2 className="text-xl font-medium text-[var(--ink)]">Hosted Free</h2>
            <p className="mt-4 flex items-baseline gap-2">
              <span className="font-mono text-5xl font-medium text-[var(--ink)]">$0</span>
              <span className="text-sm text-[var(--ink-muted)]">per month, no card required</span>
            </p>
            <p className="mt-4 text-sm leading-relaxed text-[var(--ink-muted)]">
              Runs on Vercel, Cloudflare Workers, Neon Postgres, and Grafana Cloud Free.
            </p>
            <ul className="mt-6 flex-1 space-y-2.5 border-t border-[var(--hairline)] pt-6 text-sm text-[var(--ink)]">
              <li>Up to {FREE_TIER_QUOTAS.maxServices} services per workspace</li>
              <li>Up to {FREE_TIER_QUOTAS.maxProbes} HTTP uptime probes (checked every minute)</li>
              <li>Up to {FREE_TIER_QUOTAS.maxAlertRules} alert rules with recovery hysteresis</li>
              <li>Up to {FREE_TIER_QUOTAS.maxApiKeys} hashed API keys</li>
              <li>Up to {FREE_TIER_QUOTAS.maxMembers} workspace members</li>
              <li>14-day hosted retention for metrics and logs on Grafana Cloud Free</li>
            </ul>
            <div className="mt-8">
              <Link href="/signup" className="ts-button w-full">
                Create workspace
              </Link>
            </div>
          </section>

          <section className="flex flex-col rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-8">
            <h2 className="text-xl font-medium text-[var(--ink)]">Self-hosted</h2>
            <p className="mt-4 flex items-baseline gap-2">
              <span className="font-mono text-5xl font-medium text-[var(--ink)]">$0</span>
              <span className="text-sm text-[var(--ink-muted)]">plus your own server</span>
            </p>
            <p className="mt-4 text-sm leading-relaxed text-[var(--ink-muted)]">
              Deploy the full Docker Compose stack with Caddy HTTPS on any Linux VPS.
            </p>
            <ul className="mt-6 flex-1 space-y-2.5 border-t border-[var(--hairline)] pt-6 text-sm text-[var(--ink-muted)]">
              <li>Full OpenTelemetry Collector with OTTL redaction</li>
              <li>Configurable Prometheus and Loki retention</li>
              <li>Single multiplexed SSE stream for live updates</li>
              <li>Local-only network isolation for all databases</li>
              <li>Standalone worker mode for alert evaluation</li>
            </ul>
            <div className="mt-8">
              <Link href="/docs" className="ts-button-secondary w-full">
                Read documentation
              </Link>
            </div>
          </section>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
