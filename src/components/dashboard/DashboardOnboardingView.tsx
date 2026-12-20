"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Cpu,
  Download,
  FileJson2,
  GitBranch,
  Layers,
  Loader2,
  Lock,
  Radio,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Star,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { AuthButton } from "@/components/auth/AuthButton";
import { createClient } from "@/lib/supabase/client";
import {
  STACK_PRESETS,
  getPresetModuleSet,
  type StackPresetId,
} from "@/lib/dashboard/presets";
import { PUBLIC_APP_URL } from "@/lib/config/app-url";
import { useDevPulseLiveStream } from "@/hooks/useDevPulseLiveStream";
import type { ZeroCodeConnectPlan } from "@/lib/connect/zero-code-connect";
import type { ModuleId } from "@/lib/modules/registry";
import {
  buildDevPulseJsonManifest,
  saveProjectManifestOverride,
  type DevPulseJsonLayoutWidget,
  type DevPulseJsonSources,
} from "@/lib/manifest/devpulse-json";
import { buildDefaultManifestWidgets } from "@/lib/layout/manifest-layout";
import { ModuleWidgetCustomizer } from "./ModuleWidgetCustomizer";
import {
  ALL_STANDARD_PLATFORMS,
  getStandardIngestSnippets,
  type StandardIngestPlatformId,
} from "@/lib/sdk-generator";

type WizardStepId =
  | "connect"
  | "detected_stack"
  | "modules"
  | "snippet"
  | "first_event";

const WIZARD_STEPS: Array<{ id: WizardStepId; number: number; label: string }> = [
  { id: "connect", number: 1, label: "Connect" },
  { id: "detected_stack", number: 2, label: "Detected Stack" },
  { id: "modules", number: 3, label: "Modules & Widgets" },
  { id: "snippet", number: 4, label: "Copy Snippet" },
  { id: "first_event", number: 5, label: "Confirm First Event" },
];

interface GitHubRepoChoice {
  id: number;
  name: string;
  fullName: string;
  owner: string;
  ownerType: "personal" | "organization";
  description: string | null;
  language: string | null;
  stars: number;
  isPrivate: boolean;
  updatedAt: string;
  alreadyImported: boolean;
}

interface GitHubOrgSummary {
  login: string;
  avatarUrl: string | null;
}

interface ProvisionedProjectState {
  id: string;
  name: string;
  slug: string;
  telemetryApiKey: string;
  summary: string[];
}

interface FirstEventBanner {
  id: string;
  source: string;
  summary: string;
  receivedAt: string;
}

interface DashboardOnboardingViewProps {
  user: {
    githubUsername: string;
    name?: string | null;
    avatarUrl?: string | null;
  };
  hasExistingProjects?: boolean;
}

function inferPlatformFromDetection(
  plan: ZeroCodeConnectPlan | null,
  languageHint?: string | null
): StandardIngestPlatformId {
  const eco = plan?.detectedStacks[0]?.ecosystem?.toLowerCase() || "";
  const lang = (languageHint || plan?.gitSource?.language || "").toLowerCase();

  if (plan?.registrySources.pypiPackage || eco === "python" || lang === "python") return "python";
  if (plan?.registrySources.rustCrate || eco === "rust" || lang === "rust") return "rust";
  if (plan?.registrySources.goModule || eco === "go" || lang === "go") return "go";
  if (eco === "android") return "android";
  if (eco === "jvm" || lang === "java" || lang === "kotlin") return "jvm";
  if (eco === "dotnet" || lang === "c#") return "dotnet";
  if (eco === "flutter" || lang === "dart") return "flutter";
  if (eco === "swift" || lang === "swift") return "swift";
  if (eco === "php" || lang === "php") return "php";
  if (eco === "ruby" || lang === "ruby") return "ruby";
  if (eco === "cpp" || lang === "c++" || lang === "c") return "cpp";
  if (plan?.suggestedPreset === "saas") return "web";
  return "node";
}

function buildFallbackStandaloneSources(
  pkgKind: string,
  pkgVal: string
): DevPulseJsonSources {
  const clean = pkgVal.trim();
  if (!clean) return {};
  switch (pkgKind) {
    case "npmPackage":
      return { npm: clean };
    case "pypiPackage":
      return { pypi: clean };
    case "rustCrate":
      return { crates: clean };
    case "goModule":
      return { go: clean };
    case "dockerImage":
      return { docker: clean };
    case "vscodeExtension":
      return { vscode: clean };
    case "mcpServerName":
      return { mcp: clean };
    default:
      return {};
  }
}

