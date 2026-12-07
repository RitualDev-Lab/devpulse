"use client";

import React, { useEffect, useState } from "react";
import {
  Plus,
  RefreshCw,
  Trash2,
  Server,
  LineChart,
  Copy,
  Check,
  Loader2,
  BookOpen,
  Globe,
  HeartPulse,
} from "lucide-react";
import { AreaChart, Area, ResponsiveContainer, Tooltip, XAxis } from "recharts";
import { PUBLIC_APP_URL } from "@/lib/config/app-url";
import { maskApiKey } from "@/lib/security/mask-key";

interface ExternalConnector {
  id: string;
  category: string;
  provider: string;
  label: string;
  targetUrl: string | null;
  identifier: string | null;
  metadataJson: string | null;
  lastSyncedAt: string | null;
}

interface ParsedMeta {
  activeUsers?: number;
  sessions?: number;
  pageViews?: number;
  bounceRatePct?: number;
  daily?: Array<{ date: string; activeUsers: number; sessions: number; pageViews: number }>;
  note?: string;
}

type AnalyticsProviderOption = "native_script" | "ga4" | "plausible" | "posthog" | "umami" | "oci_server";

interface ProviderMeta {
  id: AnalyticsProviderOption;
  title: string;
  sub: string;
  guideTitle: string;
  guideBody: string;
  codeHint?: string;
  accentClass: string;
}

const PROVIDER_META: Record<AnalyticsProviderOption, ProviderMeta> = {
  native_script: {
    id: "native_script",
    title: "Native <script>",
    sub: "No GA Needed",
    guideTitle: "DevPulse Zero-Cookie Web Tracker (No 3rd-Party Analytics Account Needed)",
    guideBody:
      "Add one defer <script> tag to your HTML <head> or root layout to track pageviews, referrers, devices, countries, and client crashes automatically — works on Next.js, Vite, static HTML, OCI Nginx, Vercel, and Netlify without cookies.",
    accentClass: "bg-emerald-950/30 border-emerald-500/30 text-emerald-200",
  },
  ga4: {
    id: "ga4",
    title: "Google Analytics 4",
    sub: "GA4 Data API",
    guideTitle: "GA4 Data API Setup (30-Day Users, Sessions, Pageviews & Bounce Rate)",
    guideBody:
      "1. Find your numeric Property ID in GA4 Admin -> Property Details (e.g. 391827450). 2. Enable Google Analytics Data API in Google Cloud, create a Service Account JSON key, and grant its client_email Viewer access in GA4 (or paste a short-lived OAuth Bearer token).",
    accentClass: "bg-indigo-950/30 border-indigo-500/30 text-indigo-200",
  },
  plausible: {
    id: "plausible",
    title: "Plausible",
    sub: "Stats API",
    guideTitle: "Plausible Stats API Setup (Privacy-First Web Analytics)",
    guideBody:
      "1. Enter your site domain exactly as registered in Plausible (e.g. myapp.com). 2. Create a Stats API Key in Plausible Account Settings -> API Keys. 3. Leave Host blank for https://plausible.io, or enter your self-hosted HTTPS URL.",
    accentClass: "bg-cyan-950/30 border-cyan-500/30 text-cyan-200",
  },
  posthog: {
    id: "posthog",
    title: "PostHog",
    sub: "Trends API",
    guideTitle: "PostHog Product & Web Trends Setup",
    guideBody:
      "1. Copy your numeric Project ID from PostHog Project Settings. 2. Generate a Personal API Key (Insight: Read permission). 3. Leave Host blank for US Cloud (https://us.posthog.com), or enter https://eu.posthog.com / your self-hosted HTTPS URL.",
    accentClass: "bg-amber-950/30 border-amber-500/30 text-amber-200",
  },
  umami: {
    id: "umami",
    title: "Umami",
    sub: "Self-Hosted",
    guideTitle: "Umami Self-Hosted / Cloud Analytics Setup",
    guideBody:
      "1. Copy your Website UUID from Umami Settings -> Websites. 2. Enter your Umami base URL (e.g. https://analytics.yourdomain.com). 3. Provide an API Bearer token (optional if your Umami stats endpoint is public).",
    accentClass: "bg-purple-950/30 border-purple-500/30 text-purple-200",
  },
  oci_server: {
    id: "oci_server",
    title: "Custom JSON",
    sub: "Any Server / URL",
    guideTitle: "Custom JSON / Server Metrics Endpoint (No Vendor Lock-In)",
    guideBody:
      "Expose any public HTTPS endpoint returning JSON with counts (also accepts dau/visitors, visits, pageviews/requests, and optional cpuPercent). Add an optional Bearer token if your endpoint requires auth.",
    codeHint: '{ "activeUsers": 142, "sessions": 210, "pageViews": 680, "cpuPercent": 18 }',
    accentClass: "bg-emerald-950/30 border-emerald-500/30 text-emerald-200",
  },
};

