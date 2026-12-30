import Link from "next/link";
import { BrandMark } from "./BrandMark";

export function SiteFooter() {
  return (
    <footer className="border-t border-[var(--hairline)] bg-[#0c121a] py-14">
      <div className="mx-auto flex max-w-6xl flex-col gap-10 px-6 md:flex-row md:items-start md:justify-between">
        <div className="max-w-sm">
          <div className="flex items-center gap-2.5">
            <BrandMark className="h-5 w-5 text-[var(--ink)]" />
            <p className="text-[16px] font-semibold text-[var(--ink)]">StrataPulse</p>
          </div>
          <p className="mt-2.5 text-sm leading-relaxed text-[var(--ink-muted)]">
            Cloud observability built on OpenTelemetry, Prometheus, Grafana Loki, PostgreSQL, and
            uPlot.
          </p>
          <Link
            href="/app"
            className="mt-4 inline-flex items-center gap-2 rounded-full border border-[var(--hairline)] bg-[var(--surface)] px-3 py-1 text-xs text-[var(--ink-muted)] hover:border-[var(--hairline-strong)] hover:text-[var(--ink)]"
          >
            <span className="sp-live-dot h-1.5 w-1.5 rounded-full bg-[var(--ok)]" />
            <span>Live console</span>
          </Link>
        </div>

        <div className="grid grid-cols-2 gap-10 text-sm sm:grid-cols-3">
          <div className="flex flex-col gap-2.5 text-[var(--ink-muted)]">
            <span className="font-medium text-[var(--ink)]">Product</span>
            <Link href="/app" className="hover:text-[var(--ink)]">
              Open console
            </Link>
            <Link href="/status/demo" className="hover:text-[var(--ink)]">
              Status page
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
            <Link href="/docs#mcp" className="hover:text-[var(--ink)]">
              MCP server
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
        Grafana Cloud.
      </div>
    </footer>
  );
}
