"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { SessionUser } from "@stratapulse/contracts";
import { clearWorkspaceCache } from "@/lib/workspace-cache";
import { BrandMark } from "./BrandMark";
import { CommandPalette } from "./CommandPalette";
import { ToastProvider } from "./ToastProvider";

interface SessionContextValue {
  user: SessionUser;
  refreshUser: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function useWorkspaceSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useWorkspaceSession must be used inside AppShell");
  return ctx;
}

const NAV_ITEMS = [
  { href: "/app", label: "Console" },
  { href: "/app/services", label: "Services & probes" },
  { href: "/app/alerts", label: "Alerts & incidents" },
  { href: "/app/settings", label: "Settings & keys" },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [checked, setChecked] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [demoBusy, setDemoBusy] = useState(false);
  const [demoError, setDemoError] = useState<string | null>(null);

  const refreshUser = useCallback(async () => {
    const res = await fetch("/api/auth/me", { credentials: "include" });
    if (res.ok) {
      const data = (await res.json()) as { user: SessionUser };
      setUser(data.user);
    } else {
      setUser(null);
    }
    setChecked(true);
  }, []);

  useEffect(() => {
    void refreshUser();
  }, [refreshUser]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const handleLogout = useCallback(async () => {
    if (!user) return;
    await fetch("/api/auth/logout", {
      method: "POST",
      credentials: "include",
      headers: { "X-CSRF-Token": user.csrfToken },
    });
    clearWorkspaceCache();
    setUser(null);
    router.push("/");
  }, [user, router]);

  async function enterDemo() {
    setDemoBusy(true);
    setDemoError(null);
    try {
      const res = await fetch("/api/auth/demo", { method: "POST", credentials: "include" });
      if (res.ok) {
        clearWorkspaceCache();
        const data = (await res.json()) as { user: SessionUser };
        setUser(data.user);
      } else {
        const body = (await res.json().catch(() => ({}))) as { message?: string };
        setDemoError(body.message ?? `Could not open demo workspace (HTTP ${res.status}).`);
      }
    } catch {
      setDemoError("Could not reach the API. Please try again.");
    } finally {
      setDemoBusy(false);
    }
  }

  if (!checked) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--paper)] text-sm text-[var(--ink-muted)]">
        <div className="flex items-center gap-3">
          <BrandMark className="h-6 w-6 text-[var(--ink)]" />
          <span>Loading workspace...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-5 bg-[var(--paper)] px-6 text-center">
        <BrandMark className="h-9 w-9 text-[var(--ink)]" />
        <h1 className="ts-title text-3xl text-[var(--ink)]">Sign in to open the console</h1>
        <p className="max-w-md text-sm leading-relaxed text-[var(--ink-muted)]">
          Enter the read-only demo workspace, sign in with an existing account, or create a new
          workspace.
        </p>
        <div className="flex flex-wrap justify-center gap-3">
          <button
            type="button"
            disabled={demoBusy}
            onClick={() => void enterDemo()}
            className="ts-button disabled:opacity-60"
          >
            {demoBusy ? "Opening demo..." : "Open live demo"}
          </button>
          <Link href="/signup" className="ts-button-secondary">
            Create workspace
          </Link>
          <Link href="/login" className="ts-button-secondary">
            Sign in
          </Link>
        </div>
        {demoError ? <p className="text-sm text-[#f0a5a5]">{demoError}</p> : null}
      </main>
    );
  }

  return (
    <ToastProvider>
      <SessionContext.Provider value={{ user, refreshUser }}>
      <div className="flex min-h-screen overflow-x-clip bg-[var(--paper)] text-[var(--ink)]">
        <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-[var(--hairline)] bg-[#090e15] md:flex">
          <div className="flex h-14 items-center justify-between border-b border-[var(--hairline)] px-4">
            <Link
              href="/"
              className="flex items-center gap-2.5 text-[15px] font-semibold tracking-[-0.01em] text-[var(--ink)]"
            >
              <BrandMark className="h-5 w-5 text-[var(--ink)]" />
              <span>StrataPulse</span>
            </Link>
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-label="Open command palette"
              className="rounded border border-[var(--hairline-strong)] bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--ink-faint)] hover:text-[var(--ink)]"
            >
              ⌘K
            </button>
          </div>

          <div className="border-b border-[var(--hairline)] px-4 py-3.5">
            <p className="truncate text-sm font-medium text-[var(--ink)]">{user.workspaceName}</p>
            <p className="mt-0.5 flex items-center gap-1.5 text-xs text-[var(--ink-faint)]">
              <span className="capitalize">{user.role}</span>
              {user.isDemo ? <span>· Demo</span> : null}
            </p>
          </div>

          <nav aria-label="Workspace navigation" className="flex flex-1 flex-col gap-0.5 p-3">
            {NAV_ITEMS.map((item) => {
              const active =
                item.href === "/app" ? pathname === "/app" : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`relative rounded-md px-3 py-2 text-sm transition-colors ${
                    active
                      ? "bg-[var(--surface-raised)] font-medium text-[var(--ink)]"
                      : "text-[var(--ink-muted)] hover:bg-[var(--surface)] hover:text-[var(--ink)]"
                  }`}
                >
                  {active ? (
                    <span
                      aria-hidden="true"
                      className="absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-[var(--accent)]"
                    />
                  ) : null}
                  {item.label}
                </Link>
              );
            })}

            <div className="mt-4 border-t border-[var(--hairline)] pt-3">
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                className="flex w-full items-center justify-between rounded-md px-3 py-1.5 text-xs text-[var(--ink-faint)] hover:bg-[var(--surface)] hover:text-[var(--ink-muted)]"
              >
                <span>Quick jump</span>
                <kbd className="font-mono text-[10px]">Ctrl K</kbd>
              </button>
              <Link
                href="/docs"
                className="mt-0.5 block rounded-md px-3 py-2 text-sm text-[var(--ink-faint)] hover:bg-[var(--surface)] hover:text-[var(--ink-muted)]"
              >
                Documentation
              </Link>
            </div>
          </nav>

          <div className="border-t border-[var(--hairline)] p-4">
            <p className="truncate text-xs text-[var(--ink-muted)]" title={user.email}>
              {user.email}
            </p>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="sp-btn-secondary mt-2.5 w-full"
            >
              Sign out
            </button>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <div className="sticky top-0 z-30 border-b border-[var(--hairline)] bg-[#090e15]/95 backdrop-blur-md md:hidden">
            <div className="flex h-12 items-center justify-between px-4">
              <Link href="/app" className="flex items-center gap-2 text-sm font-semibold text-[var(--ink)]">
                <BrandMark className="h-5 w-5 text-[var(--ink)]" />
                <span>StrataPulse</span>
              </Link>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPaletteOpen(true)}
                  aria-label="Open command palette"
                  className="rounded border border-[var(--hairline-strong)] px-2 py-1 font-mono text-[10px] text-[var(--ink-muted)]"
                >
                  ⌘K
                </button>
                <button
                  type="button"
                  onClick={() => setMobileNavOpen((v) => !v)}
                  aria-expanded={mobileNavOpen}
                  className="rounded border border-[var(--hairline-strong)] px-2.5 py-1 text-xs text-[var(--ink)]"
                >
                  {mobileNavOpen ? "Close" : "Menu"}
                </button>
              </div>
            </div>
            <div className="sp-accordion" data-open={mobileNavOpen}>
              <div>
                <nav className="flex flex-col gap-1 border-t border-[var(--hairline)] px-3 py-2.5 text-sm">
                  {NAV_ITEMS.map((item) => {
                    const active =
                      item.href === "/app" ? pathname === "/app" : pathname.startsWith(item.href);
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        onClick={() => setMobileNavOpen(false)}
                        className={`rounded-md px-3 py-2 ${
                          active
                            ? "bg-[var(--surface-raised)] font-medium text-[var(--ink)]"
                            : "text-[var(--ink-muted)]"
                        }`}
                      >
                        {item.label}
                      </Link>
                    );
                  })}
                  <div className="mt-2 flex items-center justify-between border-t border-[var(--hairline)] px-3 pt-2.5 text-xs text-[var(--ink-muted)]">
                    <span className="truncate pr-2">{user.email}</span>
                    <button
                      type="button"
                      onClick={() => void handleLogout()}
                      className="shrink-0 rounded border border-[var(--hairline-strong)] px-2.5 py-1 text-xs text-[var(--ink)]"
                    >
                      Sign out
                    </button>
                  </div>
                </nav>
              </div>
            </div>
          </div>

          <div key={pathname} className="sp-panel-open min-w-0 flex-1 overflow-x-clip">
            {children}
          </div>
        </div>
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onSignOut={() => void handleLogout()}
      />
    </SessionContext.Provider>
    </ToastProvider>
  );
}
