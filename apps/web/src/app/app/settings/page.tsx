"use client";

import { useCallback, useEffect, useState } from "react";
import type { FREE_TIER_QUOTAS, WorkspaceRole } from "@stratapulse/contracts";
import { useWorkspaceSession } from "@/components/AppShell";
import { IntegrationSnippets } from "@/components/IntegrationSnippets";

interface WorkspaceInfo {
  workspace: { id: string; name: string; slug: string; isDemo: boolean } | null;
  plan: typeof FREE_TIER_QUOTAS;
  usage: { services: number; probes: number; alertRules: number; apiKeys: number; members: number };
}

interface ApiKeyRow {
  id: string;
  name: string;
  keyPrefix: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

interface MemberRow {
  userId: string;
  email: string;
  role: WorkspaceRole;
  joinedAt: string;
}

interface AuditRow {
  id: string;
  actorType: string;
  action: string;
  resourceType: string;
  createdAt: string;
}

function QuotaBar({ label, used, max }: { label: string; used: number; max: number }) {
  const pct = Math.min(100, Math.round((used / max) * 100));
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-3">
      <div className="flex items-center justify-between text-xs">
        <span className="text-slate-400">{label}</span>
        <span className="font-mono text-slate-200">
          {used} / {max}
        </span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-800">
        <div
          className="h-full bg-sky-500 transition-[width] duration-500 ease-out"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export default function SettingsPage() {
  const { user, refreshUser } = useWorkspaceSession();
  const isAdmin = user.role === "admin";
  const canSendSample = user.role === "admin" || user.role === "operator";

  const [wsInfo, setWsInfo] = useState<WorkspaceInfo | null>(null);
  const [wsName, setWsName] = useState(user.workspaceName);
  const [keys, setKeys] = useState<ApiKeyRow[]>([]);
  const [members, setMembers] = useState<MemberRow[]>([]);
  const [audits, setAudits] = useState<AuditRow[]>([]);
  const [newKeyName, setNewKeyName] = useState("");
  const [createdPlaintext, setCreatedPlaintext] = useState<string | null>(null);
  const [memberEmail, setMemberEmail] = useState("");
  const [memberPass, setMemberPass] = useState("");
  const [memberRole, setMemberRole] = useState<WorkspaceRole>("operator");
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [wRes, mRes] = await Promise.all([
      fetch("/api/workspace", { credentials: "include" }),
      fetch("/api/members", { credentials: "include" }),
    ]);
    if (wRes.ok) {
      const data = (await wRes.json()) as WorkspaceInfo;
      setWsInfo(data);
      if (data.workspace) setWsName(data.workspace.name);
    }
    if (mRes.ok) setMembers(((await mRes.json()) as { members: MemberRow[] }).members);

    if (canSendSample) {
      const kRes = await fetch("/api/api-keys", { credentials: "include" });
      if (kRes.ok) setKeys(((await kRes.json()) as { apiKeys: ApiKeyRow[] }).apiKeys);
    }
    if (isAdmin) {
      const aRes = await fetch("/api/audit-events?limit=30", { credentials: "include" });
      if (aRes.ok) setAudits(((await aRes.json()) as { events: AuditRow[] }).events);
    }
  }, [canSendSample, isAdmin]);

  useEffect(() => {
    void load();
  }, [load]);

  async function renameWorkspace(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    const res = await fetch("/api/workspace", {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": user.csrfToken },
      body: JSON.stringify({ name: wsName }),
    });
    if (res.ok) {
      setNotice("Workspace updated.");
      await refreshUser();
      await load();
    }
  }

  async function createKey(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    setCreatedPlaintext(null);
    const res = await fetch("/api/api-keys", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": user.csrfToken },
      body: JSON.stringify({ name: newKeyName }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      plaintextKey?: string;
      message?: string;
    };
    if (!res.ok) {
      setNotice(body.message ?? "Failed to create API key");
      return;
    }
    setNewKeyName("");
    setCreatedPlaintext(body.plaintextKey ?? null);
    await load();
  }

  async function revokeKey(id: string) {
    await fetch(`/api/api-keys/${id}`, {
      method: "DELETE",
      credentials: "include",
      headers: { "X-CSRF-Token": user.csrfToken },
    });
    await load();
  }

  async function addMember(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    const res = await fetch("/api/members", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": user.csrfToken },
      body: JSON.stringify({
        email: memberEmail,
        role: memberRole,
        password: memberPass || undefined,
      }),
    });
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    if (!res.ok) {
      setNotice(body.message ?? "Failed to add member");
      return;
    }
    setMemberEmail("");
    setMemberPass("");
    setNotice("Member added.");
    await load();
  }

