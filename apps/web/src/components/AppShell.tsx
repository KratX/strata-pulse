"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState } from "react";
import type { SessionUser } from "@stratapulse/contracts";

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
  { href: "/app", label: "Live Console" },
  { href: "/app/services", label: "Services & Probes" },
  { href: "/app/alerts", label: "Alerts & Incidents" },
  { href: "/app/settings", label: "Settings & Keys" },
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
    setUser(null);
    router.push("/");
  }

  async function enterDemo() {
    const res = await fetch("/api/auth/demo", { method: "POST", credentials: "include" });
    if (res.ok) {
      const data = (await res.json()) as { user: SessionUser };
      setUser(data.user);
    }
  }

  if (!checked) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#070d19] text-sm text-slate-400">
        Loading workspace...
      </div>
    );
  }

  if (!user) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-5 bg-[#050914] px-6 text-center">
        <span className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-sky-400/40 bg-sky-500/15 font-mono text-sm font-bold text-sky-300">
          SP
        </span>
        <h1 className="text-2xl font-semibold text-white">Sign in to access your workspace</h1>
        <p className="max-w-md text-sm text-slate-400">
          Launch the live demo in one click, sign in to an existing account, or create a free
          isolated workspace.
        </p>
        <div className="flex flex-wrap justify-center gap-3">
          <button
            type="button"
            onClick={() => void enterDemo()}
            className="rounded-lg bg-sky-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-sky-400"
          >
            Enter Demo Mode
          </button>
          <Link
            href="/signup"
            className="rounded-lg border border-emerald-500/50 bg-emerald-500/10 px-5 py-2.5 text-sm font-medium text-emerald-200 hover:bg-emerald-500/20"
          >
            Start Free
          </Link>
          <Link
            href="/login"
            className="rounded-lg border border-slate-700 bg-slate-900 px-5 py-2.5 text-sm font-medium text-slate-200 hover:bg-slate-800"
          >
            Sign in
          </Link>
        </div>
      </main>
    );
  }

  return (
    <SessionContext.Provider value={{ user, refreshUser }}>
      <div className="flex min-h-screen bg-[#070d19] text-slate-100">
        {/* Sidebar */}
        <aside className="hidden w-60 shrink-0 flex-col border-r border-slate-800/90 bg-[#050914] md:flex">
          <div className="flex h-14 items-center gap-2.5 border-b border-slate-800/80 px-4">
            <Link href="/" className="flex items-center gap-2">
              <span className="inline-flex h-6 w-6 items-center justify-center rounded border border-sky-400/40 bg-sky-500/15 font-mono text-[10px] font-bold text-sky-300">
                SP
              </span>
              <span className="text-xs font-bold tracking-[0.18em] text-white">STRATAPULSE</span>
            </Link>
          </div>

          <div className="border-b border-slate-800/80 px-4 py-3">
            <p className="truncate text-xs font-semibold text-white">{user.workspaceName}</p>
            <div className="mt-1 flex items-center gap-1.5">
              <span className="rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium uppercase text-sky-300">
                {user.role}
              </span>
              <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-300">
                Free $0
              </span>
            </div>
          </div>

          <nav className="flex flex-1 flex-col gap-1 p-3">
            {NAV_ITEMS.map((item) => {
              const active =
                item.href === "/app" ? pathname === "/app" : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`rounded-md px-3 py-2 text-xs font-medium transition-colors ${
                    active
                      ? "bg-sky-500/15 text-sky-200 ring-1 ring-sky-500/30"
                      : "text-slate-400 hover:bg-slate-900 hover:text-slate-100"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
            <Link
              href="/docs"
              className="mt-4 rounded-md px-3 py-2 text-xs text-slate-500 hover:bg-slate-900 hover:text-slate-300"
            >
              Documentation ↗
            </Link>
          </nav>

          <div className="border-t border-slate-800/80 p-3">
            <p className="truncate px-2 text-[11px] text-slate-400">{user.email}</p>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="mt-2 w-full rounded-md border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              Sign out
            </button>
          </div>
        </aside>

        {/* Mobile nav bar */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center justify-between border-b border-slate-800 bg-[#050914] px-4 py-2.5 md:hidden">
            <Link href="/app" className="text-xs font-bold tracking-[0.16em] text-sky-400">
              STRATAPULSE
            </Link>
            <div className="flex gap-2 text-[11px]">
              {NAV_ITEMS.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`rounded px-2 py-1 ${
                    pathname === item.href ? "bg-sky-500/20 text-sky-200" : "text-slate-400"
                  }`}
                >
                  {item.label.split(" ")[0]}
                </Link>
              ))}
            </div>
          </div>

          <div className="min-w-0 flex-1">{children}</div>
        </div>
      </div>
    </SessionContext.Provider>
  );
}
