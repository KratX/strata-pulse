import { SiteNav } from "@/components/SiteNav";
import { SiteFooter } from "@/components/SiteFooter";

export default function TermsPage() {
  return (
    <div className="min-h-screen bg-[var(--paper)] text-[var(--ink)]">
      <SiteNav />
      <main className="mx-auto max-w-3xl space-y-5 px-6 py-20 text-[15px] leading-relaxed text-[var(--ink-muted)]">
        <h1 className="ts-title text-4xl text-[var(--ink)]">Terms</h1>
        <p className="text-sm text-[var(--ink-faint)]">Effective December 25, 2026</p>
        <p>
          The hosted Free plan is $0/month under fair-use limits: 20 services, 25 HTTP probes, 25
          alert rules, 10 active API keys, and 10 workspace members.
        </p>
        <p>
          Only configure uptime probes for URLs you are authorized to check. Abusive traffic or
          attempts to bypass tenant isolation may result in API key revocation or rate limiting.
        </p>
        <p>
          Hosted free sandboxes are provided as is without a formal uptime warranty.
        </p>
      </main>
      <SiteFooter />
    </div>
  );
}
