"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Building2,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  FileDown,
  Key,
  KeyRound,
  Laptop,
  Loader2,
  Plus,
  RefreshCw,
  ScrollText,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Users,
} from "lucide-react";
import type { LoadedWorkspaceReady } from "@/lib/dashboard/load-workspace";
import type { OrgRole } from "@/lib/security/rbac";
import { WorkspaceShell } from "../WorkspaceShell";
import { SsoScimPanel } from "../SsoScimPanel";
import { FleetConsolePanel } from "../FleetConsolePanel";
import { BillingQuotaMeters } from "../widgets/BillingQuotaMeters";
import { WidgetSkeleton } from "../ui/DashboardStates";

interface TelemetryKeyRow {
  id: string;
  name: string;
  keyPrefix: string;
  status: "active" | "revoked";
  lastUsedAt: string | null;
  createdAt: string;
}

interface OrgMember {
  id: string;
  githubUsername: string;
  email: string | null;
  role: OrgRole;
  status: "active" | "pending" | "suspended";
}

interface OrganizationRow {
  id: string;
  name: string;
  slug: string;
  myRole: OrgRole;
  members: OrgMember[];
}

interface PendingInviteRow {
  id: string;
  organizationId: string;
  organizationName: string;
  organizationSlug: string | null;
  role: OrgRole;
  email: string | null;
  createdAt: string;
}

interface AuditLogRow {
  id: string;
  seq: number;
  actorUsername: string;
  action: string;
  resourceType: string;
  resourceId: string | null;
  status: "success" | "denied";
  createdAt: string;
}

interface ChainVerifyState {
  valid: boolean | null;
  checked: number;
  complete: boolean;
  head?: { seq: number; entryHash: string | null; createdAt: string } | null;
  brokenAtId?: string;
  reason?: string;
}

type AdminTab = "rbac" | "sso" | "fleet" | "audit" | "keys" | "billing";

