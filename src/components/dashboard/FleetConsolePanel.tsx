"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  Cloud,
  Copy,
  Download,
  ExternalLink,
  KeyRound,
  Laptop,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldCheck,
  Terminal,
  Trash2,
} from "lucide-react";
import { MODULE_REGISTRY, type ModuleId } from "@/lib/modules/registry";
import type { StackPresetId } from "@/lib/dashboard/presets";
import {
  buildEnterpriseSigningCommands,
  buildSelfHostLaunchers,
  MANAGED_CONFIG_OS_PATHS,
} from "@/lib/fleet/mdm-payloads";

interface FleetOrgSummary {
  id: string;
  name: string;
  slug: string;
  role: string;
}

interface FleetProjectSummary {
  id: string;
  name: string;
  slug: string;
}

interface FleetTokenRow {
  id: string;
  label: string;
  tokenPrefix: string;
  projectId: string | null;
  status: string;
  maxDevices: number;
  enrolledCount: number;
  createdAt: string;
  lastUsedAt: string | null;
}

interface FleetDeviceRow {
  id: string;
  hostname: string;
  osPlatform: string;
  osVersion: string | null;
  arch: string;
  cliVersion: string;
  sdkVersion: string | null;
  username: string | null;
  status: string;
  lastSeenAt: string;
  enrolledAt: string;
  revokedAt: string | null;
}

interface MdmPayloadsBundle {
  managedJson: string;
  macosMobileConfig: string;
  macosInstallSh: string;
  windowsIntunePs1: string;
  linuxCurlSh: string;
  linuxAnsibleYaml: string;
}

interface OrgPolicyState {
  enforcePiiScrubbing: boolean;
  approvedPreset: StackPresetId;
  approvedModules: ModuleId[];
  mcpAllowedTools: string[];
  autoSyncGithubOrg: boolean;
  githubOrgLogin: string;
}

type FleetSubTab = "mdm" | "devices" | "policy" | "deploy";
type MdmArtifactTab = "macos_mobileconfig" | "macos_sh" | "windows_ps1" | "linux_sh" | "linux_ansible" | "managed_json";

const DEMO_DEVICES: FleetDeviceRow[] = [
  {
    id: "dev_demo_01",
    hostname: "eng-macbook-pro-01.corp.local",
    osPlatform: "darwin",
    osVersion: "15.2.0",
    arch: "arm64",
    cliVersion: "1.0.2",
    sdkVersion: "2.1.0",
    username: "a.sharma",
    status: "active",
    lastSeenAt: new Date(Date.now() - 4 * 60_000).toISOString(),
    enrolledAt: new Date(Date.now() - 14 * 86_400_000).toISOString(),
    revokedAt: null,
  },
  {
    id: "dev_demo_02",
    hostname: "win11-intune-ws-42.corp.local",
    osPlatform: "win32",
    osVersion: "10.0.26100",
    arch: "x64",
    cliVersion: "1.0.2",
    sdkVersion: "2.1.0",
    username: "m.chen",
    status: "active",
    lastSeenAt: new Date(Date.now() - 18 * 60_000).toISOString(),
    enrolledAt: new Date(Date.now() - 9 * 86_400_000).toISOString(),
    revokedAt: null,
  },
  {
    id: "dev_demo_03",
    hostname: "ubuntu-runner-node-08",
    osPlatform: "linux",
    osVersion: "6.8.0-45-generic",
    arch: "x64",
    cliVersion: "1.0.1",
    sdkVersion: null,
    username: "ci-agent",
    status: "revoked",
    lastSeenAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
    enrolledAt: new Date(Date.now() - 30 * 86_400_000).toISOString(),
    revokedAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
  },
];

const DEMO_MANAGED_JSON = `{
  "version": 1,
  "endpoint": "https://devpulse.ritualdev.in",
  "organizationId": "org_demo_enterprise",
  "organizationName": "RitualDev Enterprise",
  "projectId": "proj_demo_core",
  "projectSlug": "ritual-core",
  "orgEnrollmentToken": "dp_enroll_demo_replace_with_live_token",
  "policy": {
    "enforcePiiScrubbing": true,
    "approvedPreset": "saas",
    "approvedModules": ["overview", "crashes", "traces", "logs", "defense", "security"],
    "mcpAllowedTools": ["query_crashes", "list_projects", "release_gate"]
  }
}
`;

