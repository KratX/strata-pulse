"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState } from "react";
import type { SessionUser } from "@stratapulse/contracts";
import { clearWorkspaceCache } from "@/lib/workspace-cache";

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

  async function refreshUser() {
    const res = await fetch("/api/auth/me", { credentials: "include" });
    if (res.ok) {
      const data = (await res.json()) as { user: SessionUser };
      setUser(data.user);
    } else {
      setUser(null);
    }
    setChecked(true);
  }

  useEffect(() => {
    void refreshUser();
  }, []);

  async function handleLogout() {
    if (!user) return;
    await fetch("/api/auth/logout", {
      method: "POST",
      credentials: "include",
      headers: { "X-CSRF-Token": user.csrfToken },
    });
    clearWorkspaceCache();
    setUser(null);
    router.push("/");
  }

  async function enterDemo() {
    const res = await fetch("/api/auth/demo", { method: "POST", credentials: "include" });
    if (res.ok) {
      clearWorkspaceCache();
      const data = (await res.json()) as { user: SessionUser };
      setUser(data.user);
    }
  }

  if (!checked) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--paper)] text-sm text-[var(--ink-muted)]">
        Loading workspace...
      </div>
    );
  }

  if (!user) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-5 bg-[var(--paper)] px-6 text-center">
        <h1 className="ts-title text-3xl text-[var(--ink)]">Sign in to open the console</h1>
        <p className="max-w-md text-sm leading-relaxed text-[var(--ink-muted)]">
          Enter the read-only demo workspace, sign in with an existing account, or create a free
          workspace.
        </p>
        <div className="flex flex-wrap justify-center gap-3">
          <button type="button" onClick={() => void enterDemo()} className="ts-button">
            Open live demo
          </button>
          <Link href="/signup" className="ts-button-secondary">
            Create workspace
          </Link>
          <Link href="/login" className="ts-button-secondary">
            Sign in
          </Link>
        </div>
      </main>
    );
  }

  return (
    <SessionContext.Provider value={{ user, refreshUser }}>
      <div className="flex min-h-screen overflow-x-clip bg-[var(--paper)] text-[var(--ink)]">
        <aside className="hidden w-60 shrink-0 flex-col border-r border-[var(--hairline)] bg-[#090e15] md:flex">
          <div className="flex h-14 items-center border-b border-[var(--hairline)] px-5">
            <Link href="/" className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--ink)]">
              StrataPulse
            </Link>
          </div>

          <div className="border-b border-[var(--hairline)] px-5 py-3.5">
            <p className="truncate text-sm font-medium text-[var(--ink)]">{user.workspaceName}</p>
            <p className="mt-0.5 text-xs text-[var(--ink-faint)]">
              {user.role} · Free plan
            </p>
          </div>

          <nav className="flex flex-1 flex-col gap-1 p-3">
            {NAV_ITEMS.map((item) => {
              const active =
                item.href === "/app" ? pathname === "/app" : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`rounded-md px-3 py-2 text-sm transition-colors ${
                    active
                      ? "bg-[var(--surface-raised)] font-medium text-[var(--ink)]"
                      : "text-[var(--ink-muted)] hover:bg-[var(--surface)] hover:text-[var(--ink)]"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
            <Link
              href="/docs"
              className="mt-4 rounded-md px-3 py-2 text-sm text-[var(--ink-faint)] hover:text-[var(--ink-muted)]"
            >
              Documentation
            </Link>
          </nav>

          <div className="border-t border-[var(--hairline)] p-4">
            <p className="truncate text-xs text-[var(--ink-muted)]">{user.email}</p>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="mt-2.5 w-full rounded-md border border-[var(--hairline-strong)] px-3 py-1.5 text-xs text-[var(--ink)] hover:bg-white/5"
            >
              Sign out
            </button>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--hairline)] bg-[#090e15] px-4 py-2.5 md:hidden">
            <Link href="/app" className="shrink-0 text-sm font-semibold text-[var(--ink)]">
              StrataPulse
            </Link>
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {NAV_ITEMS.map((item) => {
                const active =
                  item.href === "/app" ? pathname === "/app" : pathname.startsWith(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`rounded px-2 py-1 ${
                      active
                        ? "bg-[var(--surface-raised)] text-[var(--ink)]"
                        : "text-[var(--ink-muted)]"
                    }`}
                  >
                    {item.label.split(" ")[0]}
                  </Link>
                );
              })}
            </div>
          </div>

          <div key={pathname} className="sp-panel-open min-w-0 flex-1 overflow-x-clip">
            {children}
          </div>
        </div>
      </div>
    </SessionContext.Provider>
  );
}
