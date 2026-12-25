import { SiteNav } from "@/components/SiteNav";
import { SiteFooter } from "@/components/SiteFooter";

export default function PrivacyPage() {
  return (
    <div className="min-h-screen bg-[#050914] text-slate-100">
      <SiteNav />
      <main className="mx-auto max-w-3xl space-y-5 px-6 py-16 text-sm leading-relaxed text-slate-300">
        <h1 className="text-3xl font-semibold text-white">Privacy Policy</h1>
        <p className="text-xs text-slate-500">Effective date: December 25, 2026</p>
        <p>
          StrataPulse processes only the account email, hashed password, opaque session tokens,
          workspace metadata, and telemetry data you explicitly send via OpenTelemetry or probes.
        </p>
        <p>
          API ingestion keys are stored exclusively as SHA-256 hashes. Logs passing through the
          OpenTelemetry Collector are scrubbed for common secret fields (`authorization`, `cookie`,
          `password`, `token`, `api_key`, `secret`) before persistence in Loki.
        </p>
        <p>
          Default retention on the Free Forever tier is 7 days for Prometheus metrics and 72 hours
          for Loki logs. You may revoke API keys, remove team members, or delete services at any
          time inside Settings.
        </p>
      </main>
      <SiteFooter />
    </div>
  );
}
