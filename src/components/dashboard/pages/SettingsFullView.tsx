"use client";

import { PORTAL_DOMAIN } from "@/lib/config/app-url";
import React, { useState } from "react";
import { useRouter } from "next/navigation";
import {
  Settings,
  Bell,
  Shield,
  Globe,
  HardDrive,
  Palette,
  Plug,
  FileDown,
  Code2,
  Copy,
  Check,
  ExternalLink,
  KeyRound,
  Trash2,
  Loader2,
} from "lucide-react";
import type { LoadedWorkspaceReady } from "@/lib/dashboard/load-workspace";
import { WorkspaceShell, useWorkspaceAppearance } from "../WorkspaceShell";
import { getProjectStorageKey } from "@/lib/storage-keys";
import { useToast } from "../ToastContext";
import {
  ACCENT_SWATCHES,
  DEFAULT_APPEARANCE_PREFS,
  PRESET_THEMES,
} from "@/lib/layout/css-scoper";
import { QuickConnectPanel } from "../QuickConnectPanel";
import { WorkspaceModulesPanel } from "../WorkspaceModulesPanel";
import { DevpulseManifestGenerator } from "../DevpulseManifestGenerator";
import { AlertSettingsModal } from "../AlertSettingsModal";
import { SecurityModal } from "../SecurityModal";
import { DomainSettingsModal } from "../DomainSettingsModal";
import { StorageSettingsModal } from "../StorageSettingsModal";
import { IntegrationsModal } from "../IntegrationsModal";
import { SsoScimModal } from "../SsoScimModal";
import { BillingQuotaMeters } from "../widgets/BillingQuotaMeters";
import { PUBLIC_APP_URL } from "@/lib/config/app-url";

