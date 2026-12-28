"use client";

import Link from "next/link";
import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { SiteNav } from "@/components/SiteNav";

function ResetPasswordForm() {
  const sp = useSearchParams();
  const token = sp.get("token") ?? "";
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!token) {
      setError("Missing reset token in URL.");
      return;
    }
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password }),
      });
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      if (!res.ok) {
        setError(body.message ?? `Could not reset password (HTTP ${res.status}).`);
        return;
      }
      setNotice(body.message ?? "Password updated. You can now sign in.");
      setPassword("");
    } catch {
      setError("Could not reach the API. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(e) => void onSubmit(e)}
      className="flex flex-col gap-4 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-6"
    >
      <label className="flex flex-col gap-1.5 text-sm text-[var(--ink)]">
        New password
        <input
          type="password"
          required
          minLength={8}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="At least 8 characters"
          className="rounded-md border border-[var(--hairline-strong)] bg-[#080d14] px-3 py-2 text-sm text-[var(--ink)] placeholder:text-[var(--ink-faint)] focus:border-[var(--accent)] focus:outline-none"
        />
      </label>
      <button type="submit" disabled={busy || !token} className="ts-button w-full disabled:opacity-60">
        {busy ? "Updating..." : "Update password"}
      </button>
      {!token ? (
        <p className="text-xs text-[#edd09d]">
          No reset token detected. Open the full link from your email.
        </p>
      ) : null}
      {notice ? (
        <p className="text-sm text-[#8fd4b2]">
          {notice}{" "}
          <Link href="/login" className="underline">
            Sign in
          </Link>
        </p>
      ) : null}
      {error ? <p className="text-sm text-[#f0a5a5]">{error}</p> : null}
    </form>
  );
}

export default function ResetPasswordPage() {
  return (
    <div className="min-h-screen bg-[var(--paper)] text-[var(--ink)]">
      <SiteNav />
      <main className="mx-auto flex max-w-md flex-col gap-6 px-6 py-20">
        <div>
          <h1 className="ts-title text-3xl text-[var(--ink)]">Choose a new password</h1>
          <p className="mt-2 text-sm text-[var(--ink-muted)]">
            Updating your password will sign out any previous sessions.
          </p>
        </div>
        <Suspense
          fallback={
            <div className="rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-6 text-sm text-[var(--ink-faint)]">
              Loading...
            </div>
          }
        >
          <ResetPasswordForm />
        </Suspense>
      </main>
    </div>
  );
}
