"use client";

import React, { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Loader2, RotateCcw, SlidersHorizontal, Sparkles } from "lucide-react";
import {
  MODULE_REGISTRY,
  type ModuleId,
} from "@/lib/modules/registry";
import {
  MODULAR_PROFILE_TEMPLATES,
  normalizeEnabledModulesSelection,
  resolveProjectModuleIds,
  type ProjectModuleInput,
} from "@/lib/dashboard/project-modules";
import {
  buildDevPulseJsonFromProject,
  readProjectManifestOverride,
  saveProjectManifestOverride,
} from "@/lib/manifest/devpulse-json";

interface WorkspaceModulesPanelProps {
  project: ProjectModuleInput;
  isDemo?: boolean;
}

const REPLACES_BADGE: Partial<Record<ModuleId, string>> = {
  packages: "Replaces npmjs / PyPI manual checks",
  crashes: "Replaces Sentry error seats",
  security: "Replaces Socket.dev / Snyk tabs",
  analytics: "Replaces GA4 + Web Audit tools",
  uptime: "Replaces Pingdom / UptimeRobot",
  traces: "Replaces Datadog / Jaeger APM",
  logs: "Replaces Papertrail / Grafana Loki",
  git: "Preserves 14+ day GitHub traffic",
  flags: "Replaces LaunchDarkly basic rollouts",
  feedback: "Public bug portal & voting",
  mcp: "AI agent tool latency & cost guard",
  revenue: "Read-only Stripe / Dodo MRR",
  defense: "Edge WAF & Turnstile bot shield",
};