export function FleetConsolePanel({
  orgs,
  projects,
  activeProjectId,
  isDemo = false,
}: {
  orgs: FleetOrgSummary[];
  projects: FleetProjectSummary[];
  activeProjectId: string;
  isDemo?: boolean;
}) {
  const [subTab, setSubTab] = useState<FleetSubTab>("mdm");
  const [selectedOrgId, setSelectedOrgId] = useState<string>("");
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const effectiveOrgId = selectedOrgId || orgs[0]?.id || "";
  const effectiveProjectId = selectedProjectId || activeProjectId || projects[0]?.id || "";
  const [banner, setBanner] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // MDM tokens & generated payloads
  const [tokens, setTokens] = useState<FleetTokenRow[]>([]);
  const [tokenLabel, setTokenLabel] = useState("Laptop Fleet Zero-Touch (Jamf / Intune / Ansible)");
  const [maxDevices, setMaxDevices] = useState(1000);
  const [mintingToken, setMintingToken] = useState(false);
  const [latestRawToken, setLatestRawToken] = useState<string | null>(null);
  const [mdmPayloads, setMdmPayloads] = useState<MdmPayloadsBundle | null>(null);
  const [mdmArtifactTab, setMdmArtifactTab] = useState<MdmArtifactTab>("macos_mobileconfig");

  // Fleet devices
  const DEVICE_PAGE_SIZE = 100;
  const [devices, setDevices] = useState<FleetDeviceRow[]>(isDemo ? DEMO_DEVICES : []);
  const [deviceTotal, setDeviceTotal] = useState(isDemo ? 1000 : 0);
  const [deviceFilteredTotal, setDeviceFilteredTotal] = useState(isDemo ? DEMO_DEVICES.length : 0);
  const [deviceOffset, setDeviceOffset] = useState(0);
  const [activeDeviceCount, setActiveDeviceCount] = useState(isDemo ? 992 : 0);
  const [revokedDeviceCount, setRevokedDeviceCount] = useState(isDemo ? 8 : 0);
  const [deviceSearch, setDeviceSearch] = useState("");
  const [deviceStatusFilter, setDeviceStatusFilter] = useState<"all" | "active" | "revoked">("all");
  const [loadingDevices, setLoadingDevices] = useState(false);
  const [busyDeviceId, setBusyDeviceId] = useState<string | null>(null);

  // Org policy
  const [policy, setPolicy] = useState<OrgPolicyState>({
    enforcePiiScrubbing: true,
    approvedPreset: "saas",
    approvedModules: ["overview", "crashes", "traces", "logs", "defense", "security", "settings"],
    mcpAllowedTools: [],
    autoSyncGithubOrg: false,
    githubOrgLogin: "",
  });
  const [mcpToolsText, setMcpToolsText] = useState("");
  const [applyToOrgProjects, setApplyToOrgProjects] = useState(true);
  const [savingPolicy, setSavingPolicy] = useState(false);

  const hostOrigin =
    typeof window !== "undefined" && window.location.origin
      ? window.location.origin
      : "https://devpulse.ritualdev.in";

  const selfHostLaunchers = useMemo(() => buildSelfHostLaunchers(hostOrigin), [hostOrigin]);
  const signingCommands = useMemo(() => buildEnterpriseSigningCommands("1.0.2"), []);

  const copyText = (id: string, value: string) => {
    if (!navigator.clipboard) return;
    void navigator.clipboard.writeText(value);
    setCopiedKey(id);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  const downloadFile = (filename: string, contents: string, mime = "text/plain;charset=utf-8") => {
    const blob = new Blob([contents], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const fetchTokensData = useCallback(async (orgId: string) => {
    if (isDemo || !orgId) return null;
    try {
      const res = await fetch(`/api/v1/fleet/tokens?organizationId=${encodeURIComponent(orgId)}`, {
        cache: "no-store",
      });
      if (!res.ok) return null;
      const data = await res.json();
      return (data.tokens ?? []) as FleetTokenRow[];
    } catch {
      return null;
    }
  }, [isDemo]);

  const loadTokens = useCallback(async () => {
    const next = await fetchTokensData(effectiveOrgId);
    if (next) setTokens(next);
  }, [effectiveOrgId, fetchTokensData]);

  const fetchDevicesData = useCallback(async (
    orgId: string,
    search: string,
    status: "all" | "active" | "revoked",
    offset: number
  ) => {
    if (isDemo) {
      const q = search.trim().toLowerCase();
      const filtered = DEMO_DEVICES.filter((d) => {
        if (status !== "all" && d.status !== status) return false;
        if (!q) return true;
        return (
          d.hostname.toLowerCase().includes(q) ||
          (d.username || "").toLowerCase().includes(q) ||
          d.osPlatform.toLowerCase().includes(q)
        );
      });
      return {
        devices: filtered,
        total: 1000,
        filteredTotal: filtered.length,
        activeCount: 992,
        revokedCount: 8,
      };
    }
    if (!orgId) return null;
    const params = new URLSearchParams({
      organizationId: orgId,
      status,
      limit: String(DEVICE_PAGE_SIZE),
      offset: String(offset),
    });
    if (search.trim()) params.set("q", search.trim());
    const res = await fetch(`/api/v1/fleet/devices?${params.toString()}`, { cache: "no-store" });
    if (!res.ok) return null;
    const data = await res.json();
    return {
      devices: (data.devices ?? []) as FleetDeviceRow[],
      total: Number(data.total ?? 0),
      filteredTotal: Number(data.filteredTotal ?? data.total ?? 0),
      activeCount: Number(data.activeCount ?? 0),
      revokedCount: Number(data.revokedCount ?? 0),
    };
  }, [isDemo]);

  const loadDevices = useCallback(async () => {
    if (!isDemo) setLoadingDevices(true);
    try {
      const res = await fetchDevicesData(effectiveOrgId, deviceSearch, deviceStatusFilter, deviceOffset);
      if (res) {
        setDevices(res.devices);
        setDeviceTotal(res.total);
        setDeviceFilteredTotal(res.filteredTotal);
        setActiveDeviceCount(res.activeCount);
        setRevokedDeviceCount(res.revokedCount);
      }
    } finally {
      if (!isDemo) setLoadingDevices(false);
    }
  }, [deviceOffset, deviceSearch, deviceStatusFilter, effectiveOrgId, fetchDevicesData, isDemo]);

  const fetchOrgPolicyData = useCallback(async (orgId: string) => {
    if (isDemo || !orgId) return null;
    try {
      const res = await fetch(`/api/v1/security/org-policy?organizationId=${encodeURIComponent(orgId)}`, {
        cache: "no-store",
      });
      if (!res.ok) return null;
      const data = await res.json();
      return data.policy ?? null;
    } catch {
      return null;
    }
  }, [isDemo]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [nextTokens, nextDevices, nextPolicy] = await Promise.all([
        fetchTokensData(effectiveOrgId),
        fetchDevicesData(effectiveOrgId, deviceSearch, deviceStatusFilter, deviceOffset),
        fetchOrgPolicyData(effectiveOrgId),
      ]);
      if (cancelled) return;
      if (nextTokens) setTokens(nextTokens);
      if (nextDevices) {
        setDevices(nextDevices.devices);
        setDeviceTotal(nextDevices.total);
        setDeviceFilteredTotal(nextDevices.filteredTotal);
        setActiveDeviceCount(nextDevices.activeCount);
        setRevokedDeviceCount(nextDevices.revokedCount);
      }
      if (nextPolicy) {
        setPolicy({
          enforcePiiScrubbing: nextPolicy.enforcePiiScrubbing !== false,
          approvedPreset: nextPolicy.approvedPreset || "saas",
          approvedModules: Array.isArray(nextPolicy.approvedModules) ? nextPolicy.approvedModules : [],
          mcpAllowedTools: Array.isArray(nextPolicy.mcpAllowedTools) ? nextPolicy.mcpAllowedTools : [],
          autoSyncGithubOrg: nextPolicy.autoSyncGithubOrg === true,
          githubOrgLogin: nextPolicy.githubOrgLogin || "",
        });
        setMcpToolsText(
          Array.isArray(nextPolicy.mcpAllowedTools) ? nextPolicy.mcpAllowedTools.join(", ") : ""
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    deviceOffset,
    deviceSearch,
    deviceStatusFilter,
    effectiveOrgId,
    fetchDevicesData,
    fetchOrgPolicyData,
    fetchTokensData,
  ]);

  const handleMintToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isDemo) {
      setBanner({ kind: "err", text: "Demo mode uses read-only sample MDM artifacts. Sign in as Org Owner/Admin to mint live tokens." });
      return;
    }
    if (!effectiveOrgId || !effectiveProjectId) {
      setBanner({ kind: "err", text: "Select an organization and default project first." });
      return;
    }
    setMintingToken(true);
    setBanner(null);
    try {
      const res = await fetch("/api/v1/fleet/tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId: effectiveOrgId,
          projectId: effectiveProjectId,
          label: tokenLabel.trim() || "Enterprise Workstation Fleet",
          maxDevices,
          endpoint: hostOrigin,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ kind: "err", text: data.error || "Failed to mint MDM enrollment token." });
        return;
      }
      setLatestRawToken(data.token?.rawToken ?? null);
      setMdmPayloads(data.mdmPayloads ?? null);
      setBanner({
        kind: "ok",
        text: "Minted 1-click MDM enrollment token & populated macOS/Windows/Linux rollout payloads.",
      });
      await loadTokens();
    } finally {
      setMintingToken(false);
    }
  };

  const handleRevokeToken = async (tokenId: string) => {
    if (isDemo || !effectiveOrgId) return;
    const res = await fetch(
      `/api/v1/fleet/tokens?id=${encodeURIComponent(tokenId)}&organizationId=${encodeURIComponent(effectiveOrgId)}`,
      { method: "DELETE" }
    );
    if (res.ok) {
      setBanner({ kind: "ok", text: "Enrollment token revoked and recorded to immutable Audit Log." });
      await loadTokens();
    }
  };

  const handleDeviceAction = async (deviceId: string, action: "revoke" | "restore") => {
    if (isDemo) {
      setBanner({ kind: "err", text: "Device revocation is disabled in Demo mode." });
      return;
    }
    if (!effectiveOrgId) return;
    setBusyDeviceId(deviceId);
    setBanner(null);
    try {
      const res = await fetch("/api/v1/fleet/devices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId: effectiveOrgId, deviceId, action }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ kind: "err", text: data.error || `Failed to ${action} device.` });
        return;
      }
      setBanner({
        kind: "ok",
        text:
          action === "revoke"
            ? "Workstation revoked and its machine telemetry key invalidated in Audit Log."
            : "Workstation access restored (run `devpulse fleet-enroll --rotate` on the machine to issue a fresh key).",
      });
      await loadDevices();
    } finally {
      setBusyDeviceId(null);
    }
  };

  const handleSaveOrgPolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isDemo) {
      setBanner({ kind: "err", text: "Sign in as Org Owner/Admin to save org-policy.json." });
      return;
    }
    if (!effectiveOrgId) return;
    setSavingPolicy(true);
    setBanner(null);
    const parsedTools = mcpToolsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    try {
      const res = await fetch("/api/v1/security/org-policy", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId: effectiveOrgId,
          enforcePiiScrubbing: policy.enforcePiiScrubbing,
          approvedPreset: policy.approvedPreset,
          approvedModules: policy.approvedModules,
          mcpAllowedTools: parsedTools.length > 0 ? parsedTools : null,
          autoSyncGithubOrg: policy.autoSyncGithubOrg,
          githubOrgLogin: policy.githubOrgLogin.trim() || null,
          applyToOrgProjects,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ kind: "err", text: data.error || "Failed to update organization policy." });
        return;
      }
      setBanner({
        kind: "ok",
        text: applyToOrgProjects
          ? `Org policy saved and enforced across ${data.appliedProjects ?? data.propagatedProjectCount ?? 0} org project(s).`
          : "Org policy saved.",
      });
    } finally {
      setSavingPolicy(false);
    }
  };

  const activeMdmArtifact = useMemo(() => {
    const bundle = mdmPayloads;
    if (!bundle) {
      return {
        filename: "managed.json",
        mime: "application/json",
        content: DEMO_MANAGED_JSON,
        note: "Sample managed.json preview — mint a live Org Enrollment Token above to render signed .mobileconfig, Intune .ps1, and Ansible playbooks with your org token.",
      };
    }
    switch (mdmArtifactTab) {
      case "macos_mobileconfig":
        return {
          filename: "devpulse-enterprise.mobileconfig",
          mime: "application/x-apple-aspen-config",
          content: bundle.macosMobileConfig,
          note: `Jamf Pro / Kandji profile targeting ${MANAGED_CONFIG_OS_PATHS.macos}`,
        };
      case "macos_sh":
        return {
          filename: "install-devpulse-macos.sh",
          mime: "text/x-shellscript",
          content: bundle.macosInstallSh,
          note: `Homebrew / CLI script writing ${MANAGED_CONFIG_OS_PATHS.macos}`,
        };
      case "windows_ps1":
        return {
          filename: "install-devpulse-intune.ps1",
          mime: "text/plain",
          content: bundle.windowsIntunePs1,
          note: `Microsoft Intune / GPO PowerShell installer writing ${MANAGED_CONFIG_OS_PATHS.windows}`,
        };
      case "linux_sh":
        return {
          filename: "install-devpulse-linux.sh",
          mime: "text/x-shellscript",
          content: bundle.linuxCurlSh,
          note: `Zero-touch Linux bash installer writing ${MANAGED_CONFIG_OS_PATHS.linux}`,
        };
      case "linux_ansible":
        return {
          filename: "devpulse-fleet.yml",
          mime: "text/yaml",
          content: bundle.linuxAnsibleYaml,
          note: `Ansible playbook deploying @ritualdev-lab/devpulse-cli + ${MANAGED_CONFIG_OS_PATHS.linux}`,
        };
      default:
        return {
          filename: "managed.json",
          mime: "application/json",
          content: bundle.managedJson,
          note: "Universal MDM managed configuration JSON pushed to workstations.",
        };
    }
  }, [mdmArtifactTab, mdmPayloads]);

  return (
    <div className="space-y-5">
      {/* Scope & Quick Sub-Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-zinc-900/90 border border-zinc-800 p-4">
        <div className="flex flex-wrap items-center gap-3">
          {orgs.length > 0 && (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-zinc-300 font-medium">Organization:</span>
              <select
                aria-label="Select organization for fleet policy"
                value={effectiveOrgId}
                onChange={(e) => {
                  setSelectedOrgId(e.target.value);
                  setDeviceOffset(0);
                }}
                className="px-3 py-1.5 rounded-xl bg-zinc-950 border border-zinc-700 text-zinc-100 text-xs"
              >
                {orgs.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name} ({o.role})
                  </option>
                ))}
              </select>
            </div>
          )}

          {projects.length > 0 && (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-zinc-300 font-medium">Default Project:</span>
              <select
                aria-label="Select default project for MDM payloads"
                value={effectiveProjectId}
                onChange={(e) => setSelectedProjectId(e.target.value)}
                className="px-3 py-1.5 rounded-xl bg-zinc-950 border border-zinc-700 text-zinc-100 text-xs"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 bg-zinc-950 p-1 rounded-xl border border-zinc-800">
          {(
            [
              { id: "mdm", label: "MDM 1-Click Rollout", icon: Terminal },
              { id: "devices", label: "Fleet Inventory", icon: Laptop },
              { id: "policy", label: "Org Policy JSON", icon: ShieldCheck },
              { id: "deploy", label: "Cloud & Self-Host", icon: Cloud },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = subTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSubTab(item.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  active
                    ? "bg-violet-600 text-white"
                    : "text-zinc-300 hover:text-white hover:bg-zinc-900"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {banner && (
        <div
          className={`px-4 py-2.5 rounded-xl border text-xs ${
            banner.kind === "ok"
              ? "bg-emerald-950/60 border-emerald-700/60 text-emerald-200"
              : "bg-red-950/60 border-red-700/60 text-red-200"
          }`}
        >
          {banner.text}
        </div>
      )}

      {/* Sub-Tab 1: MDM / Zero-Touch Fleet Enrollment */}
      {subTab === "mdm" && (
        <div className="space-y-4">
          <form
            onSubmit={handleMintToken}
            className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-white">
                  Zero-Touch MDM Rollout (Jamf Pro, Kandji, Microsoft Intune, Ansible)
                </h2>
                <p className="text-xs text-zinc-400">
                  Push one <code className="text-violet-300">managed.json</code> payload to 1,000+ employee
                  laptops — machines auto-enroll via <code className="text-zinc-200">POST /api/v1/fleet/enroll</code>{" "}
                  without manual login or key pasting.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-end gap-3">
              <label className="flex-1 min-w-[220px] space-y-1 text-xs">
                <span className="text-zinc-300">Enrollment Batch Label</span>
                <input
                  value={tokenLabel}
                  onChange={(e) => setTokenLabel(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-700 text-zinc-100 text-xs"
                />
              </label>

              <label className="w-36 space-y-1 text-xs">
                <span className="text-zinc-300">Max Workstations</span>
                <input
                  type="number"
                  min={1}
                  max={50000}
                  value={maxDevices}
                  onChange={(e) => setMaxDevices(Number(e.target.value) || 1000)}
                  className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-700 text-zinc-100 text-xs"
                />
              </label>

              <button
                type="submit"
                disabled={mintingToken}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-60 text-white text-xs font-semibold"
              >
                {mintingToken ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                <span>Mint MDM Token &amp; Payloads</span>
              </button>
            </div>
          </form>

          {latestRawToken && (
            <div className="rounded-xl bg-emerald-950/50 border border-emerald-700/60 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-100">
              <div className="space-y-0.5">
                <div className="font-semibold">Org Enrollment Token generated (copy or push via MDM payloads below):</div>
                <code className="font-mono text-emerald-300">{latestRawToken}</code>
              </div>
              <button
                type="button"
                onClick={() => copyText("raw-enroll-token", latestRawToken)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-700 text-white text-xs"
              >
                {copiedKey === "raw-enroll-token" ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedKey === "raw-enroll-token" ? "Copied" : "Copy Token"}</span>
              </button>
            </div>
          )}

          {/* OS Artifact Viewer */}
          <div className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: "macos_mobileconfig", label: "macOS .mobileconfig" },
                    { id: "macos_sh", label: "macOS Homebrew .sh" },
                    { id: "windows_ps1", label: "Windows Intune .ps1" },
                    { id: "linux_sh", label: "Linux curl .sh" },
                    { id: "linux_ansible", label: "Linux Ansible YAML" },
                    { id: "managed_json", label: "managed.json" },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setMdmArtifactTab(item.id)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                      mdmArtifactTab === item.id
                        ? "bg-zinc-800 text-white border border-zinc-600"
                        : "text-zinc-300 hover:text-white bg-zinc-950 border border-zinc-800"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => copyText("mdm-artifact", activeMdmArtifact.content)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs"
                >
                  {copiedKey === "mdm-artifact" ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedKey === "mdm-artifact" ? "Copied" : "Copy"}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadFile(activeMdmArtifact.filename, activeMdmArtifact.content, activeMdmArtifact.mime)
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </button>
              </div>
            </div>

            <p className="text-xs text-zinc-400">{activeMdmArtifact.note}</p>

            <pre
              tabIndex={0}
              className="rounded-xl bg-zinc-950 border border-zinc-800 p-3 text-[11px] font-mono text-zinc-200 max-h-64 overflow-y-auto overflow-x-auto"
            >
              {activeMdmArtifact.content}
            </pre>
          </div>

          {/* Active Org Enrollment Tokens */}
          {tokens.length > 0 && (
            <div className="rounded-2xl bg-zinc-900/90 border border-zinc-800 divide-y divide-zinc-800/80">
              {tokens.map((t) => (
                <div key={t.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="space-y-0.5">
                    <div className="font-semibold text-white flex items-center gap-2">
                      <KeyRound className="w-3.5 h-3.5 text-violet-400" />
                      <span>{t.label}</span>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] ${
                          t.status === "active"
                            ? "bg-emerald-950 text-emerald-300 border border-emerald-800/60"
                            : "bg-red-950 text-red-300 border border-red-800/60"
                        }`}
                      >
                        {t.status}
                      </span>
                    </div>
                    <div className="text-zinc-400 font-mono text-[11px]">
                      {t.tokenPrefix} &bull; {t.enrolledCount} / {t.maxDevices} devices enrolled
                    </div>
                  </div>
                  {t.status === "active" && !isDemo && (
                    <button
                      type="button"
                      onClick={() => void handleRevokeToken(t.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-red-950/70 hover:bg-red-900/70 text-red-200 text-xs"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Revoke Token</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Sub-Tab 2: Enrolled Fleet Inventory */}
      {subTab === "devices" && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-3.5">
              <div className="text-xs text-zinc-400">Active Workstations</div>
              <div className="text-xl font-bold text-emerald-400 mt-1">{activeDeviceCount}</div>
            </div>
            <div className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-3.5">
              <div className="text-xs text-zinc-400">Revoked Workstations</div>
              <div className="text-xl font-bold text-rose-400 mt-1">{revokedDeviceCount}</div>
            </div>
            <div className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-3.5">
              <div className="text-xs text-zinc-400">Fleet Rows Loaded</div>
              <div className="text-xl font-bold text-white mt-1">{deviceTotal}</div>
            </div>
          </div>

          <div className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 flex-1">
                <input
                  aria-label="Search enrolled workstations by hostname, user, or OS"
                  value={deviceSearch}
                  onChange={(e) => {
                    setDeviceSearch(e.target.value);
                    setDeviceOffset(0);
                  }}
                  placeholder="Filter by hostname, username, OS..."
                  className="flex-1 min-w-[200px] px-3 py-1.5 rounded-xl bg-zinc-950 border border-zinc-700 text-zinc-100 text-xs"
                />
                <select
                  aria-label="Filter devices by status"
                  value={deviceStatusFilter}
                  onChange={(e) => {
                    setDeviceStatusFilter(e.target.value as "all" | "active" | "revoked");
                    setDeviceOffset(0);
                  }}
                  className="px-3 py-1.5 rounded-xl bg-zinc-950 border border-zinc-700 text-zinc-100 text-xs"
                >
                  <option value="all">All Statuses</option>
                  <option value="active">Active Only</option>
                  <option value="revoked">Revoked Only</option>
                </select>
              </div>
              <button
                type="button"
                onClick={() => void loadDevices()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-white text-xs"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingDevices ? "animate-spin" : ""}`} />
                <span>Refresh</span>
              </button>
            </div>

            <div
              tabIndex={0}
              className="overflow-x-auto max-h-96 overflow-y-auto rounded-xl border border-zinc-800"
            >
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-zinc-950 text-zinc-300 sticky top-0">
                  <tr>
                    <th className="px-3 py-2.5 font-semibold">Hostname</th>
                    <th className="px-3 py-2.5 font-semibold">OS / Arch</th>
                    <th className="px-3 py-2.5 font-semibold">Developer</th>
                    <th className="px-3 py-2.5 font-semibold">CLI / SDK</th>
                    <th className="px-3 py-2.5 font-semibold">Last Check-In</th>
                    <th className="px-3 py-2.5 font-semibold">Status</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/80 bg-zinc-900/40">
                  {devices.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-6 text-center text-zinc-400">
                        No enrolled workstations yet. Mint a Zero-Touch MDM token and push it via Jamf, Intune, or Ansible.
                      </td>
                    </tr>
                  ) : (
                    devices.map((d) => (
                      <tr key={d.id} className="hover:bg-zinc-800/40">
                        <td className="px-3 py-2.5 font-mono text-white">{d.hostname}</td>
                        <td className="px-3 py-2.5 text-zinc-300">
                          {d.osPlatform} ({d.arch})
                        </td>
                        <td className="px-3 py-2.5 text-zinc-300">{d.username || "system"}</td>
                        <td className="px-3 py-2.5 font-mono text-zinc-300">
                          v{d.cliVersion}
                          {d.sdkVersion ? ` / sdk ${d.sdkVersion}` : ""}
                        </td>
                        <td className="px-3 py-2.5 text-zinc-400">
                          {new Date(d.lastSeenAt).toLocaleString()}
                        </td>
                        <td className="px-3 py-2.5">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[11px] font-medium ${
                              d.status === "active"
                                ? "bg-emerald-950 text-emerald-300 border border-emerald-800/60"
                                : "bg-red-950 text-red-300 border border-red-800/60"
                            }`}
                          >
                            {d.status}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          {d.status === "active" ? (
                            <button
                              type="button"
                              disabled={busyDeviceId === d.id}
                              onClick={() => void handleDeviceAction(d.id, "revoke")}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-950/70 hover:bg-red-900/70 text-red-200 text-xs"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Revoke</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={busyDeviceId === d.id}
                              onClick={() => void handleDeviceAction(d.id, "restore")}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>Restore</span>
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {deviceFilteredTotal > DEVICE_PAGE_SIZE && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-zinc-300">
                <span>
                  Showing {Math.min(deviceFilteredTotal, deviceOffset + 1)}–
                  {Math.min(deviceFilteredTotal, deviceOffset + devices.length)} of {deviceFilteredTotal}{" "}
                  workstations
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={deviceOffset === 0}
                    onClick={() => setDeviceOffset((prev) => Math.max(0, prev - DEVICE_PAGE_SIZE))}
                    className="px-3 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 text-zinc-100"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={deviceOffset + devices.length >= deviceFilteredTotal}
                    onClick={() => setDeviceOffset((prev) => prev + DEVICE_PAGE_SIZE)}
                    className="px-3 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 text-zinc-100"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Sub-Tab 3: Org-Wide Policy Inheritance (org-policy.json) */}
      {subTab === "policy" && (
        <form
          onSubmit={handleSaveOrgPolicy}
          className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-white">
                Organization Policy Inheritance (<code className="text-violet-300">org-policy.json</code>)
              </h2>
              <p className="text-xs text-zinc-400">
                Lock organization-wide defaults across projects, CLI workstations, and MCP AI sessions.
              </p>
            </div>
            {!isDemo && effectiveOrgId && (
              <a
                href={`/api/v1/security/org-policy?organizationId=${encodeURIComponent(effectiveOrgId)}&download=1`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download org-policy.json</span>
              </a>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <label className="flex items-start gap-2.5 rounded-xl bg-zinc-950 border border-zinc-800 p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={policy.enforcePiiScrubbing}
                onChange={(e) => setPolicy((p) => ({ ...p, enforcePiiScrubbing: e.target.checked }))}
                className="mt-0.5 rounded border-zinc-600"
              />
              <div>
                <div className="font-semibold text-white">Enforce Mandatory PII Scrubbing</div>
                <div className="text-zinc-400">
                  Force Bearer/JWT/email/credit-card redaction on all ingested envelopes and OTel spans.
                </div>
              </div>
            </label>

            <label className="space-y-1 rounded-xl bg-zinc-950 border border-zinc-800 p-3 block">
              <span className="font-semibold text-white block">Approved Stack Preset</span>
              <select
                aria-label="Approved organization stack preset"
                value={policy.approvedPreset}
                onChange={(e) => setPolicy((p) => ({ ...p, approvedPreset: e.target.value as StackPresetId }))}
                className="w-full px-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-700 text-zinc-100 text-xs"
              >
                <option value="saas">SaaS Web App (Errors, Traces, Uptime, Revenue)</option>
                <option value="package">Package / OSS Library (npm, PyPI, Git, Security)</option>
                <option value="desktop">Desktop / Native App (SymCache, Releases, Feedback)</option>
                <option value="mcp">AI &amp; MCP Server (MCP Agent Analytics, Defense, Logs)</option>
              </select>
            </label>
          </div>

          <div className="space-y-2 text-xs">
            <div className="font-semibold text-white">Approved Modules for Organization Projects</div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {MODULE_REGISTRY.map((mod) => {
                const checked = policy.approvedModules.includes(mod.id);
                return (
                  <label
                    key={mod.id}
                    className={`flex items-center gap-2 px-2.5 py-2 rounded-xl border cursor-pointer ${
                      checked
                        ? "bg-violet-950/40 border-violet-700/60 text-white"
                        : "bg-zinc-950 border-zinc-800 text-zinc-300"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) =>
                        setPolicy((p) => ({
                          ...p,
                          approvedModules: e.target.checked
                            ? Array.from(new Set([...p.approvedModules, mod.id]))
                            : p.approvedModules.filter((id) => id !== mod.id),
                        }))
                      }
                    />
                    <span>{mod.label}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <label className="space-y-1">
              <span className="font-semibold text-white block">Allowed MCP Tools (comma-separated, blank = unrestricted)</span>
              <input
                value={mcpToolsText}
                onChange={(e) => setMcpToolsText(e.target.value)}
                placeholder="query_crashes, list_projects, release_gate"
                className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-700 text-zinc-100 text-xs"
              />
            </label>

            <div className="space-y-2 rounded-xl bg-zinc-950 border border-zinc-800 p-3">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={policy.autoSyncGithubOrg}
                  onChange={(e) => setPolicy((p) => ({ ...p, autoSyncGithubOrg: e.target.checked }))}
                />
                <span className="font-semibold text-white">Auto-Sync New GitHub Org Repositories</span>
              </label>
              <input
                aria-label="GitHub organization login for automatic repo sync"
                value={policy.githubOrgLogin}
                onChange={(e) => setPolicy((p) => ({ ...p, githubOrgLogin: e.target.value }))}
                placeholder="RitualDev-Lab"
                className="w-full px-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-700 text-zinc-100 text-xs"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="flex items-center gap-2 text-xs text-zinc-200 cursor-pointer">
              <input
                type="checkbox"
                checked={applyToOrgProjects}
                onChange={(e) => setApplyToOrgProjects(e.target.checked)}
              />
              <span>Propagate policy immediately to all existing projects in this organization</span>
            </label>

            <button
              type="submit"
              disabled={savingPolicy}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-60 text-white text-xs font-semibold"
            >
              {savingPolicy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
              <span>Save &amp; Lock Org Policy</span>
            </button>
          </div>
        </form>
      )}

      {/* Sub-Tab 4: One-Click Cloud / Self-Host Launchers */}
      {subTab === "deploy" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Cloud className="w-4 h-4 text-amber-400" />
                <span>Deploy to Cloudflare Workers</span>
              </div>
              <a
                href={selfHostLaunchers.cloudflareDeployUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-zinc-950 text-xs font-semibold"
              >
                <span>Deploy Button</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
            <p className="text-xs text-zinc-400">
              One-click isolated Cloudflare Workers + Turso edge deployment using your company account.
            </p>
            <div className="relative">
              <pre tabIndex={0} className="rounded-xl bg-zinc-950 border border-zinc-800 p-3 text-[11px] font-mono text-zinc-200 overflow-x-auto">
                {selfHostLaunchers.cloudflareCliCmd}
              </pre>
              <button
                type="button"
                onClick={() => copyText("cf-cli", selfHostLaunchers.cloudflareCliCmd)}
                className="mt-2 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-white"
              >
                {copiedKey === "cf-cli" ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedKey === "cf-cli" ? "Copied" : "Copy CLI Commands"}</span>
              </button>
            </div>
          </div>

          <div className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-4 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Terminal className="w-4 h-4 text-emerald-400" />
              <span>One-Line Docker Compose Self-Host</span>
            </div>
            <p className="text-xs text-zinc-400">
              Stands up DevPulse + local libsql-server SQLite/Turso in minutes inside a company VPC VM.
            </p>
            <pre tabIndex={0} className="rounded-xl bg-zinc-950 border border-zinc-800 p-3 text-[11px] font-mono text-zinc-200 overflow-x-auto">
              {selfHostLaunchers.dockerOneLinerSh}
            </pre>
            <button
              type="button"
              onClick={() => copyText("docker-one-liner", selfHostLaunchers.dockerOneLinerSh)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-white"
            >
              {copiedKey === "docker-one-liner" ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copiedKey === "docker-one-liner" ? "Copied" : "Copy curl | bash"}</span>
            </button>
          </div>

          <div className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-4 space-y-3 lg:col-span-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Server className="w-4 h-4 text-violet-400" />
              <span>Kubernetes Helm OCI &amp; Air-Gapped Zero-Egress Registry</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-2">
                <div className="text-xs font-medium text-zinc-300">Standard GHCR OCI Chart</div>
                <pre tabIndex={0} className="rounded-xl bg-zinc-950 border border-zinc-800 p-3 text-[11px] font-mono text-zinc-200 overflow-x-auto">
                  {selfHostLaunchers.helmOciInstallCmd}
                </pre>
                <button
                  type="button"
                  onClick={() => copyText("helm-oci", selfHostLaunchers.helmOciInstallCmd)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-white"
                >
                  {copiedKey === "helm-oci" ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedKey === "helm-oci" ? "Copied" : "Copy Helm OCI"}</span>
                </button>
              </div>
              <div className="space-y-2">
                <div className="text-xs font-medium text-zinc-300">Air-Gapped Zero-Egress Chart</div>
                <pre tabIndex={0} className="rounded-xl bg-zinc-950 border border-zinc-800 p-3 text-[11px] font-mono text-zinc-200 overflow-x-auto">
                  {selfHostLaunchers.helmAirgapInstallCmd}
                </pre>
                <button
                  type="button"
                  onClick={() => copyText("helm-airgap", selfHostLaunchers.helmAirgapInstallCmd)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-white"
                >
                  {copiedKey === "helm-airgap" ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedKey === "helm-airgap" ? "Copied" : "Copy Air-Gap Helm"}</span>
                </button>
              </div>
            </div>
          </div>

          <div className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-4 space-y-3 lg:col-span-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <span>Enterprise Code Signing &amp; Cosign Provenance Verification</span>
            </div>
            <p className="text-xs text-zinc-400">
              Sign MDM profiles &amp; installers with your corporate Apple Developer / Windows Authenticode certs, and verify GHCR Helm OCI chart signatures with Sigstore Cosign.
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="space-y-2">
                <div className="text-xs font-medium text-zinc-300">macOS .mobileconfig / .pkg Signing</div>
                <pre tabIndex={0} className="rounded-xl bg-zinc-950 border border-zinc-800 p-3 text-[11px] font-mono text-zinc-200 overflow-x-auto">
                  {signingCommands.macosMobileconfigSignCmd}
                </pre>
                <button
                  type="button"
                  onClick={() => copyText("sign-macos", signingCommands.macosMobileconfigSignCmd)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-white"
                >
                  {copiedKey === "sign-macos" ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedKey === "sign-macos" ? "Copied" : "Copy macOS CMS"}</span>
                </button>
              </div>
              <div className="space-y-2">
                <div className="text-xs font-medium text-zinc-300">Windows Authenticode Signing</div>
                <pre tabIndex={0} className="rounded-xl bg-zinc-950 border border-zinc-800 p-3 text-[11px] font-mono text-zinc-200 overflow-x-auto">
                  {signingCommands.windowsAuthenticodeCmd}
                </pre>
                <button
                  type="button"
                  onClick={() => copyText("sign-win", signingCommands.windowsAuthenticodeCmd)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-white"
                >
                  {copiedKey === "sign-win" ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedKey === "sign-win" ? "Copied" : "Copy PowerShell Sign"}</span>
                </button>
              </div>
              <div className="space-y-2">
                <div className="text-xs font-medium text-zinc-300">Verify Helm OCI Chart (Cosign)</div>
                <pre tabIndex={0} className="rounded-xl bg-zinc-950 border border-zinc-800 p-3 text-[11px] font-mono text-zinc-200 overflow-x-auto">
                  {signingCommands.helmOciCosignVerifyCmd}
                </pre>
                <button
                  type="button"
                  onClick={() => copyText("verify-cosign", signingCommands.helmOciCosignVerifyCmd)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-white"
                >
                  {copiedKey === "verify-cosign" ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedKey === "verify-cosign" ? "Copied" : "Copy Cosign Verify"}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