  async function removeMember(userId: string) {
    await fetch(`/api/members/${userId}`, {
      method: "DELETE",
      credentials: "include",
      headers: { "X-CSRF-Token": user.csrfToken },
    });
    await load();
  }

  async function sendSampleEvent() {
    setNotice("Sending real OTLP sample metric + redacted log...");
    const res = await fetch("/api/onboarding/sample", {
      method: "POST",
      credentials: "include",
      headers: { "X-CSRF-Token": user.csrfToken },
    });
    if (res.ok) {
      setNotice(
        `Sample event ingested into workspace '${user.workspaceSlug}'! Open Live Console to view it (takes ~5s for Prometheus scrape).`
      );
    } else {
      setNotice("Failed to send sample event.");
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-8 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-white">Workspace Settings &amp; API Keys</h1>
          <p className="mt-1 text-sm text-slate-400">
            Tenant slug: <code className="text-sky-300">{user.workspaceSlug}</code> • Plan:{" "}
            <strong className="text-emerald-300">Free Forever ($0/mo)</strong>
          </p>
        </div>
        {canSendSample ? (
          <button
            type="button"
            onClick={() => void sendSampleEvent()}
            className="rounded-md bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
          >
            Send Sample OTLP Event
          </button>
        ) : null}
      </div>

      {notice ? (
        <div className="sp-fade-up rounded-lg border border-sky-500/40 bg-sky-500/10 px-4 py-2 text-xs text-sky-200">
          {notice}
        </div>
      ) : null}

      {/* PLAN QUOTAS */}
      {wsInfo ? (
        <section className="rounded-xl border border-slate-800 bg-slate-950/70 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-white">Free Forever Usage</h2>
            {isAdmin ? (
              <form onSubmit={(e) => void renameWorkspace(e)} className="flex gap-2">
                <input
                  value={wsName}
                  onChange={(e) => setWsName(e.target.value)}
                  className="rounded-md border border-slate-700 bg-slate-900 px-3 py-1 text-xs text-white"
                />
                <button
                  type="submit"
                  className="rounded-md border border-slate-700 bg-slate-800 px-3 py-1 text-xs text-white hover:bg-slate-700"
                >
                  Rename
                </button>
              </form>
            ) : null}
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <QuotaBar label="Services" used={wsInfo.usage.services} max={wsInfo.plan.maxServices} />
            <QuotaBar label="Probes" used={wsInfo.usage.probes} max={wsInfo.plan.maxProbes} />
            <QuotaBar
              label="Alert Rules"
              used={wsInfo.usage.alertRules}
              max={wsInfo.plan.maxAlertRules}
            />
            <QuotaBar label="API Keys" used={wsInfo.usage.apiKeys} max={wsInfo.plan.maxApiKeys} />
            <QuotaBar label="Members" used={wsInfo.usage.members} max={wsInfo.plan.maxMembers} />
          </div>
        </section>
      ) : null}

      {/* API KEYS */}
      {canSendSample ? (
        <section className="rounded-xl border border-slate-800 bg-slate-950/70 p-5">
          <h2 className="text-base font-semibold text-white">OTLP Ingest API Keys</h2>
          <p className="mt-1 text-xs text-slate-400">
            Keys are stored as SHA-256 hashes. Pass via{" "}
            <code className="text-slate-200">Authorization: Bearer sp_live_...</code> to{" "}
            <code className="text-slate-200">POST /api/ingest/metrics</code> or{" "}
            <code className="text-slate-200">POST /api/ingest/logs</code>.
          </p>

          {isAdmin ? (
            <form onSubmit={(e) => void createKey(e)} className="mt-4 flex gap-2">
              <input
                required
                value={newKeyName}
                onChange={(e) => setNewKeyName(e.target.value)}
                placeholder="Key name (e.g. Production API)"
                className="w-full rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white sm:w-64"
              />
              <button
                type="submit"
                className="rounded-md bg-sky-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400"
              >
                Generate Key
              </button>
            </form>
          ) : null}

          {createdPlaintext ? (
            <div className="mt-4 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-100">
              <p className="font-semibold">Copy this key now (shown once):</p>
              <code className="mt-1 block break-all font-mono text-emerald-300">
                {createdPlaintext}
              </code>
            </div>
          ) : null}

          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-[10px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="py-2 pr-3">Name</th>
                  <th className="py-2 pr-3">Prefix</th>
                  <th className="py-2 pr-3">Last Used</th>
                  <th className="py-2 pr-3">Status</th>
                  {isAdmin ? <th className="py-2 text-right">Action</th> : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {keys.map((k) => (
                  <tr key={k.id}>
                    <td className="py-2 pr-3 text-white">{k.name}</td>
                    <td className="py-2 pr-3 font-mono text-slate-300">{k.keyPrefix}…</td>
                    <td className="py-2 pr-3 font-mono text-slate-400">
                      {k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString() : "Never"}
                    </td>
                    <td className="py-2 pr-3">
                      {k.revokedAt ? (
                        <span className="text-rose-400">Revoked</span>
                      ) : (
                        <span className="text-emerald-400">Active</span>
                      )}
                    </td>
                    {isAdmin ? (
                      <td className="py-2 text-right">
                        {!k.revokedAt ? (
                          <button
                            type="button"
                            onClick={() => void revokeKey(k.id)}
                            className="rounded border border-rose-500/40 px-2 py-0.5 text-[11px] text-rose-300 hover:bg-rose-500/10"
                          >
                            Revoke
                          </button>
                        ) : (
                          "—"
                        )}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <IntegrationSnippets activeKey={createdPlaintext} />
        </section>
      ) : null}

      {/* TEAM MEMBERS */}
      <section className="rounded-xl border border-slate-800 bg-slate-950/70 p-5">
        <h2 className="text-base font-semibold text-white">Team Members ({members.length})</h2>
        {isAdmin ? (
          <form onSubmit={(e) => void addMember(e)} className="mt-4 flex flex-wrap gap-2">
            <input
              type="email"
              required
              value={memberEmail}
              onChange={(e) => setMemberEmail(e.target.value)}
              placeholder="teammate@company.com"
              className="w-full rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white sm:w-56"
            />
            <input
              type="password"
              value={memberPass}
              onChange={(e) => setMemberPass(e.target.value)}
              placeholder="Temp password (new users)"
              className="w-48 rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white"
            />
            <select
              value={memberRole}
              onChange={(e) => setMemberRole(e.target.value as WorkspaceRole)}
              className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
            >
              <option value="viewer">viewer</option>
              <option value="operator">operator</option>
              <option value="admin">admin</option>
            </select>
            <button
              type="submit"
              className="rounded-md bg-sky-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400"
            >
              Add Member
            </button>
          </form>
        ) : null}

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 text-[10px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="py-2 pr-3">Email</th>
                <th className="py-2 pr-3">Role</th>
                <th className="py-2 pr-3">Joined</th>
                {isAdmin ? <th className="py-2 text-right">Action</th> : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {members.map((m) => (
                <tr key={m.userId}>
                  <td className="py-2 pr-3 text-white">{m.email}</td>
                  <td className="py-2 pr-3 uppercase text-sky-300">{m.role}</td>
                  <td className="py-2 pr-3 font-mono text-slate-400">
                    {new Date(m.joinedAt).toLocaleDateString()}
                  </td>
                  {isAdmin ? (
                    <td className="py-2 text-right">
                      {m.userId !== user.id ? (
                        <button
                          type="button"
                          onClick={() => void removeMember(m.userId)}
                          className="rounded border border-rose-500/40 px-2 py-0.5 text-[11px] text-rose-300 hover:bg-rose-500/10"
                        >
                          Remove
                        </button>
                      ) : (
                        <span className="text-slate-500">You</span>
                      )}
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* AUDIT LOG */}
      {isAdmin ? (
        <section className="rounded-xl border border-slate-800 bg-slate-950/70 p-5">
          <h2 className="text-base font-semibold text-white">Immutable Audit Log</h2>
          <div className="mt-4 max-h-64 overflow-auto">
            <table className="w-full text-left font-mono text-xs">
              <thead className="sticky top-0 bg-slate-950 text-[10px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="py-2 pr-3">Time</th>
                  <th className="py-2 pr-3">Actor</th>
                  <th className="py-2 pr-3">Action</th>
                  <th className="py-2">Resource</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {audits.map((a) => (
                  <tr key={a.id}>
                    <td className="whitespace-nowrap py-1.5 pr-3 text-slate-400">
                      {new Date(a.createdAt).toLocaleString()}
                    </td>
                    <td className="py-1.5 pr-3 text-slate-300">{a.actorType}</td>
                    <td className="py-1.5 pr-3 text-sky-300">{a.action}</td>
                    <td className="py-1.5 text-slate-400">{a.resourceType}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  );
}
