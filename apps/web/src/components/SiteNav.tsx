"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { BrandMark } from "./BrandMark";

export function SiteNav({ overlay = false }: { overlay?: boolean }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  return (
    <header
      className={
        overlay
          ? "relative z-30 w-full"
          : "sticky top-0 z-40 border-b border-[var(--hairline)] bg-[#0c121a]/92 backdrop-blur-md"
      }
    >
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
        <Link
          href="/"
          rel="home"
          className="flex items-center gap-2.5 text-[17px] font-semibold tracking-[-0.01em] text-[var(--ink)]"
        >
          <BrandMark className="h-6 w-6 text-[var(--ink)]" />
          <span>StrataPulse</span>
        </Link>

        <nav className="hidden items-center gap-6 text-[14.5px] font-[470] text-[var(--ink-muted)] md:flex">
          <Link href="/#features" className="hover:text-[var(--ink)]">
            Features
          </Link>
          <Link href="/#redaction" className="hover:text-[var(--ink)]">
            Redaction
          </Link>
          <Link href="/#mcp" className="hover:text-[var(--ink)]">
            MCP
          </Link>
          <Link href="/status/demo" className="hover:text-[var(--ink)]">
            Status
          </Link>
          <Link
            href="/docs"
            aria-current={pathname === "/docs" ? "page" : undefined}
            className={pathname === "/docs" ? "text-[var(--ink)]" : "hover:text-[var(--ink)]"}
          >
            Docs
          </Link>
        </nav>

        <div className="hidden items-center gap-5 md:flex">
          <Link
            href="/login"
            className="text-[15px] font-[470] text-[var(--ink-muted)] hover:text-[var(--ink)]"
          >
            Sign in
          </Link>
          <Link
            href="/signup"
            className="rounded-full bg-[var(--ink)] px-4 py-1.5 text-[14px] font-[550] text-[var(--paper)] hover:bg-white"
          >
            Create workspace
          </Link>
        </div>

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-label="Toggle menu"
          className="rounded-md border border-[var(--hairline-strong)] px-3 py-1.5 text-sm text-[var(--ink)] md:hidden"
        >
          {open ? "Close" : "Menu"}
        </button>
      </div>

      <div
        className="sp-accordion border-t border-[var(--hairline)] bg-[#0c121a] md:hidden"
        data-open={open}
      >
        <div>
          <nav className="flex flex-col gap-3 px-6 py-4 text-[15px] text-[var(--ink-muted)]">
            <Link href="/#features" onClick={() => setOpen(false)}>
              Features
            </Link>
            <Link href="/#redaction" onClick={() => setOpen(false)}>
              Redaction
            </Link>
            <Link href="/#mcp" onClick={() => setOpen(false)}>
              MCP
            </Link>
            <Link href="/status/demo" onClick={() => setOpen(false)}>
              Status
            </Link>
            <Link href="/docs" onClick={() => setOpen(false)}>
              Docs
            </Link>
            <Link href="/login" onClick={() => setOpen(false)}>
              Sign in
            </Link>
            <Link
              href="/signup"
              onClick={() => setOpen(false)}
              className="mt-1 inline-flex w-fit rounded-full bg-[var(--ink)] px-4 py-2 text-sm font-[550] text-[var(--paper)]"
            >
              Create workspace
            </Link>
          </nav>
        </div>
      </div>
    </header>
  );
}
