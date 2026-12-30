"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FREE_TIER_QUOTAS, WorkspaceRole } from "@stratapulse/contracts";
import { useWorkspaceSession } from "@/components/AppShell";
import { useToast } from "@/components/ToastProvider";
import { IntegrationSnippets } from "@/components/IntegrationSnippets";
import { workspaceCache } from "@/lib/workspace-cache";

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

interface InviteRow {
  id: string;
  email: string;
  role: WorkspaceRole;
  expiresAt: string;
  acceptedAt: string | null;
  createdAt: string;
}

function QuotaBar({ label, used, max }: { label: string; used: number | null; max: number | null }) {
  const pct = used !== null && max ? Math.min(100, Math.round((used / max) * 100)) : 0;
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-3">
      <div className="flex items-center justify-between text-xs">
        <span className="text-slate-400">{label}</span>
        <span className="font-mono text-slate-200">
          {used !== null && max !== null ? `${used} / ${max}` : "— / —"}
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
  const { showToast } = useToast();
  const isAdmin = user.role === "admin";
  const canSendSample = user.role === "admin" || user.role === "operator";
  const cached = workspaceCache.settingsPage;

  const [wsInfo, setWsInfo] = useState<WorkspaceInfo | null>(
    (cached?.wsInfo as WorkspaceInfo | null) ?? null
  );
  const [wsName, setWsName] = useState(
    (cached?.wsInfo as WorkspaceInfo | null)?.workspace?.name ?? user.workspaceName
  );
  const [keys, setKeys] = useState<ApiKeyRow[]>((cached?.keys as ApiKeyRow[]) ?? []);
  const [members, setMembers] = useState<MemberRow[]>((cached?.members as MemberRow[]) ?? []);
  const [audits, setAudits] = useState<AuditRow[]>((cached?.audits as AuditRow[]) ?? []);
  const [newKeyName, setNewKeyName] = useState("");
  const [createdPlaintext, setCreatedPlaintext] = useState<string | null>(null);
  const [memberEmail, setMemberEmail] = useState("");
  const [memberPass, setMemberPass] = useState("");
  const [memberRole, setMemberRole] = useState<WorkspaceRole>("operator");
  const [invites, setInvites] = useState<InviteRow[]>([]);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<WorkspaceRole>("operator");
  const [createdInviteUrl, setCreatedInviteUrl] = useState<string | null>(null);
  const [createdInviteId, setCreatedInviteId] = useState<string | null>(null);

  const wsInfoRef = useRef<WorkspaceInfo | null>(wsInfo);
  const keysRef = useRef<ApiKeyRow[]>(keys);
  const membersRef = useRef<MemberRow[]>(members);
  const auditsRef = useRef<AuditRow[]>(audits);
  wsInfoRef.current = wsInfo;
  keysRef.current = keys;
  membersRef.current = members;
  auditsRef.current = audits;

  const load = useCallback(async () => {
    const [wRes, mRes] = await Promise.all([
      fetch("/api/workspace", { credentials: "include" }),
      fetch("/api/members", { credentials: "include" }),
    ]);
    let nextWsInfo = wsInfoRef.current;
    let nextMembers = membersRef.current;
    let nextKeys = keysRef.current;
    let nextAudits = auditsRef.current;

    if (wRes.ok) {
      const data = (await wRes.json()) as WorkspaceInfo;
      nextWsInfo = data;
      setWsInfo(data);
      if (data.workspace) setWsName(data.workspace.name);
    }
    if (mRes.ok) {
      nextMembers = ((await mRes.json()) as { members: MemberRow[] }).members;
      setMembers(nextMembers);
    }

    if (canSendSample) {
      const kRes = await fetch("/api/api-keys", { credentials: "include" });
      if (kRes.ok) {
        nextKeys = ((await kRes.json()) as { apiKeys: ApiKeyRow[] }).apiKeys;
        setKeys(nextKeys);
      }
    }
    if (isAdmin) {
      const [aRes, invRes] = await Promise.all([
        fetch("/api/audit-events?limit=30", { credentials: "include" }),
        fetch("/api/invites", { credentials: "include" }).catch(() => null),
      ]);
      if (aRes.ok) {
        nextAudits = ((await aRes.json()) as { events: AuditRow[] }).events;
        setAudits(nextAudits);
      }
      if (invRes?.ok) {
        setInvites(((await invRes.json()) as { invites: InviteRow[] }).invites);
      }
    }
    workspaceCache.settingsPage = {
      wsInfo: nextWsInfo,
      keys: nextKeys,
      members: nextMembers,
      audits: nextAudits,
    };
  }, [canSendSample, isAdmin]);

  useEffect(() => {
    void load();
  }, [load]);

  async function renameWorkspace(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/workspace", {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": user.csrfToken },
      body: JSON.stringify({ name: wsName }),
    });
    if (res.ok) {
      showToast("Workspace updated.", "success");
      await refreshUser();
      await load();
    } else {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      showToast(body.message ?? `Failed to rename workspace (HTTP ${res.status}).`, "error");
    }
  }

  async function createKey(e: React.FormEvent) {
    e.preventDefault();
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
      showToast(body.message ?? "Failed to create API key", "error");
      return;
    }
    setNewKeyName("");
    setCreatedPlaintext(body.plaintextKey ?? null);
    showToast("API key generated. Copy it now.", "success");
    await load();
  }

  async function revokeKey(id: string) {
    const res = await fetch(`/api/api-keys/${id}`, {
      method: "DELETE",
      credentials: "include",
      headers: { "X-CSRF-Token": user.csrfToken },
    });
    if (res.ok) {
      showToast("API key revoked.", "success");
      await load();
    } else {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      showToast(body.message ?? `Failed to revoke API key (HTTP ${res.status}).`, "error");
    }
  }

  async function addMember(e: React.FormEvent) {
    e.preventDefault();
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
      showToast(body.message ?? "Failed to add member", "error");
      return;
    }
    setMemberEmail("");
    setMemberPass("");
    showToast("Member added.", "success");
    await load();
  }

  async function updateMemberRole(userId: string, role: WorkspaceRole) {
    const res = await fetch(`/api/members/${userId}`, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": user.csrfToken },
      body: JSON.stringify({ role }),
    });
    if (res.ok) {
      showToast(`Role updated to ${role}.`, "success");
      await load();
    } else {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      showToast(body.message ?? `Failed to update role (HTTP ${res.status}).`, "error");
    }
  }

  async function removeMember(userId: string) {
    const res = await fetch(`/api/members/${userId}`, {
      method: "DELETE",
      credentials: "include",
      headers: { "X-CSRF-Token": user.csrfToken },
    });
    if (res.ok) {
      showToast("Member removed.", "success");
      await load();
    } else {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      showToast(body.message ?? `Failed to remove member (HTTP ${res.status}).`, "error");
    }
  }

  async function createInvite(e: React.FormEvent) {
    e.preventDefault();
    setCreatedInviteUrl(null);
    setCreatedInviteId(null);
    const res = await fetch("/api/invites", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": user.csrfToken },
      body: JSON.stringify({ email: inviteEmail, role: inviteRole }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      invite?: { id?: string };
      inviteUrl?: string;
      message?: string;
    };
    if (!res.ok) {
      showToast(body.message ?? `Failed to create invite (HTTP ${res.status}).`, "error");
      return;
    }
    setInviteEmail("");
    setCreatedInviteUrl(body.inviteUrl ?? null);
    setCreatedInviteId(body.invite?.id ?? null);
    showToast("Invite link created (valid for 7 days).", "success");
    await load();
  }

  async function revokeInvite(id: string) {
    const res = await fetch(`/api/invites/${id}`, {
      method: "DELETE",
      credentials: "include",
      headers: { "X-CSRF-Token": user.csrfToken },
    });
    if (res.ok) {
      if (createdInviteId === id) {
        setCreatedInviteUrl(null);
        setCreatedInviteId(null);
      }
      showToast("Invite revoked.", "success");
      await load();
    } else {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      showToast(body.message ?? "Failed to revoke invite.", "error");
    }
  }

  async function sendSampleEvent() {
    showToast("Sending sample redacted log event...", "info");
    const res = await fetch("/api/onboarding/sample", {
      method: "POST",
      credentials: "include",
      headers: { "X-CSRF-Token": user.csrfToken },
    });
    if (res.ok) {
      showToast(`Sample event ingested into '${user.workspaceSlug}'.`, "success");
    } else {
      showToast("Failed to send sample event.", "error");
    }
  }

  return (
    <div className="mx-auto max-w-6xl min-w-0 space-y-8 overflow-x-hidden p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-white">Workspace Settings &amp; API Keys</h1>
          <p className="mt-1 text-sm text-slate-400">
            Tenant slug: <code className="text-sky-300">{user.workspaceSlug}</code>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/status/${user.workspaceSlug}`}
            target="_blank"
            className="sp-btn-secondary"
          >
            Open status page
          </Link>
          {canSendSample ? (
            <button
              type="button"
              onClick={() => void sendSampleEvent()}
              className="sp-btn-primary"
            >
              Send sample event
            </button>
          ) : null}
        </div>
      </div>

      {/* PLAN QUOTAS */}
      <section className="sp-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-medium text-[var(--ink)]">Workspace Usage</h2>
          {isAdmin ? (
            <form onSubmit={(e) => void renameWorkspace(e)} className="flex flex-wrap gap-2">
              <input
                value={wsName}
                onChange={(e) => setWsName(e.target.value)}
                className="sp-input"
              />
              <button type="submit" className="sp-btn-secondary">
                Rename
              </button>
            </form>
          ) : null}
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <QuotaBar
            label="Services"
            used={wsInfo?.usage.services ?? null}
            max={wsInfo?.plan.maxServices ?? null}
          />
          <QuotaBar
            label="Probes"
            used={wsInfo?.usage.probes ?? null}
            max={wsInfo?.plan.maxProbes ?? null}
          />
          <QuotaBar
            label="Alert Rules"
            used={wsInfo?.usage.alertRules ?? null}
            max={wsInfo?.plan.maxAlertRules ?? null}
          />
          <QuotaBar
            label="API Keys"
            used={wsInfo?.usage.apiKeys ?? null}
            max={wsInfo?.plan.maxApiKeys ?? null}
          />
          <QuotaBar
            label="Members"
            used={wsInfo?.usage.members ?? null}
            max={wsInfo?.plan.maxMembers ?? null}
          />
        </div>
      </section>

      {/* API KEYS */}
      {canSendSample ? (
        <section className="sp-card p-5">
          <h2 className="text-base font-medium text-[var(--ink)]">OTLP ingest API keys</h2>
          <p className="mt-1 text-xs text-[var(--ink-muted)]">
            Keys are stored as SHA-256 hashes. Pass via{" "}
            <code className="text-[var(--ink)]">Authorization: Bearer sp_live_...</code> to{" "}
            <code className="text-[var(--ink)]">POST /api/ingest/metrics</code> or{" "}
            <code className="text-[var(--ink)]">POST /api/ingest/logs</code>.
          </p>

          {isAdmin ? (
            <form onSubmit={(e) => void createKey(e)} className="mt-4 flex flex-wrap gap-2">
              <input
                required
                value={newKeyName}
                onChange={(e) => setNewKeyName(e.target.value)}
                placeholder="Key name (e.g. Production API)"
                className="sp-input w-full sm:w-64"
              />
              <button type="submit" className="sp-btn-primary">
                Generate key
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
      <section className="sp-card p-5">
        <h2 className="text-base font-medium text-[var(--ink)]">Team members ({members.length})</h2>
        {isAdmin ? (
          <form onSubmit={(e) => void addMember(e)} className="mt-4 flex flex-wrap gap-2">
            <input
              type="email"
              required
              value={memberEmail}
              onChange={(e) => setMemberEmail(e.target.value)}
              placeholder="teammate@company.com"
              className="sp-input w-full sm:w-56"
            />
            <input
              type="password"
              value={memberPass}
              onChange={(e) => setMemberPass(e.target.value)}
              placeholder="Temp password (new users)"
              className="sp-input w-full sm:w-48"
            />
            <select
              value={memberRole}
              onChange={(e) => setMemberRole(e.target.value as WorkspaceRole)}
              className="sp-input"
            >
              <option value="viewer">viewer</option>
              <option value="operator">operator</option>
              <option value="admin">admin</option>
            </select>
            <button type="submit" className="sp-btn-primary">
              Add member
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
                  <td className="py-2 pr-3 uppercase text-sky-300">
                    {isAdmin && m.userId !== user.id ? (
                      <select
                        aria-label={`Role for ${m.email}`}
                        value={m.role}
                        onChange={(e) => void updateMemberRole(m.userId, e.target.value as WorkspaceRole)}
                        className="sp-input !py-0.5 !text-[11px] uppercase"
                      >
                        <option value="viewer">viewer</option>
                        <option value="operator">operator</option>
                        <option value="admin">admin</option>
                      </select>
                    ) : (
                      m.role
                    )}
                  </td>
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

      {/* INVITE LINKS */}
      {isAdmin ? (
        <section className="sp-card p-5">
          <h2 className="text-base font-medium text-[var(--ink)]">
            Invite links ({invites.filter((i) => !i.acceptedAt).length} pending)
          </h2>
          <p className="mt-1 text-xs text-[var(--ink-muted)]">
            Generate a single-use, 7-day invite link so teammates can join without sharing a
            temporary password.
          </p>
          <form onSubmit={(e) => void createInvite(e)} className="mt-4 flex flex-wrap gap-2">
            <input
              type="email"
              required
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="invitee@company.com"
              className="sp-input w-full sm:w-64"
            />
            <select
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value as WorkspaceRole)}
              className="sp-input"
            >
              <option value="viewer">viewer</option>
              <option value="operator">operator</option>
              <option value="admin">admin</option>
            </select>
            <button type="submit" className="sp-btn-secondary">
              Create invite link
            </button>
          </form>

          {createdInviteUrl ? (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-100">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">Copy this invite link now (shown once):</p>
                <code className="mt-1 block break-all font-mono text-emerald-300">
                  {createdInviteUrl}
                </code>
              </div>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(createdInviteUrl);
                  showToast("Invite URL copied.", "success");
                }}
                className="sp-btn-secondary shrink-0"
              >
                Copy link
              </button>
            </div>
          ) : null}

          {invites.length > 0 ? (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--hairline)] text-[10px] uppercase tracking-wider text-[var(--ink-faint)]">
                  <tr>
                    <th className="py-2 pr-3">Email</th>
                    <th className="py-2 pr-3">Role</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3">Expires</th>
                    <th className="py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--hairline)]">
                  {invites.map((inv) => (
                    <tr key={inv.id}>
                      <td className="py-2 pr-3 text-[var(--ink)]">{inv.email}</td>
                      <td className="py-2 pr-3 uppercase text-[var(--accent-strong)]">{inv.role}</td>
                      <td className="py-2 pr-3">
                        {inv.acceptedAt ? (
                          <span className="text-[#8fd4b2]">Accepted</span>
                        ) : new Date(inv.expiresAt).getTime() < Date.now() ? (
                          <span className="text-[var(--ink-faint)]">Expired</span>
                        ) : (
                          <span className="text-[#edd09d]">Pending</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap py-2 pr-3 font-mono text-[var(--ink-faint)]">
                        {new Date(inv.expiresAt).toLocaleDateString()}
                      </td>
                      <td className="py-2 text-right">
                        {!inv.acceptedAt ? (
                          <button
                            type="button"
                            onClick={() => void revokeInvite(inv.id)}
                            className="sp-btn-danger"
                          >
                            Revoke
                          </button>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* AUDIT LOG */}
      {isAdmin ? (
        <section className="sp-card p-5">
          <h2 className="text-base font-medium text-[var(--ink)]">Immutable audit log</h2>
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
