"use client";

import Link from "next/link";
import { useEffect } from "react";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[app error]", error);
  }, [error]);

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-5 bg-[var(--paper)] px-6 text-center text-[var(--ink)]">
      <p className="font-mono text-xs uppercase tracking-widest text-[var(--err)]">
        Something went wrong
      </p>
      <h1 className="ts-title text-3xl text-[var(--ink)]">Unable to render this view</h1>
      <p className="max-w-md text-sm leading-relaxed text-[var(--ink-muted)]">
        An unexpected client error occurred. Retry the action or return to the console.
      </p>
      <div className="flex flex-wrap justify-center gap-3">
        <button type="button" onClick={reset} className="ts-button">
          Try again
        </button>
        <Link href="/app" className="ts-button-secondary">
          Open console
        </Link>
      </div>
    </main>
  );
}