export function DashboardOnboardingView({
  user,
  hasExistingProjects = false,
}: DashboardOnboardingViewProps) {
  const router = useRouter();
  const [step, setStep] = useState<WizardStepId>("connect");

  // Step 1: Connect inputs & GitHub discovery
  const [connectInput, setConnectInput] = useState("");
  const [repos, setRepos] = useState<GitHubRepoChoice[]>([]);
  const [orgs, setOrgs] = useState<GitHubOrgSummary[]>([]);
  const [hasOAuthToken, setHasOAuthToken] = useState(true);
  const [selectedOwner, setSelectedOwner] = useState<string>("all");
  const [loadingRepos, setLoadingRepos] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");

  // Standalone (no-Git) fallback fields
  const [showStandaloneForm, setShowStandaloneForm] = useState(false);
  const [standaloneName, setStandaloneName] = useState(`${user.githubUsername} App`);
  const [standaloneType, setStandaloneType] = useState<"saas" | "desktop" | "package" | "mobile">("saas");
  const [standaloneUrl, setStandaloneUrl] = useState("");
  const [standalonePkgKind, setStandalonePkgKind] = useState<
    "pypiPackage" | "npmPackage" | "rustCrate" | "goModule" | "dockerImage" | "vscodeExtension" | "mcpServerName"
  >("pypiPackage");
  const [standalonePkgVal, setStandalonePkgVal] = useState("");
  const [isStandaloneMode, setIsStandaloneMode] = useState(false);

  // Step 2 & 3: Detected stack, preset, modules, widget layout & manifest
  const [detecting, setDetecting] = useState(false);
  const [detectTargetLabel, setDetectTargetLabel] = useState<string | null>(null);
  const [detectedPlan, setDetectedPlan] = useState<ZeroCodeConnectPlan | null>(null);
  const [activeConnectTarget, setActiveConnectTarget] = useState<string>("");

  const [projectName, setProjectName] = useState(`${user.githubUsername} App`);
  const [releaseTag, setReleaseTag] = useState("v1.0.0");
  const [selectedPreset, setSelectedPreset] = useState<StackPresetId>("saas");
  const [selectedModules, setSelectedModules] = useState<ModuleId[]>(() => [
    ...getPresetModuleSet("saas"),
  ]);
  const [manifestSources, setManifestSources] = useState<DevPulseJsonSources>({});
  const [layoutWidgets, setLayoutWidgets] = useState<DevPulseJsonLayoutWidget[]>(() =>
    buildDefaultManifestWidgets(getPresetModuleSet("saas"))
  );
  const [showManifestPreview, setShowManifestPreview] = useState(false);
  const [copiedManifest, setCopiedManifest] = useState(false);

  // Step 4 & 5: Provisioning, copyable standard ingest snippets & first-event verification
  const [provisioning, setProvisioning] = useState(false);
  const [provisionedProject, setProvisionedProject] = useState<ProvisionedProjectState | null>(null);
  const [snippetPlatform, setSnippetPlatform] = useState<StandardIngestPlatformId>("web");
  const [copiedSection, setCopiedSection] = useState<
    "sentry" | "otel" | "flags" | "key" | "import_sentry" | "import_posthog" | null
  >(null);
  const [firstEvent, setFirstEvent] = useState<FirstEventBanner | null>(null);
  const [sendingTestEvent, setSendingTestEvent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/v1/github/repos")
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d.repos)) setRepos(d.repos);
        if (Array.isArray(d.orgs)) setOrgs(d.orgs);
        if (typeof d.hasOAuthToken === "boolean") setHasOAuthToken(d.hasOAuthToken);
      })
      .catch(() => {})
      .finally(() => setLoadingRepos(false));
  }, []);

  // Live WebSocket listener during Step 5 (Confirm First Event)
  const liveTransport = useDevPulseLiveStream<{
    id?: string;
    errorName?: string;
    message?: string;
    createdAt?: string;
  }>({
    projectId: provisionedProject?.id || "",
    channel: "all",
    enabled: Boolean(provisionedProject && !firstEvent && step === "first_event"),
    onMessage: (evt) => {
      const eventId = evt.data?.id || evt.type || "live_evt";
      const summary = evt.data?.errorName
        ? `${evt.data.errorName}: ${evt.data.message || "Telemetry event received"}`
        : `Live WebSocket signal (${evt.type || "telemetry"})`;
      setFirstEvent({
        id: eventId,
        source: "websocket",
        summary,
        receivedAt: evt.data?.createdAt || new Date().toISOString(),
      });
    },
  });

  // Multi-protocol first-event polling across Sentry, OTLP traces, Loki logs, RUM & unified events
  useEffect(() => {
    if (!provisionedProject || firstEvent || step !== "first_event") return;
    let active = true;

    const checkFirstEvent = async () => {
      try {
        const res = await fetch(
          `/api/v1/projects/first-event?projectId=${encodeURIComponent(provisionedProject.id)}`
        );
        if (!res.ok) return;
        const data = await res.json();
        if (active && data?.received && data.event) {
          setFirstEvent({
            id: data.event.id,
            source: data.event.source,
            summary: data.event.summary,
            receivedAt: data.event.receivedAt,
          });
        }
      } catch {
        // ignore transient poll errors
      }
    };

    checkFirstEvent();
    const iv = setInterval(checkFirstEvent, 2500);
    return () => {
      active = false;
      clearInterval(iv);
    };
  }, [provisionedProject, firstEvent, step]);

  const syncGitHubOrgs = async () => {
    const supabase = createClient();
    await supabase.auth.signInWithOAuth({
      provider: "github",
      options: {
        scopes: "read:user user:email read:org",
        redirectTo: `${window.location.origin}/auth/callback`,
      },
    });
  };

  const applyPresetAndRebuildDefaults = (
    nextPreset: StackPresetId,
    explicitModules?: readonly ModuleId[],
    sourcesObj: Record<string, string | undefined> = {}
  ) => {
    const mods = explicitModules && explicitModules.length > 0
      ? [...explicitModules]
      : [...getPresetModuleSet(nextPreset)];
    setSelectedPreset(nextPreset);
    setSelectedModules(mods);
    setLayoutWidgets(buildDefaultManifestWidgets(mods, sourcesObj));
  };

  const handleDetectTarget = async (rawTarget: string, repoLanguageHint?: string | null) => {
    const clean = rawTarget.trim();
    if (!clean) {
      setError("Enter a repository URL, 'owner/repo', or package name.");
      return;
    }

    setError(null);
    setDetecting(true);
    setDetectTargetLabel(clean);
    setIsStandaloneMode(false);
    setActiveConnectTarget(clean);

    try {
      const res = await fetch("/api/v1/projects/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "detect", input: clean }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Unable to inspect repository or package.");
      }

      const plan = data as ZeroCodeConnectPlan;
      setDetectedPlan(plan);
      setProjectName(plan.name || clean);
      setReleaseTag(plan.previewMetrics?.latestVersion || "v1.0.0");

      const nextSources: DevPulseJsonSources = {
        ...(plan.manifest?.sources || {}),
        ...(plan.gitSource?.provider === "github" ? { github: plan.gitSource.repoSlug } : {}),
        ...(plan.registrySources.npmPackage ? { npm: plan.registrySources.npmPackage } : {}),
        ...(plan.registrySources.pypiPackage ? { pypi: plan.registrySources.pypiPackage } : {}),
        ...(plan.registrySources.rustCrate ? { crates: plan.registrySources.rustCrate } : {}),
        ...(plan.registrySources.goModule ? { go: plan.registrySources.goModule } : {}),
        ...(plan.registrySources.dockerImage ? { docker: plan.registrySources.dockerImage } : {}),
        ...(plan.registrySources.vscodeExtension ? { vscode: plan.registrySources.vscodeExtension } : {}),
        ...(plan.registrySources.mcpServerName ? { mcp: plan.registrySources.mcpServerName } : {}),
      };
      setManifestSources(nextSources);

      const nextPreset = (plan.suggestedPreset || "saas") as StackPresetId;
      applyPresetAndRebuildDefaults(nextPreset, plan.suggestedModules, nextSources);
      setSnippetPlatform(inferPlatformFromDetection(plan, repoLanguageHint));
      setStep("detected_stack");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to inspect stack.");
    } finally {
      setDetecting(false);
      setDetectTargetLabel(null);
    }
  };

  const handlePrepareStandalone = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const preset: StackPresetId =
      standaloneType === "mobile" ? "desktop" : standaloneType;
    const sources = buildFallbackStandaloneSources(standalonePkgKind, standalonePkgVal);

    setIsStandaloneMode(true);
    setDetectedPlan(null);
    setActiveConnectTarget("");
    setProjectName(standaloneName.trim() || `${user.githubUsername} App`);
    setReleaseTag("v1.0.0");
    setManifestSources(sources);
    applyPresetAndRebuildDefaults(preset, undefined, sources);

    if (standaloneType === "mobile") {
      setSnippetPlatform("android");
    } else if (standalonePkgKind === "pypiPackage") {
      setSnippetPlatform("python");
    } else if (standalonePkgKind === "rustCrate") {
      setSnippetPlatform("rust");
    } else if (standalonePkgKind === "goModule") {
      setSnippetPlatform("go");
    } else {
      setSnippetPlatform(preset === "saas" ? "web" : "node");
    }
    setStep("detected_stack");
  };

  const handleToggleModule = (modId: ModuleId, optional: boolean) => {
    if (!optional) return;
    setSelectedModules((prev) => {
      const next = prev.includes(modId)
        ? prev.filter((m) => m !== modId)
        : [...prev, modId];
      // Preserve custom ordering/visibility while syncing defaults for newly toggled modules
      const freshDefaults = buildDefaultManifestWidgets(
        next,
        manifestSources as Record<string, string | undefined>
      );
      const freshById = new Map(freshDefaults.map((w) => [w.id, w]));
      setLayoutWidgets((curWidgets) => {
        const retained = curWidgets.filter((w) => freshById.has(w.id));
        const retainedIds = new Set(retained.map((w) => w.id));
        const added = freshDefaults.filter((w) => !retainedIds.has(w.id));
        return [...retained, ...added];
      });
      return next;
    });
  };

  const manifestDraft = useMemo(
    () =>
      buildDevPulseJsonManifest({
        name: projectName || "devpulse-project",
        release: releaseTag || "v1.0.0",
        preset: selectedPreset,
        modules: selectedModules,
        sources: manifestSources,
        widgets: layoutWidgets,
      }),
    [projectName, releaseTag, selectedPreset, selectedModules, manifestSources, layoutWidgets]
  );

  const handleProvisionWorkspace = async () => {
    setError(null);
    setProvisioning(true);

    try {
      let data: any;
      if (isStandaloneMode) {
        const res = await fetch("/api/v1/projects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: projectName.trim() || `${user.githubUsername} App`,
            stackPreset: selectedPreset,
            websiteUrl: standaloneUrl.trim() || null,
            modules: selectedModules,
            widgets: layoutWidgets,
            ...(standalonePkgVal.trim() ? { [standalonePkgKind]: standalonePkgVal.trim() } : {}),
          }),
        });
        data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to create workspace.");
      } else {
        const res = await fetch("/api/v1/projects/connect", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "connect",
            input: activeConnectTarget,
            name: projectName.trim() || detectedPlan?.name || activeConnectTarget,
            preset: selectedPreset,
            modules: selectedModules,
            widgets: layoutWidgets,
          }),
        });
        data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to connect project.");
      }

      const proj = data.project;
      if (!proj?.id) {
        throw new Error("Workspace created without a project ID.");
      }

      if (manifestDraft.manifest) {
        saveProjectManifestOverride(proj.id, manifestDraft.manifest);
      }

      const apiKey =
        typeof proj.telemetryApiKey === "string" && !proj.telemetryApiKey.endsWith("...")
          ? proj.telemetryApiKey
          : "dp_live_your_project_key";

      setProvisionedProject({
        id: proj.id,
        name: proj.name || projectName,
        slug: proj.slug,
        telemetryApiKey: apiKey,
        summary: Array.isArray(data.summary) ? data.summary : [],
      });
      setFirstEvent(null);
      setStep("snippet");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Provisioning failed.");
    } finally {
      setProvisioning(false);
    }
  };

  const handleSendTestEvent = async () => {
    if (!provisionedProject) return;
    setError(null);
    setSendingTestEvent(true);
    try {
      const res = await fetch("/api/v1/crashes/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: provisionedProject.id }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Test event request failed");
      }
      if (data.eventId) {
        setFirstEvent({
          id: data.eventId,
          source: "crash_or_sentry",
          summary: `SessionVerificationError verified (${data.eventId})`,
          receivedAt: new Date().toISOString(),
        });
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not send test event.");
    } finally {
      setSendingTestEvent(false);
    }
  };

  const copyText = async (
    text: string,
    target: "sentry" | "otel" | "flags" | "key" | "manifest" | "import_sentry" | "import_posthog"
  ) => {
    try {
      await navigator.clipboard.writeText(text);
      if (target === "manifest") {
        setCopiedManifest(true);
        setTimeout(() => setCopiedManifest(false), 1500);
      } else {
        setCopiedSection(target);
        setTimeout(() => setCopiedSection(null), 1500);
      }
    } catch {
      // ignore clipboard errors
    }
  };

  const downloadManifest = () => {
    if (!manifestDraft.json) return;
    const blob = new Blob([manifestDraft.json], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "devpulse.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  const snippets = useMemo(
    () =>
      getStandardIngestSnippets(snippetPlatform, {
        apiKey: provisionedProject?.telemetryApiKey || "dp_live_your_key",
        projectId: provisionedProject?.id || "YOUR_PROJECT_ID",
        endpoint:
          typeof window !== "undefined" ? window.location.origin : PUBLIC_APP_URL,
      }),
    [snippetPlatform, provisionedProject]
  );

  const ownerTabs = Array.from(
    new Set([user.githubUsername, ...orgs.map((o) => o.login)])
  );

  const filteredRepos = repos.filter((r) => {
    if (selectedOwner !== "all" && r.owner.toLowerCase() !== selectedOwner.toLowerCase()) {
      return false;
    }
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      r.fullName.toLowerCase().includes(q) ||
      (r.description || "").toLowerCase().includes(q) ||
      (r.language || "").toLowerCase().includes(q)
    );
  });

  const activeStepIndex = WIZARD_STEPS.findIndex((s) => s.id === step);

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col justify-between selection:bg-indigo-500/30 selection:text-white">
      <header className="w-full border-b border-zinc-800/80 bg-zinc-950/70 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="font-extrabold text-white text-base tracking-tight">DevPulse</span>
            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-400 border border-indigo-500/20">
              Guided Setup Wizard
            </span>
            {hasExistingProjects && (
              <Link
                href="/dashboard"
                className="text-xs text-zinc-400 hover:text-white transition"
              >
                ← Back to Dashboard
              </Link>
            )}
          </div>
          <AuthButton />
        </div>
      </header>

      <main className="max-w-4xl mx-auto w-full px-4 py-10 space-y-6 relative">
        <div className="text-center space-y-2.5">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-zinc-900 border border-zinc-800 text-xs text-zinc-300">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            <span>Verified Account: @{user.githubUsername}</span>
          </div>

          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
            Zero-Code Connect to First Live Event
          </h1>
          <p className="text-xs sm:text-sm text-zinc-400 max-w-2xl mx-auto leading-relaxed">
            Connect any repository or package, review your detected stack, customize modules and widget
            layout into <code className="text-cyan-300">devpulse.json</code>, copy a standard SDK
            snippet, and verify your first event without leaving this session.
          </p>
        </div>

        {/* 5-Step Guided Progress Bar */}
        <nav aria-label="Onboarding progress" className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs font-mono">
          {WIZARD_STEPS.map((item, idx) => {
            const isCurrent = item.id === step;
            const isDone =
              idx < activeStepIndex ||
              (item.id === "first_event" && Boolean(firstEvent));
            return (
              <div
                key={item.id}
                aria-current={isCurrent ? "step" : undefined}
                className={`px-3 py-2 rounded-xl border flex items-center gap-2 transition ${
                  isDone
                    ? "bg-emerald-600/15 border-emerald-500/40 text-emerald-200"
                    : isCurrent
                      ? "bg-indigo-600/20 border-indigo-400/60 text-white"
                      : "bg-zinc-900/70 border-zinc-800 text-zinc-500"
                }`}
              >
                <span className="font-bold">
                  {isDone ? "✓" : `${item.number}.`}
                </span>
                <span className="truncate">{item.label}</span>
              </div>
            );
          })}
        </nav>

        {error && (
          <div
            role="alert"
            className="p-3.5 rounded-xl bg-red-950/50 border border-red-500/40 text-red-200 text-xs text-center"
          >
            {error}
          </div>
        )}

        {/* STEP 1: CONNECT */}
        {step === "connect" && (
          <div className="space-y-5">
            {!loadingRepos && (!hasOAuthToken || orgs.length === 0) && (
              <div className="p-4 rounded-2xl bg-indigo-950/35 border border-indigo-500/40 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 text-xs text-indigo-200">
                  <Building2 className="w-4 h-4 text-indigo-400 shrink-0" />
                  <span>
                    Grant GitHub <code className="text-indigo-300">read:org</code> permission to
                    include organization repositories.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={syncGitHubOrgs}
                  className="shrink-0 flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white transition"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Sync GitHub Orgs</span>
                </button>
              </div>
            )}

            {/* Zero-Code Paste URL / Package Bar */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleDetectTarget(connectInput);
              }}
              className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="zero-code-connect-input" className="text-xs font-bold text-white flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-cyan-400" />
                  <span>Paste a Repository URL, <code className="text-cyan-300">owner/repo</code>, or Package Name</span>
                </label>
                <span className="text-[11px] text-zinc-500">Zero app code required</span>
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  id="zero-code-connect-input"
                  type="text"
                  value={connectInput}
                  onChange={(e) => setConnectInput(e.target.value)}
                  placeholder="e.g. RitualDev-Lab/devpulse, https://github.com/org/app, pypi:fastapi, or @scope/pkg"
                  className="flex-1 px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-white placeholder-zinc-500 focus:outline-none focus:border-cyan-500"
                />
                <button
                  type="submit"
                  disabled={detecting || !connectInput.trim()}
                  className="shrink-0 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-xs font-semibold text-white transition"
                >
                  {detecting && detectTargetLabel === connectInput.trim() ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ArrowRight className="w-3.5 h-3.5" />
                  )}
                  <span>Detect Stack</span>
                </button>
              </div>
            </form>

            {/* Migration / Importers (1-Command CLI Import) */}
            <div className="rounded-2xl bg-zinc-900/80 border border-zinc-800 p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-white">
                  Migrating from Sentry or PostHog? Run 1-command CLI import
                </span>
                <span className="text-[11px] text-zinc-400">
                  Imports projects, alerts, releases &amp; historical baselines (also supports{" "}
                  <code className="text-cyan-300">@ritualdev-lab/devpulse-react-native</code>)
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px] font-mono">
                {[
                  {
                    id: "import_sentry" as const,
                    label: "Copy Sentry Import",
                    cmd: 'npx @ritualdev-lab/devpulse-cli import sentry --token "$SENTRY_AUTH_TOKEN" --org my-org --project app',
                  },
                  {
                    id: "import_posthog" as const,
                    label: "Copy PostHog Import",
                    cmd: 'npx @ritualdev-lab/devpulse-cli import posthog --token "$POSTHOG_PERSONAL_API_KEY" --project-id 12345',
                  },
                ].map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800"
                  >
                    <span className="truncate text-zinc-300">{item.cmd}</span>
                    <button
                      type="button"
                      onClick={() => copyText(item.cmd, item.id)}
                      className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-md bg-zinc-900 border border-zinc-700 text-[10px] text-zinc-200 hover:text-white"
                    >
                      {copiedSection === item.id ? (
                        <Check className="w-3 h-3 text-emerald-400" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>{copiedSection === item.id ? "Copied" : item.label}</span>
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* Discovered Personal & Org GitHub Repositories */}
            <div className="rounded-2xl bg-zinc-900/80 border border-zinc-800 shadow-xl overflow-hidden">
              <div className="p-4 border-b border-zinc-800 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <GitBranch className="w-4 h-4 text-indigo-400" />
                    <span className="text-xs font-bold text-white">
                      Or Pick an Owned Repository ({filteredRepos.length})
                    </span>
                  </div>
                  <div className="relative w-full sm:w-64">
                    <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Filter repositories..."
                      className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setSelectedOwner("all")}
                    className={`px-2.5 py-1 rounded-lg font-medium transition ${
                      selectedOwner === "all"
                        ? "bg-indigo-600 text-white"
                        : "bg-zinc-950 border border-zinc-800 text-zinc-400 hover:text-white"
                    }`}
                  >
                    All ({repos.length})
                  </button>
                  {ownerTabs.map((owner) => (
                    <button
                      key={owner}
                      type="button"
                      onClick={() => setSelectedOwner(owner)}
                      className={`px-2.5 py-1 rounded-lg font-medium transition flex items-center gap-1 ${
                        selectedOwner.toLowerCase() === owner.toLowerCase()
                          ? "bg-indigo-600 text-white"
                          : "bg-zinc-950 border border-zinc-800 text-zinc-400 hover:text-white"
                      }`}
                    >
                      {owner.toLowerCase() !== user.githubUsername.toLowerCase() && (
                        <Building2 className="w-3 h-3 text-cyan-400" />
                      )}
                      <span>{owner}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="max-h-72 overflow-y-auto divide-y divide-zinc-800/70">
                {loadingRepos ? (
                  <div className="p-8 flex items-center justify-center gap-2 text-xs text-zinc-400">
                    <Loader2 className="w-4 h-4 animate-spin text-indigo-400" />
                    <span>Discovering personal &amp; organization repositories...</span>
                  </div>
                ) : filteredRepos.length === 0 ? (
                  <div className="p-6 text-center text-xs text-zinc-500">
                    No repositories matched. Paste any public repo/package above or use a standalone workspace below.
                  </div>
                ) : (
                  filteredRepos.map((repo) => (
                    <div
                      key={repo.id}
                      className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-zinc-950/60 transition"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-semibold text-white truncate">
                            {repo.fullName}
                          </span>
                          {repo.ownerType === "organization" && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 font-medium">
                              Org
                            </span>
                          )}
                          {repo.isPrivate && <Lock className="w-3 h-3 text-amber-400 shrink-0" />}
                          {repo.language && (
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-300">
                              {repo.language}
                            </span>
                          )}
                          <span className="text-[10px] text-zinc-500 flex items-center gap-0.5">
                            <Star className="w-3 h-3 text-amber-400" />
                            {repo.stars}
                          </span>
                        </div>
                        {repo.description && (
                          <p className="text-[11px] text-zinc-500 truncate mt-0.5">
                            {repo.description}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={detecting}
                        onClick={() => handleDetectTarget(repo.fullName, repo.language)}
                        className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-[11px] font-semibold text-white transition"
                      >
                        {detecting && detectTargetLabel === repo.fullName ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <ArrowRight className="w-3 h-3" />
                        )}
                        <span>Inspect Stack</span>
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Standalone App / No Git Repo Option */}
            <div className="rounded-2xl bg-zinc-900/60 border border-zinc-800 p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-bold text-zinc-200">
                  <Layers className="w-4 h-4 text-emerald-400" />
                  <span>Starting without a Git repository?</span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowStandaloneForm((v) => !v)}
                  className="text-xs font-semibold text-emerald-300 hover:underline"
                >
                  {showStandaloneForm ? "Hide form" : "Configure Standalone App →"}
                </button>
              </div>

              {showStandaloneForm && (
                <form onSubmit={handlePrepareStandalone} className="space-y-3 pt-2 border-t border-zinc-800">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {(
                      [
                        { id: "saas", label: "Web / SaaS / OCI" },
                        { id: "mobile", label: "Mobile (RN / Flutter)" },
                        { id: "desktop", label: "Desktop (Tauri / Electron)" },
                        { id: "package", label: "Package (PyPI / npm)" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setStandaloneType(opt.id)}
                        className={`px-3 py-2 rounded-xl border text-xs font-semibold text-left transition ${
                          standaloneType === opt.id
                            ? "bg-emerald-600/20 border-emerald-500 text-emerald-200"
                            : "bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-white"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      required
                      value={standaloneName}
                      onChange={(e) => setStandaloneName(e.target.value)}
                      placeholder="App or Project Name"
                      className="px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white"
                    />
                    <input
                      type="url"
                      value={standaloneUrl}
                      onChange={(e) => setStandaloneUrl(e.target.value)}
                      placeholder="Website / Health URL (optional)"
                      className="px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-white"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <select
                      value={standalonePkgKind}
                      onChange={(e) => setStandalonePkgKind(e.target.value as any)}
                      className="px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white"
                    >
                      <option value="pypiPackage">PyPI (Python)</option>
                      <option value="npmPackage">npm Package</option>
                      <option value="rustCrate">Rust Crate</option>
                      <option value="goModule">Go Module</option>
                      <option value="dockerImage">Docker Image</option>
                      <option value="vscodeExtension">VS Code Extension</option>
                      <option value="mcpServerName">MCP Server</option>
                    </select>
                    <input
                      type="text"
                      value={standalonePkgVal}
                      onChange={(e) => setStandalonePkgVal(e.target.value)}
                      placeholder="Optional package slug"
                      className="sm:col-span-2 px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-white"
                    />
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      className="py-2 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition"
                    >
                      Continue with Standalone Setup →
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        )}

        {/* STEP 2: DETECTED STACK */}
        {step === "detected_stack" && (
          <div className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-5 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-white flex items-center gap-2">
                  <Cpu className="w-4 h-4 text-cyan-400" />
                  <span>Detected Stack &amp; Workspace Preset</span>
                </h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Review detected manifests, registry sources, and confirm your starting preset.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStep("connect")}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-zinc-300 hover:text-white"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Change Source</span>
              </button>
            </div>

            {detectedPlan && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="p-3.5 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                    Detected Ecosystems &amp; Manifests
                  </div>
                  {detectedPlan.detectedStacks.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {detectedPlan.detectedStacks.map((st, idx) => (
                        <span
                          key={`${st.ecosystem}-${idx}`}
                          className="px-2 py-1 rounded-lg bg-cyan-500/12 border border-cyan-500/35 text-[11px] font-mono text-cyan-200"
                        >
                          {st.ecosystem} ({st.manifestFile})
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-zinc-500">
                      No root language manifest found — using preset defaults.
                    </p>
                  )}
                  {detectedPlan.dependencyGraph && detectedPlan.dependencyGraph.totalDependencies > 0 && (
                    <div className="p-2.5 rounded-lg bg-zinc-900 border border-indigo-500/30 text-[11px] space-y-1">
                      <div className="font-semibold text-indigo-300">
                        Lockfile Dependency Tree Detected ({detectedPlan.dependencyGraph.totalDependencies} packages)
                      </div>
                      <div className="text-zinc-400 font-mono">
                        {detectedPlan.dependencyGraph.directCount} direct &bull;{" "}
                        {detectedPlan.dependencyGraph.transitiveCount} transitive &bull;{" "}
                        {detectedPlan.dependencyGraph.lockfilesFound.join(", ")}
                      </div>
                    </div>
                  )}
                  {detectedPlan.summary.length > 0 && (
                    <ul className="space-y-1 text-[11px] text-emerald-300 pt-1">
                      {detectedPlan.summary.slice(0, 4).map((line) => (
                        <li key={line} className="flex items-center gap-1.5">
                          <CheckCircle2 className="w-3 h-3 shrink-0" />
                          <span>{line}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="p-3.5 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                    Auto-Connected Sources &amp; Preview Metrics
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-[11px] font-mono">
                    {Object.entries(manifestSources).map(([k, v]) => (
                      <span
                        key={k}
                        className="px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-200"
                      >
                        {k}: {v}
                      </span>
                    ))}
                    {Object.keys(manifestSources).length === 0 && (
                      <span className="text-zinc-500">Direct telemetry SDK ingest</span>
                    )}
                  </div>
                  {(detectedPlan.previewMetrics.stars ||
                    detectedPlan.previewMetrics.monthlyDownloads ||
                    detectedPlan.previewMetrics.latestVersion) && (
                    <div className="flex flex-wrap gap-3 text-[11px] text-zinc-400 pt-1">
                      {detectedPlan.previewMetrics.stars !== undefined && (
                        <span>Stars: {detectedPlan.previewMetrics.stars.toLocaleString("en-US")}</span>
                      )}
                      {detectedPlan.previewMetrics.monthlyDownloads !== undefined && (
                        <span>
                          Downloads: {detectedPlan.previewMetrics.monthlyDownloads.toLocaleString("en-US")}
                        </span>
                      )}
                      {detectedPlan.previewMetrics.latestVersion && (
                        <span>Latest: {detectedPlan.previewMetrics.latestVersion}</span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1 text-xs text-zinc-400">
                <span className="font-semibold text-zinc-200">Workspace Name</span>
                <input
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white"
                />
              </label>
              <label className="space-y-1 text-xs text-zinc-400">
                <span className="font-semibold text-zinc-200">Initial Release Tag</span>
                <input
                  value={releaseTag}
                  onChange={(e) => setReleaseTag(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-white"
                />
              </label>
            </div>

            <div className="space-y-2">
              <span className="text-xs font-semibold text-zinc-200">Recommended Stack Preset</span>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                {Object.values(STACK_PRESETS).map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() =>
                      applyPresetAndRebuildDefaults(
                        preset.id,
                        undefined,
                        manifestSources as Record<string, string | undefined>
                      )
                    }
                    className={`p-3 rounded-xl border text-left transition ${
                      selectedPreset === preset.id
                        ? "bg-indigo-600/20 border-indigo-500 text-white"
                        : "bg-zinc-950 border-zinc-800 text-zinc-400 hover:border-zinc-700"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-bold text-white">{preset.name}</span>
                      {detectedPlan?.suggestedPreset === preset.id && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                          Recommended
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] font-mono text-indigo-300 mt-0.5">{preset.badge}</div>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setStep("modules")}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white transition"
              >
                <span>Toggle Modules &amp; Arrange Widgets</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* STEP 3: TOGGLE MODULES & CUSTOMIZE WIDGET LAYOUT */}
        {step === "modules" && (
          <div className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-5 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-white flex items-center gap-2">
                  <Layers className="w-4 h-4 text-cyan-400" />
                  <span>Toggle Modules &amp; Customize Dashboard Layout</span>
                </h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Choose modules and pick/arrange their widgets. Everything saves to your database
                  and <code className="text-cyan-300">devpulse.json</code> manifest.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStep("detected_stack")}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-zinc-300 hover:text-white"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back</span>
              </button>
            </div>

            <ModuleWidgetCustomizer
              selectedModules={selectedModules}
              onToggleModule={handleToggleModule}
              widgets={layoutWidgets}
              onWidgetsChange={setLayoutWidgets}
              showModuleToggles
            />

            {/* Collapsible devpulse.json manifest preview */}
            <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setShowManifestPreview((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-cyan-300 hover:underline"
                >
                  <FileJson2 className="w-3.5 h-3.5" />
                  <span>
                    {showManifestPreview
                      ? "Hide devpulse.json manifest"
                      : "Preview devpulse.json manifest (modules + layout.widgets)"}
                  </span>
                </button>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!manifestDraft.json}
                    onClick={downloadManifest}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-zinc-900 border border-zinc-800 text-[11px] text-zinc-300 hover:text-white"
                  >
                    <Download className="w-3 h-3" />
                    <span>Download</span>
                  </button>
                  <button
                    type="button"
                    disabled={!manifestDraft.json}
                    onClick={() => manifestDraft.json && copyText(manifestDraft.json, "manifest")}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-zinc-900 border border-zinc-800 text-[11px] text-zinc-300 hover:text-white"
                  >
                    {copiedManifest ? (
                      <Check className="w-3 h-3 text-emerald-400" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    <span>{copiedManifest ? "Copied" : "Copy"}</span>
                  </button>
                </div>
              </div>
              {showManifestPreview && manifestDraft.json && (
                <pre className="text-[11px] font-mono text-zinc-300 overflow-x-auto max-h-60 pt-2 border-t border-zinc-800">
                  {manifestDraft.json}
                </pre>
              )}
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                disabled={provisioning}
                onClick={handleProvisionWorkspace}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white transition"
              >
                {provisioning ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ArrowRight className="w-3.5 h-3.5" />
                )}
                <span>
                  {provisioning
                    ? "Provisioning Workspace & Saving Manifest..."
                    : "Save Layout & Generate Snippet"}
                </span>
              </button>
            </div>
          </div>
        )}

        {/* STEP 4: COPY SNIPPET */}
        {step === "snippet" && provisionedProject && (
          <div className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-5 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-white flex items-center gap-2">
                  <Code2 className="w-4 h-4 text-indigo-400" />
                  <span>Copy Standard Ingest Snippet ({provisionedProject.name})</span>
                </h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Send crashes with Sentry, traces/logs with OpenTelemetry, and flags/feedback over
                  DevPulse HTTP — using your freshly provisioned project key.
                </p>
              </div>
              <div className="flex items-center gap-2 text-[11px] font-mono">
                <span className="px-2.5 py-1 rounded-lg bg-zinc-950 border border-zinc-800 text-emerald-300">
                  Key: {provisionedProject.telemetryApiKey.slice(0, 14)}…
                </span>
                <button
                  type="button"
                  onClick={() => copyText(provisionedProject.telemetryApiKey, "key")}
                  className="px-2.5 py-1 rounded-lg bg-zinc-950 border border-zinc-800 text-zinc-300 hover:text-white inline-flex items-center gap-1"
                >
                  {copiedSection === "key" ? (
                    <Check className="w-3 h-3 text-emerald-400" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  <span>{copiedSection === "key" ? "Copied Key" : "Copy API Key"}</span>
                </button>
              </div>
            </div>

            {/* Platform picker */}
            <div className="flex flex-wrap gap-1.5">
              {ALL_STANDARD_PLATFORMS.map((plat) => (
                <button
                  key={plat.id}
                  type="button"
                  onClick={() => setSnippetPlatform(plat.id)}
                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium transition ${
                    snippetPlatform === plat.id
                      ? "bg-indigo-600 border-indigo-500 text-white"
                      : "bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-white"
                  }`}
                >
                  {plat.label}
                </button>
              ))}
            </div>

            {/* 3 Standard Snippets */}
            <div className="space-y-3">
              {[
                {
                  id: "sentry" as const,
                  title: "1. Errors & Crashes (Sentry SDK)",
                  code: snippets.sentryErrorsSnippet,
                },
                {
                  id: "otel" as const,
                  title: "2. Traces & Logs (OpenTelemetry SDK)",
                  code: snippets.otelTracesLogsSnippet,
                },
                {
                  id: "flags" as const,
                  title: "3. Feature Flags & User Feedback (DevPulse REST)",
                  code: snippets.devpulseFlagsFeedbackSnippet,
                },
              ].map((block) => (
                <div
                  key={block.id}
                  className="rounded-xl bg-zinc-950 border border-zinc-800 overflow-hidden"
                >
                  <div className="px-3.5 py-2 border-b border-zinc-800 flex items-center justify-between text-xs">
                    <span className="font-semibold text-zinc-200">{block.title}</span>
                    <button
                      type="button"
                      onClick={() => copyText(block.code, block.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-zinc-900 border border-zinc-800 text-[11px] text-zinc-300 hover:text-white"
                    >
                      {copiedSection === block.id ? (
                        <Check className="w-3 h-3 text-emerald-400" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>{copiedSection === block.id ? "Copied" : "Copy Snippet"}</span>
                    </button>
                  </div>
                  <pre className="p-3.5 text-[11px] font-mono text-zinc-300 overflow-x-auto leading-relaxed">
                    {block.code}
                  </pre>
                </div>
              ))}
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setStep("first_event")}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white transition"
              >
                <span>Continue to Confirm First Event</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* STEP 5: CONFIRM FIRST EVENT */}
        {step === "first_event" && provisionedProject && (
          <div className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-white flex items-center gap-2">
                  <Radio className="w-4 h-4 text-emerald-400" />
                  <span>Confirm First Live Event ({provisionedProject.name})</span>
                </h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Trigger the snippet you copied in your app or fire an instant verified beacon right
                  here — no page reload or dashboard navigation needed.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStep("snippet")}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-zinc-300 hover:text-white"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Snippet</span>
              </button>
            </div>

            {!firstEvent ? (
              <div className="p-5 rounded-xl bg-zinc-950 border border-amber-500/30 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 text-xs text-amber-200">
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-400 animate-ping" />
                    <span className="font-semibold">Listening for first event…</span>
                    <span className="text-[11px] font-mono text-zinc-400">
                      (transport: {liveTransport} + /api/v1/projects/first-event)
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={sendingTestEvent}
                    onClick={handleSendTestEvent}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white transition"
                  >
                    {sendingTestEvent ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {sendingTestEvent ? "Sending Test Event..." : "Send Test Event & Verify"}
                    </span>
                  </button>
                </div>
                <p className="text-[11px] text-zinc-400 leading-relaxed">
                  Waiting for your first crash envelope, OpenTelemetry trace, Loki log, RUM
                  pageview, or unified event for project{" "}
                  <code className="text-cyan-300">{provisionedProject.id}</code>.
                </p>
              </div>
            ) : (
              <div className="p-5 rounded-xl bg-emerald-950/35 border border-emerald-500/45 space-y-3">
                <div className="flex items-center gap-2 text-emerald-300 text-sm font-bold">
                  <CheckCircle2 className="w-5 h-5" />
                  <span>First Live Event Confirmed in Session!</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs font-mono">
                  <div className="p-2.5 rounded-lg bg-zinc-950/80 border border-zinc-800">
                    <div className="text-[10px] text-zinc-500 uppercase">Event ID</div>
                    <div className="text-emerald-200 truncate">{firstEvent.id}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-zinc-950/80 border border-zinc-800">
                    <div className="text-[10px] text-zinc-500 uppercase">Ingest Channel</div>
                    <div className="text-cyan-200">{firstEvent.source}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-zinc-950/80 border border-zinc-800">
                    <div className="text-[10px] text-zinc-500 uppercase">Received</div>
                    <div className="text-zinc-200 truncate">{firstEvent.receivedAt}</div>
                  </div>
                </div>
                <p className="text-xs text-zinc-300">{firstEvent.summary}</p>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <button
                type="button"
                disabled={!manifestDraft.json}
                onClick={downloadManifest}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-medium text-zinc-200 hover:border-zinc-700"
              >
                <Download className="w-3.5 h-3.5 text-cyan-400" />
                <span>Download devpulse.json</span>
              </button>

              <div className="flex items-center gap-2">
                {firstEvent && (
                  <button
                    type="button"
                    disabled={sendingTestEvent}
                    onClick={handleSendTestEvent}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-200 transition"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Send Another Event</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    router.push(`/dashboard?project=${encodeURIComponent(provisionedProject.slug)}`);
                    router.refresh();
                  }}
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white transition"
                >
                  <span>Enter Mission Control</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}
      </main>

      <footer className="border-t border-zinc-900 bg-zinc-950 py-6 text-center text-xs text-zinc-600">
        DevPulse &bull; Enterprise Developer Command Center
      </footer>
    </div>
  );
}
