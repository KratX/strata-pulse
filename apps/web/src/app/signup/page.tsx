"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { SiteNav } from "@/components/SiteNav";

interface StarterKey {
  name: string;
  prefix: string;
  key: string;
}

export default function SignupPage() {
  const router = useRouter();
  const [workspaceName, setWorkspaceName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [starterKey, setStarterKey] = useState<StarterKey | null>(null);
  const [copied, setCopied] = useState(false);

  async function handleSignup(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/signup", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceName, email, password }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        message?: string;
        starterApiKey?: StarterKey;
      };
      if (!res.ok) {
        setError(body.message ?? `Signup failed (HTTP ${res.status})`);
        return;
      }
      if (body.starterApiKey) {
        setStarterKey(body.starterApiKey);
      } else {
        router.push("/app");
      }
    } catch {
      setError("API unreachable — ensure `pnpm dev:api` is running.");
    } finally {
      setBusy(false);
    }
  }

  async function copyKey() {
    if (!starterKey) return;
    await navigator.clipboard.writeText(starterKey.key);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="min-h-screen bg-[#050914] text-slate-100">
      <SiteNav />
      <main className="mx-auto flex max-w-md flex-col gap-6 px-6 py-16">
        {starterKey ? (
          <div className="flex flex-col gap-5 rounded-2xl border border-emerald-500/40 bg-slate-950/80 p-6">
            <div>
              <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                Workspace Created
              </span>
              <h1 className="mt-3 text-xl font-semibold text-white">Save your ingest API key</h1>
              <p className="mt-1.5 text-xs text-slate-400">
                For security, we only store a SHA-256 hash. Copy this key now — it will not be shown
                again.
              </p>
            </div>
            <div className="flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 p-3">
              <code className="flex-1 truncate font-mono text-xs text-emerald-300">
                {starterKey.key}
              </code>
              <button
                type="button"
                onClick={() => void copyKey()}
                className="rounded border border-slate-600 bg-slate-800 px-2.5 py-1 text-xs font-medium text-white hover:bg-slate-700"
              >
                {copied ? "Copied!" : "Copy"}
              </button>
            </div>
            <button
              type="button"
              onClick={() => router.push("/app/settings")}
              className="rounded-lg bg-sky-500 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-sky-400"
            >
              Open Workspace &amp; Send Sample Event →
            </button>
          </div>
        ) : (
          <>
            <div className="text-center">
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-0.5 text-[11px] font-semibold text-emerald-300">
                Free Forever • $0/month
              </span>
              <h1 className="mt-3 text-2xl font-semibold text-white">Create your workspace</h1>
              <p className="mt-1.5 text-sm text-slate-400">
                Isolated multi-tenant telemetry in seconds. No credit card needed.
              </p>
            </div>

            <form
              onSubmit={(e) => void handleSignup(e)}
              className="flex flex-col gap-4 rounded-2xl border border-slate-800 bg-slate-950/70 p-6"
            >
              <label className="flex flex-col gap-1.5 text-xs text-slate-300">
                Workspace Name
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={60}
                  value={workspaceName}
                  onChange={(e) => setWorkspaceName(e.target.value)}
                  placeholder="Acme Engineering"
                  className="rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white focus:border-sky-400 focus:outline-none"
                />
              </label>
              <label className="flex flex-col gap-1.5 text-xs text-slate-300">
                Work Email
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
                Password (min 8 characters)
                <input
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white focus:border-sky-400 focus:outline-none"
                />
              </label>
              <button
                type="submit"
                disabled={busy}
                className="rounded-md bg-sky-500 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
              >
                {busy ? "Creating workspace..." : "Start Free"}
              </button>
              {error ? <p className="text-xs text-rose-400">{error}</p> : null}
            </form>

            <p className="text-center text-xs text-slate-400">
              Already have an account?{" "}
              <Link href="/login" className="font-medium text-sky-400 hover:underline">
                Sign in
              </Link>
            </p>
          </>
        )}
      </main>
    </div>
  );
}
