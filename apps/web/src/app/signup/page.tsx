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
        setError(body.message ?? `Could not create workspace (HTTP ${res.status}).`);
        return;
      }
      if (body.starterApiKey) {
        setStarterKey(body.starterApiKey);
      } else {
        router.push("/app");
      }
    } catch {
      setError("Could not reach the API. Check your connection and try again.");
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
    <div className="min-h-screen bg-[var(--paper)] text-[var(--ink)]">
      <SiteNav />
      <main className="mx-auto flex max-w-md flex-col gap-6 px-6 py-20">
        {starterKey ? (
          <div className="flex flex-col gap-5 rounded-xl border border-[var(--hairline-strong)] bg-[var(--surface-raised)] p-6">
            <div>
              <h1 className="ts-title text-2xl text-[var(--ink)]">Save your API key</h1>
              <p className="mt-2 text-sm leading-relaxed text-[var(--ink-muted)]">
                Only a SHA-256 hash is stored in the database. Copy this key now because it will not
                appear again.
              </p>
            </div>
            <div className="flex items-center gap-2 rounded-lg border border-[var(--hairline-strong)] bg-[#080d14] p-3">
              <code className="flex-1 truncate font-mono text-xs text-[#8fd4b2]">
                {starterKey.key}
              </code>
              <button
                type="button"
                onClick={() => void copyKey()}
                className="rounded border border-[var(--hairline-strong)] px-3 py-1 text-xs text-[var(--ink)] hover:bg-white/5"
              >
                {copied ? "Copied" : "Copy key"}
              </button>
            </div>
            <button
              type="button"
              onClick={() => router.push("/app/settings")}
              className="ts-button w-full"
            >
              Open settings
            </button>
          </div>
        ) : (
          <>
            <div>
              <h1 className="ts-title text-3xl text-[var(--ink)]">Create workspace</h1>
              <p className="mt-2 text-sm text-[var(--ink-muted)]">
                Free plan ($0/month, no card required). Each workspace is isolated with its own API
                keys and probes.
              </p>
            </div>

            <form
              onSubmit={(e) => void handleSignup(e)}
              className="flex flex-col gap-4 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-6"
            >
              <label className="flex flex-col gap-1.5 text-sm text-[var(--ink)]">
                Workspace name
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={60}
                  value={workspaceName}
                  onChange={(e) => setWorkspaceName(e.target.value)}
                  placeholder="Acme Engineering"
                  className="rounded-md border border-[var(--hairline-strong)] bg-[#080d14] px-3 py-2 text-sm text-[var(--ink)] placeholder:text-[var(--ink-faint)] focus:border-[var(--accent)] focus:outline-none"
                />
              </label>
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
                Password (8+ characters)
                <input
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="rounded-md border border-[var(--hairline-strong)] bg-[#080d14] px-3 py-2 text-sm text-[var(--ink)] focus:border-[var(--accent)] focus:outline-none"
                />
              </label>
              <button
                type="submit"
                disabled={busy}
                className="ts-button mt-1 w-full disabled:opacity-60"
              >
                {busy ? "Creating..." : "Create workspace"}
              </button>
              {error ? <p className="text-sm text-[#f0a5a5]">{error}</p> : null}
            </form>

            <p className="text-center text-sm text-[var(--ink-muted)]">
              Already have an account?{" "}
              <Link href="/login" className="text-[var(--accent-strong)] hover:underline">
                Sign in
              </Link>
            </p>
          </>
        )}
      </main>
    </div>
  );
}
