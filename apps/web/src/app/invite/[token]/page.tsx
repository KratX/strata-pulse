"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { SiteNav } from "@/components/SiteNav";

export default function AcceptInvitePage() {
  const params = useParams<{ token: string }>();
  const router = useRouter();
  const token = typeof params?.token === "string" ? params.token : "";
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/accept-invite", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password: password || undefined }),
      });
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      if (!res.ok) {
        setError(body.message ?? `Could not accept invite (HTTP ${res.status}).`);
        return;
      }
      router.push("/app");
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
          <h1 className="ts-title text-3xl text-[var(--ink)]">Accept workspace invite</h1>
          <p className="mt-2 text-sm text-[var(--ink-muted)]">
            New to StrataPulse? Choose a password below. Already have an account? Enter your
            existing password (or sign in first with that email) to accept this invite.
          </p>
        </div>

        <form
          onSubmit={(e) => void onSubmit(e)}
          className="flex flex-col gap-4 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-6"
        >
          <label className="flex flex-col gap-1.5 text-sm text-[var(--ink)]">
            Password (leave blank only if already signed in as the invited email)
            <input
              type="password"
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 8 characters"
              className="rounded-md border border-[var(--hairline-strong)] bg-[#080d14] px-3 py-2 text-sm text-[var(--ink)] placeholder:text-[var(--ink-faint)] focus:border-[var(--accent)] focus:outline-none"
            />
          </label>
          <button type="submit" disabled={busy || !token} className="ts-button w-full disabled:opacity-60">
            {busy ? "Joining workspace..." : "Join workspace"}
          </button>
          {error ? <p className="text-sm text-[#f0a5a5]">{error}</p> : null}
        </form>

        <p className="text-center text-sm text-[var(--ink-muted)]">
          Already a member?{" "}
          <Link href="/login" className="text-[var(--accent-strong)] hover:underline">
            Sign in
          </Link>
        </p>
      </main>
    </div>
  );
}
