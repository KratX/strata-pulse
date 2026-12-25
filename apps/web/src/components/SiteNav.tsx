import Link from "next/link";

export function SiteNav() {
  return (
    <header className="sticky top-0 z-40 border-b border-slate-800/80 bg-[#050914]/85 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
        <Link href="/" className="flex items-center gap-2.5">
          <span className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-sky-400/40 bg-sky-500/15 font-mono text-xs font-bold text-sky-300">
            SP
          </span>
          <span className="text-sm font-bold tracking-[0.18em] text-white">STRATAPULSE</span>
        </Link>

        <nav className="hidden items-center gap-6 text-sm text-slate-300 md:flex">
          <Link href="/#features" className="hover:text-white">
            Product
          </Link>
          <Link href="/#architecture" className="hover:text-white">
            Architecture
          </Link>
          <Link href="/pricing" className="hover:text-white">
            Pricing
          </Link>
          <Link href="/docs" className="hover:text-white">
            Docs
          </Link>
        </nav>

        <div className="flex items-center gap-3">
          <Link
            href="/login"
            className="rounded-md px-3 py-1.5 text-sm font-medium text-slate-300 hover:text-white"
          >
            Sign in
          </Link>
          <Link
            href="/signup"
            className="rounded-md bg-sky-500 px-3.5 py-1.5 text-sm font-semibold text-slate-950 hover:bg-sky-400"
          >
            Start Free
          </Link>
        </div>
      </div>
    </header>
  );
}
