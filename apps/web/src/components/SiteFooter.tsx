import Link from "next/link";

export function SiteFooter() {
  return (
    <footer className="border-t border-[var(--hairline)] bg-[#0c121a] py-14">
      <div className="mx-auto flex max-w-6xl flex-col gap-10 px-6 md:flex-row md:items-start md:justify-between">
        <div className="max-w-sm">
          <p className="text-[16px] font-semibold text-[var(--ink)]">StrataPulse</p>
          <p className="mt-2 text-sm leading-relaxed text-[var(--ink-muted)]">
            Free cloud observability built on OpenTelemetry, Prometheus, Grafana Loki, PostgreSQL,
            and uPlot.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-10 text-sm sm:grid-cols-3">
          <div className="flex flex-col gap-2.5 text-[var(--ink-muted)]">
            <span className="font-medium text-[var(--ink)]">Product</span>
            <Link href="/app" className="hover:text-[var(--ink)]">
              Open console
            </Link>
            <Link href="/pricing" className="hover:text-[var(--ink)]">
              Pricing
            </Link>
            <Link href="/signup" className="hover:text-[var(--ink)]">
              Create workspace
            </Link>
          </div>
          <div className="flex flex-col gap-2.5 text-[var(--ink-muted)]">
            <span className="font-medium text-[var(--ink)]">Documentation</span>
            <Link href="/docs" className="hover:text-[var(--ink)]">
              Quickstart
            </Link>
            <Link href="/docs#otlp" className="hover:text-[var(--ink)]">
              Send logs
            </Link>
            <Link href="/docs#redaction" className="hover:text-[var(--ink)]">
              Redaction rules
            </Link>
          </div>
          <div className="flex flex-col gap-2.5 text-[var(--ink-muted)]">
            <span className="font-medium text-[var(--ink)]">Legal</span>
            <Link href="/privacy" className="hover:text-[var(--ink)]">
              Privacy
            </Link>
            <Link href="/terms" className="hover:text-[var(--ink)]">
              Terms
            </Link>
          </div>
        </div>
      </div>
      <div className="mx-auto mt-12 max-w-6xl px-6 text-xs text-[var(--ink-faint)]">
        © {new Date().getFullYear()} StrataPulse. Hosted on Vercel, Cloudflare Workers, Neon, and
        Grafana Cloud Free.
      </div>
    </footer>
  );
}
