import { SiteNav } from "@/components/SiteNav";
import { SiteFooter } from "@/components/SiteFooter";

export default function PrivacyPage() {
  return (
    <div className="min-h-screen bg-[var(--paper)] text-[var(--ink)]">
      <SiteNav />
      <main className="mx-auto max-w-3xl space-y-5 px-6 py-20 text-[15px] leading-relaxed text-[var(--ink-muted)]">
        <h1 className="ts-title text-4xl text-[var(--ink)]">Privacy</h1>
        <p className="text-sm text-[var(--ink-faint)]">Effective December 25, 2026</p>
        <p>
          StrataPulse stores your account email, hashed password, opaque session records, workspace
          configuration, and the telemetry your services or probes send.
        </p>
        <p>
          Ingest API keys are stored only as SHA-256 hashes. Before logs reach Loki, StrataPulse
          redacts fields named <code className="text-[var(--ink)]">authorization</code>,{" "}
          <code className="text-[var(--ink)]">cookie</code>,{" "}
          <code className="text-[var(--ink)]">password</code>,{" "}
          <code className="text-[var(--ink)]">token</code>,{" "}
          <code className="text-[var(--ink)]">api_key</code>, and{" "}
          <code className="text-[var(--ink)]">secret</code>.
        </p>
        <p>
          Hosted deployments retain metrics and logs for 14 days on Grafana Cloud Free. You can
          revoke API keys, remove members, or delete services from Settings at any time.
        </p>
      </main>
      <SiteFooter />
    </div>
  );
}