export function OrgAdminFullView({ workspace }: { workspace: LoadedWorkspaceReady }) {
  const { initialData, projects, customDomain, storageTier, isDemo } = workspace;
  const project = initialData.project;

  const [tab, setTab] = useState<AdminTab>("rbac");
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Organizations & RBAC
  const [orgs, setOrgs] = useState<OrganizationRow[]>([]);
  const [pendingInvites, setPendingInvites] = useState<PendingInviteRow[]>([]);
  const [newOrgName, setNewOrgName] = useState("");
  const [selectedOrgId, setSelectedOrgId] = useState("");
  const [inviteHandle, setInviteHandle] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<OrgRole>("developer");

  // API Keys
  const [keys, setKeys] = useState<TelemetryKeyRow[]>([]);
  const [newKeyName, setNewKeyName] = useState("");
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);

  // Audit & Chain Verification
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [verifyState, setVerifyState] = useState<ChainVerifyState | null>(null);
  const [verifyingChain, setVerifyingChain] = useState(false);

  const loadSection = useCallback(async () => {
    if (isDemo) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      if (tab === "rbac" || (tab === "fleet" && orgs.length === 0)) {
        const res = await fetch("/api/v1/security/orgs");
        const d = await res.json();
        if (!res.ok) throw new Error(d.error || "Failed to load organizations");
        const list = (d.organizations || []) as OrganizationRow[];
        setOrgs(list);
        setPendingInvites((d.pendingInvites || []) as PendingInviteRow[]);
        if (list.length > 0 && !selectedOrgId) {
          setSelectedOrgId(list[0].id);
        }
      } else if (tab === "keys") {
        const res = await fetch(`/api/v1/security/keys?projectId=${encodeURIComponent(project.id)}`);
        const d = await res.json();
        if (!res.ok) throw new Error(d.error || "Failed to load telemetry keys");
        setKeys(d.keys || []);
      } else if (tab === "audit") {
        const qs = new URLSearchParams({ projectId: project.id });
        if (selectedOrgId) qs.set("organizationId", selectedOrgId);
        const res = await fetch(`/api/v1/security/audit?${qs.toString()}`);
        const d = await res.json();
        if (!res.ok) throw new Error(d.error || "Failed to load audit log");
        setAuditLogs(d.logs || []);
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to load admin section");
    } finally {
      setLoading(false);
    }
  }, [tab, isDemo, project.id, selectedOrgId]);

  useEffect(() => {
    void loadSection();
  }, [loadSection]);

  const handleCreateOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isDemo || !newOrgName.trim()) return;
    setErrorMsg(null);
    const res = await fetch("/api/v1/security/orgs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "create_org", name: newOrgName.trim(), projectId: project.id }),
    });
    const d = await res.json();
    if (!res.ok) {
      setErrorMsg(d.error || "Failed to create organization");
      return;
    }
    setNewOrgName("");
    setSelectedOrgId(d.organizationId);
    setStatusMsg("Organization created and linked.");
    await loadSection();
  };

  const handleInviteMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isDemo || !selectedOrgId || (!inviteHandle.trim() && !inviteEmail.trim())) return;
    setErrorMsg(null);
    const res = await fetch("/api/v1/security/orgs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "invite_member",
        organizationId: selectedOrgId,
        githubUsername: inviteHandle.trim() || undefined,
        email: inviteEmail.trim() || undefined,
        role: inviteRole,
      }),
    });
    const d = await res.json();
    if (!res.ok) {
      setErrorMsg(d.error || "Failed to invite member");
      return;
    }
    setInviteHandle("");
    setInviteEmail("");
    setStatusMsg("Invitation created (pending member acceptance).");
    await loadSection();
  };

  const handleAcceptInvite = async (organizationId: string, memberId: string) => {
    if (isDemo) return;
    setErrorMsg(null);
    const res = await fetch("/api/v1/security/orgs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "accept_invite", organizationId, memberId }),
    });
    const d = await res.json();
    if (!res.ok) {
      setErrorMsg(d.error || "Failed to accept invitation");
      return;
    }
    setStatusMsg("Invitation accepted. Organization membership is now active.");
    await loadSection();
  };

  const handleRoleChange = async (organizationId: string, memberId: string, role: OrgRole) => {
    if (isDemo) return;
    const res = await fetch("/api/v1/security/orgs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "update_role", organizationId, memberId, role }),
    });
    if (res.ok) {
      setStatusMsg(`Updated member role to ${role}.`);
      await loadSection();
    }
  };

  const handleKeyAction = async (action: "generate" | "rotate" | "revoke", keyId?: string) => {
    if (isDemo) return;
    setErrorMsg(null);
    setRevealedKey(null);
    const res = await fetch("/api/v1/security/keys", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: project.id, action, keyId, name: newKeyName || undefined }),
    });
    const d = await res.json();
    if (!res.ok) {
      setErrorMsg(d.error || "API key update failed");
      return;
    }
    if (d.rawKey) setRevealedKey(d.rawKey);
    setNewKeyName("");
    await loadSection();
  };

  const handleVerifyPaginatedAuditChain = async () => {
    if (isDemo) return;
    setVerifyingChain(true);
    setErrorMsg(null);
    try {
      let cursorSeq = 0;
      let expectedPrev = "GENESIS";
      let totalChecked = 0;
      let head: ChainVerifyState["head"] = null;
      let complete = false;

      for (let page = 0; page < 20; page++) {
        const qs = new URLSearchParams();
        if (selectedOrgId) qs.set("organizationId", selectedOrgId);
        if (cursorSeq > 0) {
          qs.set("cursorSeq", String(cursorSeq));
          qs.set("expectedPrev", expectedPrev);
        }
        const res = await fetch(`/api/v1/security/audit/verify?${qs.toString()}`);
        const d = await res.json();
        if (!res.ok) throw new Error(d.error || "Verification request failed");

        totalChecked += Number(d.checked || 0);
        if (d.head) head = d.head;
        if (d.valid === false) {
          setVerifyState({
            valid: false,
            checked: totalChecked,
            complete: false,
            head,
            brokenAtId: d.brokenAtId,
            reason: d.reason,
          });
          return;
        }
        if (d.complete || !d.nextCursorSeq) {
          complete = true;
          break;
        }
        cursorSeq = Number(d.nextCursorSeq);
        expectedPrev = String(d.nextExpectedPrev || "GENESIS");
      }

      setVerifyState({
        valid: true,
        checked: totalChecked,
        complete,
        head,
      });
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Chain verification failed");
    } finally {
      setVerifyingChain(false);
    }
  };

  return (
    <WorkspaceShell
      currentProject={{ ...project, telemetryApiKey: project.telemetryApiKey }}
      projects={projects}
      storageTier={storageTier}
      customDomain={customDomain}
      isDemo={isDemo}
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-extrabold text-white flex items-center gap-2.5">
              <Building2 className="w-6 h-6 text-indigo-400" />
              <span>Organization, RBAC &amp; Enterprise Compliance Admin</span>
            </h1>
            <p className="text-xs text-zinc-400 mt-0.5">
              Unified control plane for Organizations, SAML/OIDC SSO, SCIM v2 provisioning, hash-chained audit verification, scoped API keys, and billing usage meters.
            </p>
          </div>
          {isDemo && (
            <span className="px-3 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-medium">
              Demo Read-Only View
            </span>
          )}
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap items-center gap-1.5 bg-zinc-900/90 p-1.5 rounded-2xl border border-zinc-800 w-fit">
          {(
            [
              { id: "rbac", label: "Orgs & RBAC", icon: Users },
              { id: "sso", label: "SSO & SCIM v2", icon: KeyRound },
              { id: "fleet", label: "Fleet, Policy & Deploy", icon: Laptop },
              { id: "audit", label: "Audit Chain Verify", icon: ScrollText },
              { id: "keys", label: "API Keys", icon: Key },
              { id: "billing", label: "Usage Meters", icon: CreditCard },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition ${
                  active
                    ? "bg-indigo-600 text-white shadow"
                    : "text-zinc-400 hover:text-white hover:bg-zinc-800/70"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {errorMsg && (
          <div className="p-3 rounded-xl bg-red-950/50 border border-red-500/40 text-xs text-red-200 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0 text-red-400" />
            <span>{errorMsg}</span>
          </div>
        )}
        {statusMsg && (
          <div className="p-3 rounded-xl bg-emerald-950/40 border border-emerald-500/40 text-xs text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
            <span>{statusMsg}</span>
          </div>
        )}

        {tab === "rbac" && (
          <div className="space-y-4">
            {pendingInvites.length > 0 && (
              <div className="p-4 rounded-2xl bg-indigo-950/30 border border-indigo-500/40 space-y-2.5">
                <div className="text-xs font-bold text-indigo-200">
                  Pending Organization Invitations ({pendingInvites.length})
                </div>
                <div className="space-y-2">
                  {pendingInvites.map((inv) => (
                    <div
                      key={inv.id}
                      className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-zinc-950/90 border border-zinc-800 text-xs"
                    >
                      <div>
                        <span className="font-semibold text-white">{inv.organizationName}</span>
                        <span className="ml-2 text-[11px] uppercase font-bold text-indigo-300">
                          {inv.role}
                        </span>
                        {inv.email && <span className="ml-2 text-zinc-400">({inv.email})</span>}
                      </div>
                      <button
                        type="button"
                        disabled={isDemo}
                        onClick={() => void handleAcceptInvite(inv.organizationId, inv.id)}
                        className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold disabled:opacity-50"
                      >
                        Accept Invitation
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <form
                onSubmit={handleCreateOrg}
                className="p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 space-y-3"
              >
                <div className="text-sm font-bold text-white">Create Organization</div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newOrgName}
                    onChange={(e) => setNewOrgName(e.target.value)}
                    placeholder="Organization Name (e.g., RitualDev Core)"
                    className="flex-1 px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white"
                  />
                  <button
                    type="submit"
                    disabled={isDemo || !newOrgName.trim()}
                    className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white flex items-center gap-1 disabled:opacity-50"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Create</span>
                  </button>
                </div>
              </form>

              <form
                onSubmit={handleInviteMember}
                className="p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 space-y-3"
              >
                <div className="text-sm font-bold text-white">Invite Member &amp; Assign RBAC Role</div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={inviteHandle}
                    onChange={(e) => setInviteHandle(e.target.value)}
                    placeholder="GitHub username"
                    className="px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white"
                  />
                  <input
                    type="email"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="Email (optional)"
                    className="px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white"
                  />
                  <select
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as OrgRole)}
                    className="px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white"
                  >
                    <option value="viewer">Viewer</option>
                    <option value="developer">Developer</option>
                    <option value="admin">Admin</option>
                    <option value="owner">Owner</option>
                  </select>
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={isDemo || !selectedOrgId}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white disabled:opacity-50"
                  >
                    Invite Member
                  </button>
                </div>
              </form>
            </div>

            {loading ? (
              <WidgetSkeleton variant="list" rows={3} />
            ) : orgs.length === 0 ? (
              <div className="p-6 rounded-2xl bg-zinc-900/80 border border-zinc-800 text-xs text-zinc-400">
                No organizations created yet. Create an organization above to manage RBAC members, SAML SSO, and workspace quotas.
              </div>
            ) : (
              <div className="space-y-3">
                {orgs.map((org) => (
                  <div key={org.id} className="p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 space-y-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="text-sm font-bold text-white">{org.name}</div>
                        <div className="text-[11px] font-mono text-zinc-500">
                          slug: {org.slug} &bull; role: {org.myRole}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedOrgId(org.id)}
                        className={`px-3 py-1 rounded-lg text-[11px] font-semibold border ${
                          selectedOrgId === org.id
                            ? "bg-indigo-600/25 border-indigo-500 text-indigo-200"
                            : "bg-zinc-950 border-zinc-800 text-zinc-400"
                        }`}
                      >
                        {selectedOrgId === org.id ? "Active Context" : "Select Org"}
                      </button>
                    </div>
                    <div className="divide-y divide-zinc-800/70">
                      {org.members.map((m) => (
                        <div key={m.id} className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div>
                            <span className="font-semibold text-white">@{m.githubUsername}</span>
                            {m.email && <span className="text-zinc-500 ml-2">{m.email}</span>}
                          </div>
                          <select
                            disabled={isDemo}
                            value={m.role}
                            onChange={(e) => void handleRoleChange(org.id, m.id, e.target.value as OrgRole)}
                            className="px-2.5 py-1 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-white"
                          >
                            <option value="viewer">Viewer</option>
                            <option value="developer">Developer</option>
                            <option value="admin">Admin</option>
                            <option value="owner">Owner</option>
                          </select>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === "sso" && <SsoScimPanel isDemo={isDemo} />}

        {tab === "audit" && (
          <div className="space-y-4">
            <div className="p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-sm font-bold text-white flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  <span>Paginated Cryptographic Audit Hash-Chain Verification</span>
                </div>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Verifies HMAC-SHA256 sequence continuity across chunks beyond 5,000 rows without skipping tail entries.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isDemo || verifyingChain}
                  onClick={handleVerifyPaginatedAuditChain}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white disabled:opacity-50"
                >
                  {verifyingChain ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                  <span>Verify Full Audit Chain</span>
                </button>
                {!isDemo && (
                  <a
                    href={`/api/v1/security/audit?projectId=${encodeURIComponent(project.id)}${selectedOrgId ? `&organizationId=${encodeURIComponent(selectedOrgId)}` : ""}&format=csv`}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-semibold text-zinc-200"
                  >
                    <FileDown className="w-3.5 h-3.5" />
                    <span>Export CSV</span>
                  </a>
                )}
              </div>
            </div>

            {verifyState && (
              <div
                className={`p-4 rounded-2xl border text-xs space-y-1 ${
                  verifyState.valid
                    ? "bg-emerald-950/35 border-emerald-500/40 text-emerald-200"
                    : "bg-red-950/40 border-red-500/40 text-red-200"
                }`}
              >
                <div className="font-bold">
                  {verifyState.valid
                    ? `Audit Chain Integrity Verified (${verifyState.checked.toLocaleString()} chained events)`
                    : `Audit Integrity Break at ${verifyState.brokenAtId || "unknown"}: ${verifyState.reason}`}
                </div>
                {verifyState.head && (
                  <div className="font-mono text-[11px] text-zinc-300 truncate">
                    Head Seq #{verifyState.head.seq} &bull; Hash: {verifyState.head.entryHash}
                  </div>
                )}
              </div>
            )}

            {loading ? (
              <WidgetSkeleton variant="list" rows={5} />
            ) : (
              <div className="rounded-2xl bg-zinc-900/90 border border-zinc-800 divide-y divide-zinc-800/70">
                {auditLogs.slice(0, 25).map((log) => (
                  <div key={log.id} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] uppercase font-bold ${
                          log.status === "denied"
                            ? "bg-red-500/20 text-red-300"
                            : "bg-emerald-500/15 text-emerald-300"
                        }`}
                      >
                        {log.status}
                      </span>
                      <span className="text-white font-semibold">{log.action}</span>
                      <span className="text-zinc-400">by @{log.actorUsername}</span>
                      <span className="text-zinc-500">({log.resourceType})</span>
                    </div>
                    <span className="text-[11px] text-zinc-500">{log.createdAt}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === "keys" && (
          <div className="space-y-4">
            <div className="p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={newKeyName}
                onChange={(e) => setNewKeyName(e.target.value)}
                placeholder="Scoped Key Label (e.g., Production Workers)"
                className="flex-1 min-w-[200px] px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white"
              />
              <button
                type="button"
                disabled={isDemo}
                onClick={() => void handleKeyAction("generate")}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white disabled:opacity-50"
              >
                Generate Scoped Key
              </button>
            </div>

            {revealedKey && (
              <div className="p-4 rounded-xl bg-amber-950/40 border border-amber-500/40 flex flex-wrap items-center justify-between gap-2 text-xs">
                <code className="font-mono text-amber-200 select-all">{revealedKey}</code>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(revealedKey);
                    setCopiedKey(true);
                    setTimeout(() => setCopiedKey(false), 1500);
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-zinc-900 text-white"
                >
                  {copiedKey ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedKey ? "Copied" : "Copy Once"}</span>
                </button>
              </div>
            )}

            {loading ? (
              <WidgetSkeleton variant="list" rows={3} />
            ) : (
              <div className="rounded-2xl bg-zinc-900/90 border border-zinc-800 divide-y divide-zinc-800/70">
                {keys.map((k) => (
                  <div key={k.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="space-y-0.5">
                      <div className="font-semibold text-white">{k.name}</div>
                      <div className="font-mono text-[11px] text-zinc-400">
                        {k.keyPrefix} &bull; {k.status}
                      </div>
                    </div>
                    {!isDemo && k.status === "active" && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleKeyAction("rotate", k.id)}
                          className="px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[11px]"
                        >
                          Rotate
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleKeyAction("revoke", k.id)}
                          className="px-2 py-1 rounded-lg bg-red-950/60 hover:bg-red-900/60 text-red-300"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === "fleet" && (
          <FleetConsolePanel
            orgs={orgs.map((o) => ({ id: o.id, name: o.name, slug: o.slug, role: o.myRole }))}
            projects={projects.map((p) => ({ id: p.id, name: p.name, slug: p.slug }))}
            activeProjectId={project.id}
            isDemo={isDemo}
          />
        )}

        {tab === "billing" && (
          <div className="space-y-4">
            <BillingQuotaMeters isDemo={isDemo} />
            <div className="flex justify-end">
              <Link
                href="/dashboard/revenue"
                className="px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-semibold text-white"
              >
                Open Full Revenue &amp; Plan Controls &rarr;
              </Link>
            </div>
          </div>
        )}
      </div>
    </WorkspaceShell>
  );
}