const DEMO_ANALYTICS_CONNECTORS: ExternalConnector[] = [
  {
    id: "demo_ext_plausible",
    category: "analytics",
    provider: "plausible",
    label: "Plausible (docs.devpulse.dev)",
    targetUrl: "https://plausible.io",
    identifier: "docs.devpulse.dev",
    lastSyncedAt: "2026-11-26T12:00:00Z",
    metadataJson: JSON.stringify({
      activeUsers: 3840,
      sessions: 5120,
      pageViews: 14920,
      bounceRatePct: 38.4,
      daily: [
        { date: "Nov 21", activeUsers: 480, sessions: 640, pageViews: 1850 },
        { date: "Nov 22", activeUsers: 510, sessions: 685, pageViews: 1990 },
        { date: "Nov 23", activeUsers: 545, sessions: 720, pageViews: 2140 },
        { date: "Nov 24", activeUsers: 610, sessions: 810, pageViews: 2380 },
        { date: "Nov 25", activeUsers: 590, sessions: 790, pageViews: 2290 },
        { date: "Nov 26", activeUsers: 640, sessions: 855, pageViews: 2510 },
      ],
    }),
  },
  {
    id: "demo_ext_oci",
    category: "analytics",
    provider: "oci_server",
    label: "OCI Edge Metrics (iad-1)",
    targetUrl: "https://edge-iad-1.ritualdev.in/summary.json",
    identifier: "oci-iad-1",
    lastSyncedAt: "2026-11-26T12:05:00Z",
    metadataJson: JSON.stringify({
      activeUsers: 1920,
      sessions: 4180,
      pageViews: 18400,
      bounceRatePct: 21.2,
      daily: [
        { date: "Nov 21", activeUsers: 280, sessions: 590, pageViews: 2610 },
        { date: "Nov 22", activeUsers: 305, sessions: 640, pageViews: 2840 },
        { date: "Nov 23", activeUsers: 318, sessions: 695, pageViews: 3010 },
        { date: "Nov 24", activeUsers: 342, sessions: 745, pageViews: 3290 },
        { date: "Nov 25", activeUsers: 325, sessions: 720, pageViews: 3180 },
        { date: "Nov 26", activeUsers: 350, sessions: 790, pageViews: 3470 },
      ],
    }),
  },
];

