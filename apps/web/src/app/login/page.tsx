"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { SiteNav } from "@/components/SiteNav";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string };
        setError(body.message ?? "Invalid email or password");
        return;
      }
      router.push("/app");
    } catch {
      setError("API unreachable — ensure `pnpm dev:api` is running.");
    } finally {
      setBusy(false);
    }
  }

  async function enterDemo() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/demo", { method: "POST", credentials: "include" });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string };
        setError(body.message ?? `Demo Mode failed (HTTP ${res.status})`);
        return;
      }
      router.push("/app");
    } catch {
      setError("API unreachable — ensure `pnpm dev:api` is running.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#050914] text-slate-100">
      <SiteNav />
      <main className="mx-auto flex max-w-md flex-col gap-6 px-6 py-16">
        <div className="text-center">
          <h1 className="text-2xl font-semibold text-white">Sign in to StrataPulse</h1>
          <p className="mt-1.5 text-sm text-slate-400">
            Access your workspace or explore the live demo instantly.
          </p>
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={() => void enterDemo()}
          className="w-full rounded-lg bg-sky-500 px-4 py-3 text-sm font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
        >
          Try Live Demo (1-Click)
        </button>

        <div className="relative flex items-center">
          <div className="flex-1 border-t border-slate-800" />
          <span className="px-3 text-[11px] uppercase tracking-wider text-slate-500">or email</span>
          <div className="flex-1 border-t border-slate-800" />
        </div>

        <form
          onSubmit={(e) => void handleLogin(e)}
          className="flex flex-col gap-4 rounded-2xl border border-slate-800 bg-slate-950/70 p-6"
        >
          <label className="flex flex-col gap-1.5 text-xs text-slate-300">
            Email
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@company.com"
              className="rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white focus:border-sky-400 focus:outline-none"
            />
          </label>
          <label className="flex flex-col gap-1.5 text-xs text-slate-300">
            Password
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white focus:border-sky-400 focus:outline-none"
            />
          </label>
          <button
            type="submit"
            disabled={busy}
            className="rounded-md border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
          >
            Sign in
          </button>
          {error ? <p className="text-xs text-rose-400">{error}</p> : null}
        </form>

        <p className="text-center text-xs text-slate-400">
          Don&apos;t have a workspace yet?{" "}
          <Link href="/signup" className="font-medium text-sky-400 hover:underline">
            Create one free
          </Link>
        </p>
      </main>
    </div>
  );
}
