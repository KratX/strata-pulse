import Link from "next/link";
import { SiteNav } from "@/components/SiteNav";

export default function NotFound() {
  return (
    <div className="min-h-screen bg-[var(--paper)] text-[var(--ink)]">
      <SiteNav />
      <main className="mx-auto flex max-w-xl flex-col items-center justify-center gap-5 px-6 py-28 text-center">
        <p className="font-mono text-sm text-[var(--accent-strong)]">404</p>
        <h1 className="ts-title text-4xl text-[var(--ink)]">Page not found</h1>
        <p className="text-sm leading-relaxed text-[var(--ink-muted)]">
          The route you requested does not exist or may have moved.
        </p>
        <div className="mt-2 flex flex-wrap justify-center gap-3">
          <Link href="/" className="ts-button">
            Back to home
          </Link>
          <Link href="/app" className="ts-button-secondary">
            Open console
          </Link>
        </div>
      </main>
    </div>
  );
}
