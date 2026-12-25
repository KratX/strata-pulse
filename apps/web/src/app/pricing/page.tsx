import Link from "next/link";
import { FREE_TIER_QUOTAS } from "@stratapulse/contracts";
import { SiteNav } from "@/components/SiteNav";
import { SiteFooter } from "@/components/SiteFooter";

export default function PricingPage() {
  return (
    <div className="min-h-screen bg-[#050914] text-slate-100">
      <SiteNav />
      <main className="mx-auto max-w-5xl px-6 py-20">
        <div className="text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-sky-400">
            Simple Pricing
          </p>
          <h1 className="mt-3 text-4xl font-semibold tracking-tight text-white">
            Free forever. Zero surprise bills.
          </h1>
          <p className="mx-auto mt-3 max-w-xl text-sm text-slate-400">
            StrataPulse is a free SaaS observability platform built on open standards. Create an
            isolated workspace immediately with no credit card required.
          </p>
        </div>

        <div className="mt-14 grid gap-6 md:grid-cols-2">
          <div className="flex flex-col rounded-2xl border-2 border-sky-500/60 bg-slate-950/80 p-8 shadow-xl shadow-sky-950/20">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-white">{FREE_TIER_QUOTAS.planName}</h2>
              <span className="rounded-full bg-sky-500/15 px-3 py-0.5 text-xs font-semibold text-sky-300">
                Active Plan
              </span>
            </div>
            <div className="mt-5 flex items-baseline gap-1">
              <span className="text-5xl font-bold text-white">$0</span>
              <span className="text-sm text-slate-400">/ month forever</span>
            </div>
            <p className="mt-3 text-xs text-slate-400">
              Everything you need to monitor services, debug incidents, and stream live telemetry.
            </p>
            <ul className="mt-6 flex-1 space-y-2.5 text-sm text-slate-200">
              <li>✓ Up to {FREE_TIER_QUOTAS.maxServices} monitored services</li>
              <li>✓ Up to {FREE_TIER_QUOTAS.maxProbes} regional HTTP probes</li>
              <li>✓ Up to {FREE_TIER_QUOTAS.maxAlertRules} alert rules with hysteresis</li>
              <li>✓ Up to {FREE_TIER_QUOTAS.maxApiKeys} hashed OTLP ingest API keys</li>
              <li>✓ Up to {FREE_TIER_QUOTAS.maxMembers} team members with RBAC</li>
              <li>✓ {FREE_TIER_QUOTAS.metricsRetentionDays}-day metrics &amp; {FREE_TIER_QUOTAS.logsRetentionHours}-hour log retention</li>
              <li>✓ Pre-storage OTTL secret redaction &amp; immutable audit log</li>
            </ul>
            <Link
              href="/signup"
              className="mt-8 block rounded-lg bg-sky-500 px-4 py-3 text-center text-sm font-semibold text-slate-950 hover:bg-sky-400"
            >
              Start Free Workspace
            </Link>
          </div>

          <div className="flex flex-col rounded-2xl border border-slate-800 bg-slate-950/50 p-8">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-white">Self-Hosted / Unlimited</h2>
              <span className="rounded-full border border-slate-700 px-3 py-0.5 text-xs text-slate-400">
                Open Architecture
              </span>
            </div>
            <div className="mt-5 flex items-baseline gap-1">
              <span className="text-5xl font-bold text-white">$0</span>
              <span className="text-sm text-slate-400">your own infra</span>
            </div>
            <p className="mt-3 text-xs text-slate-400">
              Run the exact Docker Compose stack on your own server or laptop with full control over
              retention and quotas.
            </p>
            <ul className="mt-6 flex-1 space-y-2.5 text-sm text-slate-300">
              <li>✓ Unlimited custom services, probes &amp; rules</li>
              <li>✓ Configurable Prometheus &amp; Loki retention</li>
              <li>✓ Loopback-bound stores with healthchecks</li>
              <li>✓ Standalone Alert Evaluator worker (`--mode=worker`)</li>
              <li>✓ Zero external telemetry egress</li>
            </ul>
            <Link
              href="/docs"
              className="mt-8 block rounded-lg border border-slate-700 bg-slate-900 px-4 py-3 text-center text-sm font-medium text-slate-100 hover:bg-slate-800"
            >
              Read Self-Hosting Guide
            </Link>
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
