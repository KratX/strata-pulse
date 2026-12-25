import Link from "next/link";

export function SiteFooter() {
  return (
    <footer className="border-t border-slate-800/80 bg-[#050914] py-12">
      <div className="mx-auto flex max-w-6xl flex-col gap-8 px-6 md:flex-row md:items-start md:justify-between">
        <div className="max-w-xs">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded border border-sky-400/40 bg-sky-500/15 font-mono text-[10px] font-bold text-sky-300">
              SP
            </span>
            <span className="text-xs font-bold tracking-[0.18em] text-white">STRATAPULSE</span>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-slate-400">
            Free, open-standards cloud observability built on OpenTelemetry, Prometheus, Grafana
            Loki, PostgreSQL, and uPlot Canvas2D.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-8 text-xs sm:grid-cols-3">
          <div className="flex flex-col gap-2">
            <span className="font-semibold uppercase tracking-wider text-slate-200">Product</span>
            <Link href="/app" className="text-slate-400 hover:text-white">
              Live Console
            </Link>
            <Link href="/pricing" className="text-slate-400 hover:text-white">
              Pricing ($0 Free)
            </Link>
            <Link href="/signup" className="text-slate-400 hover:text-white">
              Create Workspace
            </Link>
          </div>
          <div className="flex flex-col gap-2">
            <span className="font-semibold uppercase tracking-wider text-slate-200">Developers</span>
            <Link href="/docs" className="text-slate-400 hover:text-white">
              Documentation
            </Link>
            <Link href="/docs#otlp" className="text-slate-400 hover:text-white">
              OTLP Ingestion
            </Link>
            <Link href="/docs#redaction" className="text-slate-400 hover:text-white">
              Secret Redaction
            </Link>
          </div>
          <div className="flex flex-col gap-2">
            <span className="font-semibold uppercase tracking-wider text-slate-200">Legal</span>
            <Link href="/privacy" className="text-slate-400 hover:text-white">
              Privacy Policy
            </Link>
            <Link href="/terms" className="text-slate-400 hover:text-white">
              Terms of Service
            </Link>
          </div>
        </div>
      </div>
      <div className="mx-auto mt-10 max-w-6xl border-t border-slate-900 px-6 pt-6 text-[11px] text-slate-500">
        © {new Date().getFullYear()} StrataPulse. Free Forever Cloud &amp; Self-Hostable
        Observability.
      </div>
    </footer>
  );
}