export function SettingsFullView({ workspace }: { workspace: LoadedWorkspaceReady }) {
  const router = useRouter();
  const { showToast } = useToast();
  const { initialData, projects, customDomain, storageTier, accessRole, isDemo } = workspace;
  const project = initialData.project;
  const {
    theme: liveTheme,
    setTheme,
    appearancePrefs,
    setAppearancePrefs,
    setCustomCss,
    openThemeStudio,
  } = useWorkspaceAppearance();

  const [openModal, setOpenModal] = useState<
    "alerts" | "security" | "sso" | "domains" | "storage" | "integrations" | null
  >(null);
  const [activeTab, setActiveTab] = useState<
    "modules" | "quick_connect" | "appearance" | "alerts_embeds" | "security_storage" | "billing_danger"
  >("modules");
  const [defaultTab, setDefaultTab] = useState("/dashboard");
  const [piiScrubEnabled, setPiiScrubEnabled] = useState(true);
  const [themeFeedback, setThemeFeedback] = useState<string | null>(null);

  React.useEffect(() => {
    try {
      const savedTab = localStorage.getItem(getProjectStorageKey("default_tab", project.id, isDemo));
      if (savedTab) setDefaultTab(savedTab);
      const savedPii = localStorage.getItem(getProjectStorageKey("pii", project.id, isDemo));
      if (savedPii === "false") setPiiScrubEnabled(false);
    } catch {
      // ignore
    }
  }, [project.id, isDemo]);

  const applyThemeInline = async (themeId: string) => {
    setTheme(themeId);
    setThemeFeedback(null);
    try {
      document.cookie = `dp_theme=${encodeURIComponent(themeId)}; path=/; max-age=31536000; SameSite=Lax`;
      document.documentElement.setAttribute("data-theme", themeId);
      localStorage.setItem(getProjectStorageKey("theme", project.id, isDemo), themeId);
    } catch {
      // ignore
    }
    if (!isDemo) {
      await fetch("/api/v1/projects/styling", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, theme: themeId }),
      }).catch(() => {});
    }
    setThemeFeedback(`Applied theme: ${PRESET_THEMES.find((t) => t.id === themeId)?.name || themeId}`);
  };

  const updateAppearanceInline = (patch: Partial<typeof appearancePrefs>) => {
    const next = { ...appearancePrefs, ...patch };
    setAppearancePrefs(next);
    try {
      localStorage.setItem(getProjectStorageKey("prefs", project.id, isDemo), JSON.stringify(next));
    } catch {
      // ignore
    }
  };
  const [copiedEmbed, setCopiedEmbed] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const handleDeleteProject = async () => {
    if (isDemo) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const res = await fetch(`/api/v1/projects?projectId=${encodeURIComponent(project.id)}`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDeleteError(data.error || "Failed to remove workspace.");
        return;
      }
      router.push("/dashboard");
      router.refresh();
    } catch {
      setDeleteError("Network error while deleting workspace.");
    } finally {
      setDeleting(false);
    }
  };

  const iframeSnippet = `<iframe src="${PUBLIC_APP_URL}/embed/${project.slug}" width="100%" height="220" frameborder="0" style="border-radius:16px;"></iframe>`;
  const healthBadgeMd = `![DevPulse Health](${PUBLIC_APP_URL}/api/badge/health/${project.slug}.svg)`;
  const downloadsBadgeMd = `![DevPulse Downloads](${PUBLIC_APP_URL}/api/badge/downloads/${project.slug}.svg)`;

  const copyText = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedEmbed(key);
    setTimeout(() => setCopiedEmbed(null), 1500);
  };

  const cards = [
    {
      id: "alerts" as const,
      title: "Alerts & Weekly Digest",
      desc: "Discord, Slack, Telegram, PagerDuty & Resend/Postmark email alerts",
      icon: Bell,
      accent: "text-red-400 bg-red-500/10 border-red-500/20",
    },
    {
      id: "security" as const,
      title: "Security, Keys & RBAC",
      desc: "SHA-256 telemetry keys, Organization Owners/Maintainers & Audit Log",
      icon: Shield,
      accent: "text-amber-400 bg-amber-500/10 border-amber-500/20",
    },
    {
      id: "sso" as const,
      title: "Enterprise SSO (SAML 2.0) & SCIM",
      desc: "Okta, Azure AD (Entra ID), Google Workspace SAML + SCIM auto-provisioning",
      icon: KeyRound,
      accent: "text-emerald-400 bg-emerald-500/10 border-emerald-500/20",
    },
    {
      id: "domains" as const,
      title: "Public Portal & Domain",
      desc: `Free *.${PORTAL_DOMAIN} handle, custom SSL domain & white-label`,
      icon: Globe,
      accent: "text-cyan-400 bg-cyan-500/10 border-cyan-500/20",
    },
    {
      id: "storage" as const,
      title: "Cloudflare R2 & BYOS",
      desc: "Storage quota monitor & Bring-Your-Own S3 / R2 bucket settings",
      icon: HardDrive,
      accent: "text-purple-400 bg-purple-500/10 border-purple-500/20",
    },
    {
      id: "styling" as const,
      title: "Theme & Scoped Custom CSS",
      desc: "Preset visual themes & safe scoped custom CSS rules",
      icon: Palette,
      accent: "text-pink-400 bg-pink-500/10 border-pink-500/20",
    },
    {
      id: "integrations" as const,
      title: "Manual Package Identifiers",
      desc: "Fine-tune raw repo/npm/PyPI/Crates/Go/Docker/VS Code/MCP slugs",
      icon: Plug,
      accent: "text-indigo-400 bg-indigo-500/10 border-indigo-500/20",
    },
  ];

  return (
    <WorkspaceShell
      currentProject={{ ...project, telemetryApiKey: project.telemetryApiKey }}
      projects={projects}
      storageTier={storageTier}
      customDomain={customDomain}
      isDemo={isDemo}
    >
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2.5">
            <Settings className="w-6 h-6 text-indigo-400" />
            <span>Workspace Settings &amp; Quick Connect</span>
          </h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            Configure pasted link auto-detection, Role-Aware stack presets, alerts, security, domains, and themes cleanly in one place.
          </p>
        </div>

        {/* Horizontal Settings Sub-Tabs */}
        <div className="flex flex-wrap items-center gap-1.5 p-1.5 rounded-2xl bg-zinc-900/90 border border-zinc-800 w-fit">
          {(
            [
              { id: "modules", label: "Modules (On / Off)" },
              { id: "quick_connect", label: "Quick Connect & Manifest" },
              { id: "appearance", label: "Appearance & Themes" },
              { id: "alerts_embeds", label: "Alerts & Embeds" },
              { id: "security_storage", label: "Security & R2 Storage" },
              { id: "billing_danger", label: "Billing & Quotas" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition ${
                activeTab === tab.id
                  ? "bg-indigo-600 text-white shadow-sm"
                  : "text-zinc-400 hover:text-white hover:bg-zinc-800/60"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {activeTab === "modules" && (
          <WorkspaceModulesPanel project={project} isDemo={isDemo} />
        )}

        {activeTab === "billing_danger" && <BillingQuotaMeters isDemo={isDemo} />}

        {activeTab === "quick_connect" && (
          <div className="space-y-5">
            <DevpulseManifestGenerator
              projectId={project.id}
              defaultService={project.name}
              defaultOwner={
                (typeof workspace.user?.email === "string" && workspace.user.email) ||
                project.githubRepo?.split("/")[0] ||
                ""
              }
              defaultPreset={project.stackPreset}
              defaultSources={{
                ...(project.githubRepo ? { github: project.githubRepo } : {}),
                ...(project.npmPackage ? { npm: project.npmPackage } : {}),
                ...(project.pypiPackage ? { pypi: project.pypiPackage } : {}),
                ...(project.rustCrate ? { crates: project.rustCrate } : {}),
                ...(project.goModule ? { go: project.goModule } : {}),
                ...(project.dockerImage ? { docker: project.dockerImage } : {}),
                ...(project.vscodeExtension ? { vscode: project.vscodeExtension } : {}),
                ...(project.mcpServerName ? { mcp: project.mcpServerName } : {}),
              }}
              initialFormat="json"
            />
            <QuickConnectPanel
              projectId={project.id}
              projectSlug={project.slug}
              telemetryApiKey={project.telemetryApiKey}
              initialPreset={project.stackPreset}
              hasNpmToken={project.hasNpmToken}
              hasGithubToken={project.hasGithubToken}
              isDemo={isDemo}
              onSuccess={() => {
                showToast("Quick Connect settings applied", "success");
                router.refresh();
              }}
            />
            <div className="p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-white">
                    Migration &amp; Importers (<code className="text-cyan-300">devpulse import</code>) + React Native SDK
                  </h2>
                  <p className="text-xs text-zinc-400">
                    Import historical projects, alerts, releases &amp; event baselines from Sentry or PostHog in one command, or add Expo/Hermes mobile telemetry.
                  </p>
                </div>
              </div>
              <div className="space-y-2 text-[11px] font-mono">
                {[
                  {
                    id: "import_sentry",
                    label: "Sentry Import",
                    cmd: `npx @ritualdev-lab/devpulse-cli import sentry --token "$SENTRY_AUTH_TOKEN" --org my-org --project ${project.slug} --devpulse-project ${project.id} --endpoint ${PUBLIC_APP_URL}`,
                  },
                  {
                    id: "import_posthog",
                    label: "PostHog Import",
                    cmd: `npx @ritualdev-lab/devpulse-cli import posthog --token "$POSTHOG_PERSONAL_API_KEY" --project-id 12345 --devpulse-project ${project.id} --endpoint ${PUBLIC_APP_URL}`,
                  },
                  {
                    id: "rn_install",
                    label: "React Native / Expo",
                    cmd: `npx expo install @ritualdev-lab/devpulse-react-native`,
                  },
                ].map((row) => (
                  <div
                    key={row.id}
                    className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-zinc-950 border border-zinc-800"
                  >
                    <span className="truncate text-zinc-300">{row.cmd}</span>
                    <button
                      type="button"
                      onClick={() => copyText(row.id, row.cmd)}
                      className="px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-white shrink-0 flex items-center gap-1"
                    >
                      {copiedEmbed === row.id ? (
                        <Check className="w-3 h-3 text-emerald-400" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>{row.label}</span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Weekly PDF/CSV Export & Public Metrics Embed Cards (Notion / Docs / README) */}
        {activeTab === "alerts_embeds" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 space-y-3">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <FileDown className="w-4 h-4 text-emerald-400" />
              <span>Weekly CSV &amp; Printable PDF Reports</span>
            </h2>
            <p className="text-xs text-zinc-400">
              Export 90-day package metrics, GitHub clones/views, uptime P95 latency, release health, and crash logs.
            </p>
            <div className="flex flex-wrap gap-2.5 pt-1">
              <a
                href={`/api/v1/export?projectId=${encodeURIComponent(project.id)}&format=csv`}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-200 text-xs font-semibold transition"
              >
                <FileDown className="w-3.5 h-3.5" />
                <span>Download Weekly CSV</span>
              </a>
              <a
                href={`/api/v1/export?projectId=${encodeURIComponent(project.id)}&format=report`}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/35 border border-indigo-500/40 text-indigo-200 text-xs font-semibold transition"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open Printable PDF Report</span>
              </a>
            </div>
          </div>

          <div className="p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <Code2 className="w-4 h-4 text-cyan-400" />
                <span>Public Metrics Embed Cards (Notion / Docs)</span>
              </h2>
              <a
                href={`/embed/${encodeURIComponent(project.slug)}`}
                target="_blank"
                rel="noreferrer"
                className="text-[11px] text-cyan-300 hover:underline flex items-center gap-1"
              >
                <span>Preview Card</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
            <div className="space-y-2 text-[11px] font-mono">
              <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-zinc-950 border border-zinc-800">
                <span className="truncate text-zinc-300">{iframeSnippet}</span>
                <button
                  type="button"
                  onClick={() => copyText("iframe", iframeSnippet)}
                  className="px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-white shrink-0 flex items-center gap-1"
                >
                  {copiedEmbed === "iframe" ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  <span>iframe</span>
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-zinc-950 border border-zinc-800">
                <span className="truncate text-zinc-300">{healthBadgeMd}</span>
                <button
                  type="button"
                  onClick={() => copyText("health", healthBadgeMd)}
                  className="px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-white shrink-0 flex items-center gap-1"
                >
                  {copiedEmbed === "health" ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  <span>Health SVG</span>
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-zinc-950 border border-zinc-800">
                <span className="truncate text-zinc-300">{downloadsBadgeMd}</span>
                <button
                  type="button"
                  onClick={() => copyText("dl", downloadsBadgeMd)}
                  className="px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-white shrink-0 flex items-center gap-1"
                >
                  {copiedEmbed === "dl" ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  <span>Downloads SVG</span>
                </button>
              </div>
            </div>
          </div>
        </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {cards
            .filter((c) => {
              if (activeTab === "quick_connect") return c.id === "integrations";
              if (activeTab === "appearance") return c.id === "styling";
              if (activeTab === "alerts_embeds") return c.id === "alerts" || c.id === "domains";
              if (activeTab === "security_storage") return c.id === "security" || c.id === "sso" || c.id === "storage";
              return false;
            })
            .map((c) => {
            const Icon = c.icon;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  if (c.id === "styling") {
                    openThemeStudio();
                  } else {
                    setOpenModal(c.id);
                  }
                }}
                className="p-4 rounded-2xl bg-zinc-900/90 border border-zinc-800 hover:border-zinc-700 text-left transition flex items-start gap-3 group"
              >
                <div className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${c.accent}`}>
                  <Icon className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white group-hover:text-indigo-300 transition">
                    {c.title}
                  </h3>
                  <p className="text-xs text-zinc-400 mt-1 leading-relaxed">{c.desc}</p>
                </div>
              </button>
            );
          })}
        </div>

        {/* Inline Appearance, Theme & Workspace Preferences Studio */}
        {activeTab === "appearance" && (
        <section className="p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <Palette className="w-4 h-4 text-pink-400" />
                <span>Appearance, Themes &amp; Workspace Preferences</span>
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Live theme switcher, density/radius customization, and workspace defaults applied across every view.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  void applyThemeInline("obsidian");
                  updateAppearanceInline(DEFAULT_APPEARANCE_PREFS);
                  setCustomCss("");
                }}
                className="px-3 py-1.5 rounded-xl bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-[11px] text-zinc-300"
              >
                Reset Appearance
              </button>
              <button
                type="button"
                onClick={openThemeStudio}
                className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
              >
                Open Full CSS Studio
              </button>
            </div>
          </div>

          {themeFeedback && (
            <div className="px-3 py-2 rounded-lg bg-emerald-950/50 border border-emerald-500/30 text-xs text-emerald-300">
              {themeFeedback}
            </div>
          )}

          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400 mb-2">
              Quick Preset Theme Switcher
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {PRESET_THEMES.map((t) => {
                const active = liveTheme === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => void applyThemeInline(t.id)}
                    className={`p-2.5 rounded-xl border text-left transition flex items-center gap-2 ${
                      active
                        ? "bg-zinc-800 border-indigo-500 text-white"
                        : "bg-zinc-950 border-zinc-800 text-zinc-300 hover:border-zinc-700"
                    }`}
                  >
                    <span
                      className="w-4 h-4 rounded-full border shrink-0"
                      style={{ backgroundColor: t.previewBg, borderColor: t.accentBorder }}
                    />
                    <span className="text-xs font-medium truncate">{t.name}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 pt-1">
            <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2">
              <div className="text-[11px] text-zinc-400">Accent Color</div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {ACCENT_SWATCHES.map((sw) => (
                  <button
                    key={sw.id}
                    type="button"
                    onClick={() => updateAppearanceInline({ accent: sw.hex })}
                    className={`w-5 h-5 rounded-full border-2 ${
                      appearancePrefs.accent === sw.hex ? "border-white scale-110" : "border-transparent"
                    }`}
                    style={{ backgroundColor: sw.hex }}
                    title={sw.label}
                  />
                ))}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2">
              <div className="text-[11px] text-zinc-400">Card Corners &amp; Surface</div>
              <div className="flex gap-1.5">
                <select
                  value={appearancePrefs.radius}
                  onChange={(e) => updateAppearanceInline({ radius: e.target.value as any })}
                  className="flex-1 px-2 py-1 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-white"
                >
                  <option value="sharp">Sharp</option>
                  <option value="balanced">Balanced</option>
                  <option value="pill">Pill</option>
                </select>
                <select
                  value={appearancePrefs.surface}
                  onChange={(e) => updateAppearanceInline({ surface: e.target.value as any })}
                  className="flex-1 px-2 py-1 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-white"
                >
                  <option value="matte">Matte</option>
                  <option value="glass">Glass</option>
                  <option value="contrast">High Contrast</option>
                </select>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2">
              <div className="text-[11px] text-zinc-400">Layout Density</div>
              <select
                value={appearancePrefs.density}
                onChange={(e) => updateAppearanceInline({ density: e.target.value as any })}
                className="w-full px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-white"
              >
                <option value="compact">Compact</option>
                <option value="comfortable">Comfortable</option>
                <option value="spacious">Spacious</option>
              </select>
            </div>

            <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2">
              <div className="text-[11px] text-zinc-400">Default Tab &amp; Privacy</div>
              <select
                value={defaultTab}
                onChange={(e) => {
                  setDefaultTab(e.target.value);
                  try {
                    localStorage.setItem(getProjectStorageKey("default_tab", project.id, isDemo), e.target.value);
                  } catch {}
                }}
                className="w-full px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-white"
              >
                <option value="/dashboard">Overview Grid</option>
                <option value="/dashboard/packages">Packages &amp; Registries</option>
                <option value="/dashboard/uptime">Uptime &amp; Heartbeats</option>
                <option value="/dashboard/crashes">Crashes &amp; Maps</option>
                <option value="/dashboard/security">Security &amp; SBOM</option>
                <option value="/dashboard/mcp">MCP &amp; AI Agents</option>
                <option value="/dashboard/logs">Logs (Loki)</option>
              </select>
              <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={piiScrubEnabled}
                  onChange={(e) => {
                    setPiiScrubEnabled(e.target.checked);
                    try {
                      localStorage.setItem(getProjectStorageKey("pii", project.id, isDemo), String(e.target.checked));
                    } catch {}
                  }}
                />
                <span>Scrub emails/tokens in previews</span>
              </label>
            </div>
          </div>
        </section>
        )}

        {/* Danger Zone: Remove Project / Repository */}
        {activeTab === "billing_danger" && accessRole === "owner" && (
          <div className="p-5 rounded-2xl bg-red-950/20 border border-red-500/30 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-bold text-red-200 flex items-center gap-2">
                <Trash2 className="w-4 h-4 text-red-400" />
                <span>Remove Workspace / Repository ({project.name})</span>
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Permanently deletes this workspace ({project.githubRepo || project.slug}), its widgets, API keys, and telemetry history.
              </p>
              {deleteError && <p className="text-xs text-red-300 mt-1.5">{deleteError}</p>}
            </div>

            {!confirmDelete ? (
              <button
                type="button"
                disabled={isDemo}
                onClick={() => setConfirmDelete(true)}
                className="px-4 py-2 rounded-xl bg-red-600/20 hover:bg-red-600/35 border border-red-500/40 text-red-200 text-xs font-semibold disabled:opacity-50 transition"
              >
                Remove Repo / Project
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setConfirmDelete(false)}
                  className="px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-zinc-300 text-xs"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={deleting || isDemo}
                  onClick={handleDeleteProject}
                  className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                >
                  {deleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                  <span>{deleting ? "Removing..." : "Confirm Delete"}</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <AlertSettingsModal
        isOpen={openModal === "alerts"}
        onClose={() => setOpenModal(null)}
        projectId={project.id}
        initialHasDiscord={Boolean((project as any).hasDiscordWebhook)}
        initialHasSlack={Boolean((project as any).hasSlackWebhook)}
        initialHasTelegram={Boolean((project as any).hasTelegramWebhook)}
        initialHasGeneric={Boolean((project as any).hasGenericWebhook)}
        initialHasPagerDuty={Boolean((project as any).hasPagerDuty)}
        initialHasOpsgenie={Boolean((project as any).hasOpsgenieApiKey)}
        initialHasTeams={Boolean((project as any).hasTeamsWebhook)}
        initialHasNotificationEmail={Boolean((project as any).hasNotificationEmail)}
        initialEmailProvider={project.emailProvider}
        initialHasEmailApiKey={project.hasEmailApiKey}
        initialDigestEnabled={project.digestEnabled}
      />

      <SecurityModal
        isOpen={openModal === "security"}
        onClose={() => setOpenModal(null)}
        projectId={project.id}
        projectName={project.name}
        accessRole={accessRole}
        isDemo={isDemo}
      />

      <SsoScimModal
        isOpen={openModal === "sso"}
        onClose={() => setOpenModal(null)}
        isDemo={isDemo}
      />

      <DomainSettingsModal
        isOpen={openModal === "domains"}
        onClose={() => setOpenModal(null)}
        storageTier={storageTier}
        isDemo={isDemo}
      />

      <StorageSettingsModal
        isOpen={openModal === "storage"}
        onClose={() => setOpenModal(null)}
        initialTier={storageTier}
        isDemo={isDemo}
      />

      <IntegrationsModal
        isOpen={openModal === "integrations"}
        onClose={() => setOpenModal(null)}
        projectId={project.id}
        initialGithub={project.githubRepo}
        initialNpm={project.npmPackage}
        initialPypi={project.pypiPackage}
        initialRustCrate={project.rustCrate}
        initialGoModule={project.goModule}
        initialDockerImage={project.dockerImage}
        initialVsCode={project.vscodeExtension}
        initialMcp={project.mcpServerName}
        initialMcpAllowedTools={project.mcpAllowedTools}
        canManageMcpPolicy={accessRole === "owner" || accessRole === "admin"}
      />
    </WorkspaceShell>
  );
}