export function ExternalAnalyticsHub({
  projectId,
  projectSlug,
  publicWriteKey,
  telemetryApiKey,
  isDemo = false,
}: {
  projectId: string;
  projectSlug: string;
  publicWriteKey?: string | null;
  telemetryApiKey?: string | null;
  isDemo?: boolean;
}) {
  const [connectors, setConnectors] = useState<ExternalConnector[]>(
    isDemo ? DEMO_ANALYTICS_CONNECTORS : []
  );
  const [loading, setLoading] = useState(!isDemo);
  const [showAdd, setShowAdd] = useState(false);

  const [provider, setProvider] = useState<AnalyticsProviderOption>("native_script");
  const [label, setLabel] = useState("");
  const [identifier, setIdentifier] = useState("");
  const [targetUrl, setTargetUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; msg: string } | null>(null);

  const [snippetTab, setSnippetTab] = useState<"web" | "oci">("web");
  const [copied, setCopied] = useState(false);
  const [copiedNativeInline, setCopiedNativeInline] = useState(false);
  const [healthUrl, setHealthUrl] = useState("");
  const [addingMonitor, setAddingMonitor] = useState(false);
  const [monitorNotice, setMonitorNotice] = useState<{ ok: boolean; msg: string } | null>(null);

  const loadConnectors = async () => {
    if (isDemo) {
      setConnectors(DEMO_ANALYTICS_CONNECTORS);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(`/api/v1/projects/connectors?projectId=${encodeURIComponent(projectId)}`);
      const data = await res.json();
      if (res.ok && Array.isArray(data.connectors)) {
        setConnectors(data.connectors.filter((c: ExternalConnector) => c.category === "analytics"));
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadConnectors();
  }, [projectId, isDemo]);

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (provider === "native_script") return;
    if (isDemo) {
      setNotice({ ok: false, msg: "Sign in with GitHub to connect live analytics sources." });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      const res = await fetch("/api/v1/projects/connectors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "add_connector",
          projectId,
          category: "analytics",
          provider,
          label: label.trim() || `${provider.toUpperCase()} (${identifier || "server"})`,
          identifier: identifier.trim() || null,
          targetUrl: targetUrl.trim() || null,
          apiKey: apiKey.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to connect analytics source");
      setNotice({ ok: true, msg: `Connected ${provider.toUpperCase()} analytics cleanly!` });
      setLabel("");
      setIdentifier("");
      setTargetUrl("");
      setApiKey("");
      setShowAdd(false);
      await loadConnectors();
    } catch (err: any) {
      setNotice({ ok: false, msg: err?.message || "Connection failed" });
    } finally {
      setSaving(false);
    }
  };

  const handleSync = async (connectorId: string) => {
    if (isDemo) return;
    setSyncingId(connectorId);
    try {
      await fetch("/api/v1/projects/connectors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "sync_connector", projectId, connectorId }),
      });
      await loadConnectors();
    } finally {
      setSyncingId(null);
    }
  };

  const handleDelete = async (connectorId: string) => {
    if (isDemo) return;
    await fetch("/api/v1/projects/connectors", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "delete_connector", projectId, connectorId }),
    });
    setConnectors((prev) => prev.filter((c) => c.id !== connectorId));
  };

  const writeToken = publicWriteKey || projectSlug;
  const sdkKey = maskApiKey(telemetryApiKey);

  const handleAttachMonitor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isDemo) {
      setMonitorNotice({ ok: false, msg: "Sign in with GitHub to attach live /health probes." });
      return;
    }
    if (!healthUrl.trim()) return;
    setAddingMonitor(true);
    setMonitorNotice(null);
    try {
      const res = await fetch("/api/v1/monitors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId,
          action: "create",
          name: "OCI / External Health Check",
          url: healthUrl.trim(),
          method: "GET",
          expectedStatus: 200,
          intervalMinutes: 5,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to attach /health monitor");
      setMonitorNotice({
        ok: true,
        msg: `Attached monitor for ${healthUrl.trim()}! Active on Uptime & 90-day Status / RSS.`,
      });
      setHealthUrl("");
    } catch (err: any) {
      setMonitorNotice({ ok: false, msg: err?.message || "Failed to add monitor" });
    } finally {
      setAddingMonitor(false);
    }
  };

  const snippet =
    snippetTab === "web"
      ? `<!-- 1-Line Ad-Blocker Resilient Tag (OCI Nginx, EC2, Netlify, Static HTML) -->
<script defer src="${PUBLIC_APP_URL}/pulse/s.js"
  data-project="${writeToken}"
  data-endpoint="${PUBLIC_APP_URL}/pulse/e"></script>

<!-- Or install @ritualdev-lab/devpulse-js for auto Web Vitals (LCP, CLS, TTFB) + Errors: -->
<!-- npm install @ritualdev-lab/devpulse-js && init({ apiKey: "${sdkKey}" }) -->`
      : `# Cron / systemd heartbeat on OCI Compute (Oracle Linux), AWS EC2, Docker, or VPS
CPU_LOAD=$(awk '{print $1}' /proc/loadavg 2>/dev/null || echo "0.42")
curl -s -X POST "${PUBLIC_APP_URL}/api/v1/analytics" \\
  -H "Content-Type: application/json" \\
  -d "{\\"project\\":\\"${writeToken}\\",\\"metricName\\":\\"oci_cpu_load\\",\\"metricValue\\":\${CPU_LOAD},\\"sourceType\\":\\"app\\",\\"os\\":\\"Oracle Linux OCI\\"}"

# Forward fatal server/systemd stderr dumps to DevPulse (>4KB auto-offloads to R2):
curl -s -X POST "${PUBLIC_APP_URL}/api/v1/event" \\
  -H "Content-Type: application/json" \\
  -d '{"apiKey":"${sdkKey}","errorName":"ServerException","message":"Worker restarted on OCI node-1","runtime":"linux-server"}'`;

  return (
    <div className="space-y-4">
      {/* Multi-Analytics Connectors (GA4, Plausible, Umami, OCI/External Server) */}
      <div className="p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <LineChart className="w-4 h-4 text-indigo-400" />
              <span>Multi-Analytics Hub (GA4 Data API, Plausible, Umami &amp; OCI Servers)</span>
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Connect multiple external analytics sources side-by-side alongside DevPulse cookie-free telemetry.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{showAdd ? "Cancel" : "Connect Analytics Source"}</span>
          </button>
        </div>

        {notice && (
          <div
            className={`p-3 rounded-xl text-xs border ${
              notice.ok
                ? "bg-emerald-950/50 border-emerald-700/60 text-emerald-200"
                : "bg-red-950/50 border-red-700/60 text-red-200"
            }`}
          >
            {notice.msg}
          </div>
        )}

        {showAdd && (
          <form
            onSubmit={handleConnect}
            className="p-4 rounded-xl bg-zinc-950 border border-zinc-800 space-y-3"
          >
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
              {(Object.values(PROVIDER_META)).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setProvider(opt.id)}
                  className={`p-2.5 rounded-xl border text-left transition ${
                    provider === opt.id
                      ? "bg-indigo-600/20 border-indigo-500 text-white"
                      : "bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-white"
                  }`}
                >
                  <div className="text-xs font-bold truncate">{opt.title}</div>
                  <div className="text-[10px] text-indigo-300 font-mono truncate">{opt.sub}</div>
                </button>
              ))}
            </div>

            {(() => {
              const guide = PROVIDER_META[provider];
              const nativeSnippet = `<script defer src="${PUBLIC_APP_URL}/tracker.js" data-project="${projectSlug}" data-crashes="true"></script>\n<!-- Ad-blocker resilient endpoint variant: -->\n<script defer src="${PUBLIC_APP_URL}/pulse/s.js" data-project="${writeToken}" data-endpoint="${PUBLIC_APP_URL}/pulse/e"></script>`;
              return (
                <div className={`p-3 rounded-xl border text-[11px] space-y-2 ${guide.accentClass}`}>
                  <div className="font-bold flex items-center justify-between gap-2 flex-wrap">
                    <span className="flex items-center gap-1.5">
                      <BookOpen className="w-3.5 h-3.5 shrink-0" />
                      <span>{guide.guideTitle}</span>
                    </span>
                    {provider === "native_script" && (
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(nativeSnippet);
                          setCopiedNativeInline(true);
                          setTimeout(() => setCopiedNativeInline(false), 1800);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-950/80 hover:bg-zinc-900 text-emerald-200 border border-emerald-500/40 text-[10px]"
                      >
                        {copiedNativeInline ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                        <span>{copiedNativeInline ? "Copied <script>" : "Copy <script>"}</span>
                      </button>
                    )}
                  </div>
                  <p className="opacity-85 leading-relaxed">{guide.guideBody}</p>
                  {guide.codeHint && (
                    <pre className="p-2 rounded-lg bg-zinc-950/80 border border-zinc-800 font-mono text-[10px] text-emerald-300 overflow-x-auto">
                      {guide.codeHint}
                    </pre>
                  )}
                  {provider === "native_script" && (
                    <pre className="p-2.5 rounded-lg bg-zinc-950/90 border border-emerald-500/30 font-mono text-[10px] text-emerald-200 overflow-x-auto whitespace-pre-wrap">
                      {nativeSnippet}
                    </pre>
                  )}
                </div>
              );
            })()}

            {provider !== "native_script" && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    placeholder={
                      provider === "ga4"
                        ? "Label (e.g., Production Web GA4)"
                        : `Label (e.g., Production ${PROVIDER_META[provider].title})`
                    }
                    className="px-3 py-2 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-white"
                  />
                  <input
                    type="text"
                    required={provider !== "oci_server"}
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder={
                      provider === "ga4"
                        ? "GA4 Property ID (e.g., 391827450)"
                        : provider === "plausible"
                        ? "Domain (e.g., myapp.com)"
                        : provider === "posthog"
                        ? "PostHog Project ID (e.g., 12345)"
                        : provider === "umami"
                        ? "Website UUID"
                        : "Node / Region identifier (e.g., oci-iad-1)"
                    }
                    className="px-3 py-2 rounded-lg bg-zinc-900 border border-zinc-800 text-xs font-mono text-white"
                  />
                </div>

                {(provider === "plausible" || provider === "posthog" || provider === "umami" || provider === "oci_server") && (
                  <input
                    type="url"
                    required={provider === "umami" || provider === "oci_server"}
                    value={targetUrl}
                    onChange={(e) => setTargetUrl(e.target.value)}
                    placeholder={
                      provider === "plausible"
                        ? "Self-hosted URL (optional, defaults to https://plausible.io)"
                        : provider === "posthog"
                        ? "PostHog Host (optional, defaults to https://us.posthog.com)"
                        : provider === "umami"
                        ? "https://analytics.yourdomain.com"
                        : "https://metrics.your-oci-server.com/summary.json"
                    }
                    className="w-full px-3 py-2 rounded-lg bg-zinc-900 border border-zinc-800 text-xs font-mono text-white"
                  />
                )}

                <div>
                  <textarea
                    rows={provider === "ga4" ? 3 : 1}
                    required={provider === "ga4" || provider === "plausible" || provider === "posthog"}
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder={
                      provider === "ga4"
                        ? 'Paste Google Service Account JSON ({"client_email":...,"private_key":...}) or ya29... OAuth token'
                        : "API Key / Personal Access Key (optional for public endpoints)"
                    }
                    className="w-full px-3 py-2 rounded-lg bg-zinc-900 border border-zinc-800 text-xs font-mono text-white"
                  />
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                    <span>Verify &amp; Save Analytics Source</span>
                  </button>
                </div>
              </>
            )}
          </form>
        )}

        {loading ? (
          <div className="py-4 text-xs text-zinc-500">Loading connected analytics sources...</div>
        ) : connectors.length === 0 ? (
          <div className="p-4 rounded-xl bg-zinc-950/60 border border-zinc-800/70 text-xs text-zinc-400">
            Not using Google Analytics? Click <strong>Connect Analytics Source</strong> to grab DevPulse&apos;s cookie-free <strong>Native &lt;script&gt;</strong> tag, or connect <strong>Plausible</strong>, <strong>PostHog</strong>, <strong>Umami</strong>, or any <strong>Custom JSON</strong> endpoint.
          </div>
        ) : (
          <div className="space-y-3">
            {connectors.length > 1 && (() => {
              const totals = connectors.reduce(
                (acc, c) => {
                  try {
                    const m = c.metadataJson ? (JSON.parse(c.metadataJson) as ParsedMeta) : {};
                    acc.users += Number(m.activeUsers || 0);
                    acc.sessions += Number(m.sessions || 0);
                    acc.views += Number(m.pageViews || 0);
                  } catch {}
                  return acc;
                },
                { users: 0, sessions: 0, views: 0 }
              );
              return (
                <div className="p-3 rounded-xl bg-indigo-950/30 border border-indigo-500/30 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <span className="font-semibold text-indigo-200">
                    Combined Across {connectors.length} Connected Sources:
                  </span>
                  <div className="flex items-center gap-4 font-mono">
                    <span className="text-white tabular-nums">{totals.users.toLocaleString()} users</span>
                    <span className="text-cyan-300 tabular-nums">{totals.sessions.toLocaleString()} sessions</span>
                    <span className="text-emerald-300 tabular-nums">{totals.views.toLocaleString()} views</span>
                  </div>
                </div>
              );
            })()}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {connectors.map((c) => {
                let meta: ParsedMeta = {};
                try {
                  if (c.metadataJson) meta = JSON.parse(c.metadataJson);
                } catch {
                  // ignore
                }
                return (
                  <div
                    key={c.id}
                    className="p-4 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                            {c.provider}
                          </span>
                          <span className="text-xs font-bold text-white">{c.label}</span>
                        </div>
                        {c.identifier && (
                          <div className="text-[10px] font-mono text-zinc-500 mt-0.5">
                            ID: {c.identifier}
                          </div>
                        )}
                      </div>
                      {!isDemo && (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleSync(c.id)}
                            disabled={syncingId === c.id}
                            title="Sync latest report"
                            className="p-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-800"
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${syncingId === c.id ? "animate-spin" : ""}`}
                            />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(c.id)}
                            title="Disconnect"
                            className="p-1.5 rounded-lg bg-zinc-900 hover:bg-red-950/60 text-zinc-400 hover:text-red-300 border border-zinc-800"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>

                    <div className={`grid ${typeof meta.bounceRatePct === "number" ? "grid-cols-4" : "grid-cols-3"} gap-2 text-center`}>
                      <div className="p-2 rounded-lg bg-zinc-900/70 border border-zinc-800/80">
                        <div className="text-sm font-bold text-white tabular-nums">
                          {(meta.activeUsers ?? 0).toLocaleString()}
                        </div>
                        <div className="text-[10px] text-zinc-400">Active Users</div>
                      </div>
                      <div className="p-2 rounded-lg bg-zinc-900/70 border border-zinc-800/80">
                        <div className="text-sm font-bold text-white tabular-nums">
                          {(meta.sessions ?? 0).toLocaleString()}
                        </div>
                        <div className="text-[10px] text-zinc-400">Sessions</div>
                      </div>
                      <div className="p-2 rounded-lg bg-zinc-900/70 border border-zinc-800/80">
                        <div className="text-sm font-bold text-white tabular-nums">
                          {(meta.pageViews ?? 0).toLocaleString()}
                        </div>
                        <div className="text-[10px] text-zinc-400">Pageviews</div>
                      </div>
                      {typeof meta.bounceRatePct === "number" && (
                        <div className="p-2 rounded-lg bg-zinc-900/70 border border-zinc-800/80">
                          <div className="text-sm font-bold text-amber-300 tabular-nums">
                            {meta.bounceRatePct}%
                          </div>
                          <div className="text-[10px] text-zinc-400">Bounce</div>
                        </div>
                      )}
                    </div>

                    {Array.isArray(meta.daily) && meta.daily.length > 0 && (
                      <div className="h-24 pt-1 min-w-0">
                        <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 320, height: 96 }}>
                          <AreaChart data={meta.daily}>
                            <XAxis dataKey="date" hide />
                            <Tooltip
                              contentStyle={{
                                backgroundColor: "#09090b",
                                borderColor: "#27272a",
                                borderRadius: "8px",
                                fontSize: "11px",
                              }}
                            />
                            <Area
                              type="monotone"
                              dataKey="activeUsers"
                              name="Active Users"
                              stroke="#818cf8"
                              fill="#818cf830"
                              strokeWidth={1.5}
                            />
                          </AreaChart>
                        </ResponsiveContainer>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* OCI / AWS / VPS External Web & Server Telemetry Snippets */}
      <div className="p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <Server className="w-4 h-4 text-emerald-400" />
              <span>OCI, VPS &amp; External Web Hosting Telemetry</span>
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Collect web analytics &amp; server health/crash logs from Oracle Cloud (OCI), AWS, Docker, or static HTML without a GitHub repo.
            </p>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSnippetTab("web")}
              className={`px-3 py-1 rounded-lg text-xs font-semibold flex items-center gap-1 transition ${
                snippetTab === "web"
                  ? "bg-cyan-600 text-white"
                  : "bg-zinc-950 border border-zinc-800 text-zinc-400 hover:text-white"
              }`}
            >
              <Globe className="w-3 h-3" />
              <span>Web Tag</span>
            </button>
            <button
              type="button"
              onClick={() => setSnippetTab("oci")}
              className={`px-3 py-1 rounded-lg text-xs font-semibold flex items-center gap-1 transition ${
                snippetTab === "oci"
                  ? "bg-emerald-600 text-white"
                  : "bg-zinc-950 border border-zinc-800 text-zinc-400 hover:text-white"
              }`}
            >
              <Server className="w-3 h-3" />
              <span>OCI / Linux Agent</span>
            </button>
          </div>
        </div>

        <div className="rounded-xl bg-zinc-950 border border-zinc-800 overflow-hidden">
          <div className="px-3.5 py-2 border-b border-zinc-800/80 flex items-center justify-between text-[11px]">
            <span className="font-mono text-zinc-400">
              {snippetTab === "web" ? "index.html / layout" : "oci-telemetry-cron.sh"}
            </span>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(snippet);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-200 border border-zinc-800"
            >
              {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
              <span>{copied ? "Copied!" : "Copy"}</span>
            </button>
          </div>
          <pre className="p-3.5 text-[11px] font-mono text-emerald-300/90 overflow-x-auto leading-relaxed whitespace-pre-wrap">
            {snippet}
          </pre>
        </div>

        {/* Inline OCI / External /health URL Probe Attacher */}
        <form
          onSubmit={handleAttachMonitor}
          className="p-3.5 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-white flex items-center gap-1.5">
              <HeartPulse className="w-3.5 h-3.5 text-emerald-400" />
              <span>Attach Public HTTPS /health Endpoint (OCI / EC2 / Vercel / VPS)</span>
            </span>
            <span className="text-[10px] text-zinc-400">
              Enables P95 latency, 90-day Status Page, RSS feed &amp; email alerts
            </span>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="url"
              required
              value={healthUrl}
              onChange={(e) => setHealthUrl(e.target.value)}
              placeholder="https://api.my-oci-server.com/health"
              className="flex-1 px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs font-mono text-white placeholder-zinc-500"
            />
            <button
              type="submit"
              disabled={addingMonitor}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5 shrink-0"
            >
              {addingMonitor ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
              <span>Attach /health Monitor</span>
            </button>
          </div>
          {monitorNotice && (
            <div
              className={`text-[11px] ${
                monitorNotice.ok ? "text-emerald-300" : "text-red-300"
              }`}
            >
              {monitorNotice.msg}
            </div>
          )}
        </form>
      </div>
    </div>
  );
}
