"use client";

import Link from "next/link";
import { useState } from "react";
import { SiteNav } from "@/components/SiteNav";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      if (!res.ok) {
        setError(body.message ?? `Could not process request (HTTP ${res.status}).`);
        return;
      }
      setNotice(body.message ?? "If an account exists for that email, a reset link has been sent.");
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
          <h1 className="ts-title text-3xl text-[var(--ink)]">Reset password</h1>
          <p className="mt-2 text-sm text-[var(--ink-muted)]">
            Enter your account email to request a one-hour password reset link.
          </p>
        </div>

        <form
          onSubmit={(e) => void onSubmit(e)}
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
          <button type="submit" disabled={busy} className="ts-button w-full disabled:opacity-60">
            {busy ? "Sending..." : "Send reset link"}
          </button>
          {notice ? <p className="text-sm text-[#8fd4b2]">{notice}</p> : null}
          {error ? <p className="text-sm text-[#f0a5a5]">{error}</p> : null}
        </form>

        <p className="text-center text-sm text-[var(--ink-muted)]">
          Remembered it?{" "}
          <Link href="/login" className="text-[var(--accent-strong)] hover:underline">
            Back to sign in
          </Link>
        </p>
      </main>
    </div>
  );
}
