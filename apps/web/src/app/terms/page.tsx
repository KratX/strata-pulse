import { SiteNav } from "@/components/SiteNav";
import { SiteFooter } from "@/components/SiteFooter";

export default function TermsPage() {
  return (
    <div className="min-h-screen bg-[#050914] text-slate-100">
      <SiteNav />
      <main className="mx-auto max-w-3xl space-y-5 px-6 py-16 text-sm leading-relaxed text-slate-300">
        <h1 className="text-3xl font-semibold text-white">Terms of Service</h1>
        <p className="text-xs text-slate-500">Effective date: December 25, 2026</p>
        <p>
          StrataPulse is provided free of charge under a fair-use Free Forever quota model (20
          services, 25 probes, 25 alert rules, 10 API keys, and 10 members per workspace).
        </p>
        <p>
          You are responsible for ensuring telemetry submitted to your workspace complies with
          applicable laws and does not intentionally include sensitive regulated credentials.
          Abuse, tenant-isolation probing, or excessive request floods may result in API key
          revocation or rate limiting.
        </p>
        <p>
          The service is offered &ldquo;as is&rdquo; without warranty or production SLA commitments
          on free sandbox deployments.
        </p>
      </main>
      <SiteFooter />
    </div>
  );
}
