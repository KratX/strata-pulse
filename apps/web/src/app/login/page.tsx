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
        setError(body.message ?? "Email or password did not match an active account.");
        return;
      }
      router.push("/app");
    } catch {
      setError("Could not reach the API. Check your connection and try again.");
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
        setError(body.message ?? `Could not start demo session (HTTP ${res.status}).`);
        return;
      }
      router.push("/app");
    } catch {
      setError("Could not reach the API. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function handleGithubOAuth() {
    setBusy(true);
    setError(null);
    try {
      const checkRes = await fetch("/api/auth/oauth/github?check=1");
      const data = (await checkRes.json().catch(() => ({}))) as { configured?: boolean };
      if (!data.configured) {
        setError(
          "GitHub sign-in is not configured on this deployment yet (set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET on the Worker). Use email/password or the live demo."
        );
        return;
      }
      window.location.href = "/api/auth/oauth/github";
    } catch {
      setError("Could not reach the API. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-[var(--paper)] text-[var(--ink)]">
      <SiteNav />
      <main className="mx-auto flex max-w-md flex-col gap-6 px-6 py-20">
        <div>
          <h1 className="ts-title text-3xl text-[var(--ink)]">Sign in</h1>
          <p className="mt-2 text-sm text-[var(--ink-muted)]">
            Open your workspace or enter the read-only demo workspace.
          </p>
        </div>

        <form
          onSubmit={(e) => void handleLogin(e)}
          className="flex flex-col gap-4 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-6"
        >
          <label className="flex flex-col gap-1.5 text-sm text-[var(--ink)]">
            Email
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@company.com"
              className="rounded-md border border-[var(--hairline-strong)] bg-[#080d14] px-3 py-2 text-sm text-[var(--ink)] placeholder:text-[var(--ink-faint)] focus:border-[var(--accent)] focus:outline-none"
            />
          </label>
          <label className="flex flex-col gap-1.5 text-sm text-[var(--ink)]">
            <span className="flex items-center justify-between">
              Password
              <Link
                href="/forgot-password"
                className="text-xs font-normal text-[var(--accent-strong)] hover:underline"
              >
                Forgot password?
              </Link>
            </span>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="rounded-md border border-[var(--hairline-strong)] bg-[#080d14] px-3 py-2 text-sm text-[var(--ink)] focus:border-[var(--accent)] focus:outline-none"
            />
          </label>
          <button type="submit" disabled={busy} className="ts-button mt-1 w-full disabled:opacity-60">
            {busy ? "Signing in..." : "Sign in"}
          </button>
          {error ? <p className="text-sm text-[#f0a5a5]">{error}</p> : null}
        </form>

        <div className="flex flex-col gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleGithubOAuth()}
            className="ts-button-secondary w-full disabled:opacity-60"
          >
            Continue with GitHub
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void enterDemo()}
            className="ts-button-secondary w-full disabled:opacity-60"
          >
            Open live demo
          </button>
        </div>

        <p className="text-center text-sm text-[var(--ink-muted)]">
          Need a workspace?{" "}
          <Link href="/signup" className="text-[var(--accent-strong)] hover:underline">
            Create workspace
          </Link>
        </p>
      </main>
    </div>
  );
}