export function WorkspaceModulesPanel({
  project,
  isDemo = false,
}: WorkspaceModulesPanelProps) {
  const router = useRouter();
  const initialActive = useMemo(
    () => resolveProjectModuleIds(project, isDemo),
    [project, isDemo]
  );

  const [enabledModules, setEnabledModules] = useState<ModuleId[]>(initialActive);
  const [selectedPreset, setSelectedPreset] = useState<string>(project.stackPreset || "saas");
  const [syncWidgetsOnSave, setSyncWidgetsOnSave] = useState(true);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const optionalModules = useMemo(
    () => MODULE_REGISTRY.filter((m) => m.optional && m.id !== "admin"),
    []
  );

  const toggleModule = (modId: ModuleId) => {
    setEnabledModules((prev) => {
      const exists = prev.includes(modId);
      const next = exists ? prev.filter((id) => id !== modId) : [...prev, modId];
      return normalizeEnabledModulesSelection(next);
    });
    setStatusMsg(null);
  };

  const applyTemplate = (templateId: string) => {
    const tpl = MODULAR_PROFILE_TEMPLATES.find((t) => t.id === templateId);
    if (!tpl) return;
    const normalized = normalizeEnabledModulesSelection(tpl.modules);
    setEnabledModules(normalized);
    setSelectedPreset(tpl.preset);
    void persistModules(normalized, tpl.preset, false, `Applied "${tpl.label}" profile`);
  };

  const persistModules = async (
    modulesToSave: ModuleId[],
    presetOverride?: string,
    resetToAuto = false,
    successText = "Workspace modules updated."
  ) => {
    if (isDemo) {
      setStatusMsg({
        ok: true,
        text: "Demo preview updated locally — sign in to save permanently to your workspace.",
      });
      return;
    }

    setSaving(true);
    setStatusMsg(null);

    try {
      const res = await fetch("/api/v1/projects/modules", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          enabledModules: resetToAuto ? [] : modulesToSave,
          resetToAuto,
          stackPreset: presetOverride || selectedPreset,
          syncWidgets: syncWidgetsOnSave,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to save modules");
      }

      const nextList: ModuleId[] = Array.isArray(data.enabledModules)
        ? data.enabledModules
        : modulesToSave;
      setEnabledModules(nextList);

      const existingOverride = readProjectManifestOverride(project.id);
      const baseManifest = buildDevPulseJsonFromProject({
        ...project,
        stackPreset: presetOverride || selectedPreset,
        enabledModules: nextList,
      });
      saveProjectManifestOverride(project.id, {
        ...baseManifest,
        ...(existingOverride?.layout ? { layout: existingOverride.layout } : {}),
        modules: nextList,
      });

      setStatusMsg({ ok: true, text: successText });
      router.refresh();
    } catch (err: unknown) {
      setStatusMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Could not save workspace modules.",
      });
    } finally {
      setSaving(false);
    }
  };

  const activeOptionalCount = optionalModules.filter((m) =>
    enabledModules.includes(m.id)
  ).length;

  return (
    <section className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-5 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-cyan-400" />
            <span>Workspace Modules — Turn ON Only What You Use</span>
          </h2>
          <p className="text-xs text-zinc-400 max-w-2xl leading-relaxed">
            Hide unused tabs and cards cleanly. Only ship a web or mobile app? Turn off Git &amp;
            npm. Only maintain Git + npm? Turn off Web Audit &amp; SEO. Settings sync across sidebar,
            dashboard cards, and <code className="text-cyan-300">devpulse.json</code>.
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <span className="px-2.5 py-1 rounded-lg bg-zinc-950 border border-zinc-800 font-mono text-cyan-300">
            {activeOptionalCount} / {optionalModules.length} ON
          </span>
          <button
            type="button"
            disabled={saving}
            onClick={() =>
              void persistModules(
                enabledModules,
                undefined,
                true,
                "Reset modules to automatic stack detection."
              )
            }
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 transition disabled:opacity-50"
            title="Restore automatic capability detection"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Auto-Detect</span>
          </button>
        </div>
      </div>

      {/* 1-Click Modular Focus Profiles */}
      <div className="space-y-2">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5 text-indigo-400" />
          <span>Quick 1-Click Focus Profiles</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {MODULAR_PROFILE_TEMPLATES.map((tpl) => {
            const matches =
              tpl.modules.every((m) => enabledModules.includes(m)) &&
              optionalModules.filter((m) => enabledModules.includes(m.id)).length ===
                tpl.modules.filter((m) => m !== "overview" && m !== "settings").length;
            return (
              <button
                key={tpl.id}
                type="button"
                disabled={saving}
                onClick={() => applyTemplate(tpl.id)}
                className={`p-3 rounded-xl border text-left transition space-y-1 ${
                  matches
                    ? "bg-cyan-500/15 border-cyan-500/50 text-white"
                    : "bg-zinc-950 border-zinc-800 text-zinc-300 hover:border-zinc-700"
                }`}
              >
                <div className="text-xs font-bold text-white">{tpl.label}</div>
                <p className="text-[11px] text-zinc-400 leading-snug">{tpl.description}</p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Individual Module ON / OFF Switches */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
        {optionalModules.map((mod) => {
          const isOn = enabledModules.includes(mod.id);
          const replaces = REPLACES_BADGE[mod.id];
          return (
            <button
              key={mod.id}
              type="button"
              role="switch"
              aria-checked={isOn}
              onClick={() => toggleModule(mod.id)}
              className={`p-3.5 rounded-xl border text-left transition flex items-start justify-between gap-3 ${
                isOn
                  ? "bg-zinc-950 border-emerald-500/40 text-white shadow-sm shadow-emerald-500/5"
                  : "bg-zinc-950/50 border-zinc-800/80 text-zinc-400 hover:border-zinc-700"
              }`}
            >
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-xs font-bold text-white">{mod.navPage.label}</span>
                  <span className="text-[10px] font-mono text-zinc-500">{mod.id}</span>
                </div>
                <p className="text-[11px] text-zinc-400 leading-snug line-clamp-2">
                  {mod.description}
                </p>
                {replaces && (
                  <div className="text-[10px] font-medium text-cyan-300/90">{replaces}</div>
                )}
              </div>

              <div
                className={`shrink-0 mt-0.5 w-11 h-6 rounded-full p-0.5 transition flex items-center ${
                  isOn ? "bg-emerald-500 justify-end" : "bg-zinc-800 justify-start"
                }`}
              >
                <span className="w-5 h-5 rounded-full bg-white shadow-sm flex items-center justify-center text-[9px] font-bold text-zinc-900">
                  {isOn ? "ON" : ""}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {statusMsg && (
        <div
          className={`p-3 rounded-xl border text-xs flex items-center gap-2 ${
            statusMsg.ok
              ? "bg-emerald-950/40 border-emerald-500/40 text-emerald-200"
              : "bg-red-950/40 border-red-500/40 text-red-200"
          }`}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{statusMsg.text}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-zinc-800/80">
        <label className="inline-flex items-center gap-2 text-xs text-zinc-400 cursor-pointer">
          <input
            type="checkbox"
            checked={syncWidgetsOnSave}
            onChange={(e) => setSyncWidgetsOnSave(e.target.checked)}
            className="rounded border-zinc-700 bg-zinc-950 text-indigo-500"
          />
          <span>Also match Overview dashboard cards to enabled modules</span>
        </label>

        <button
          type="button"
          disabled={saving}
          onClick={() => void persistModules(enabledModules)}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-xs font-semibold text-white transition"
        >
          {saving ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <CheckCircle2 className="w-3.5 h-3.5" />
          )}
          <span>{saving ? "Saving Modules..." : "Save Enabled Modules"}</span>
        </button>
      </div>
    </section>
  );
}
