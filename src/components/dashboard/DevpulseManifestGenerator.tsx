"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Check, Copy, Download, FileCode2, FileJson2, RotateCcw, Upload } from "lucide-react";
import { PUBLIC_APP_URL } from "@/lib/config/app-url";
import {
  MANIFEST_ECOSYSTEMS,
  MANIFEST_TIERS,
  buildDevPulseManifestYaml,
  slugifyServiceName,
} from "@/lib/idp/manifest-template";
import { MODULE_REGISTRY, type ModuleId } from "@/lib/modules/registry";
import { STACK_PRESETS, getPresetModuleSet, type StackPresetId } from "@/lib/dashboard/presets";
import {
  buildDevPulseJsonManifest,
  clearProjectManifestOverride,
  parseDevPulseJsonManifest,
  readProjectManifestOverride,
  saveProjectManifestOverride,
  type DevPulseJsonLayoutWidget,
  type DevPulseJsonSources,
} from "@/lib/manifest/devpulse-json";
import {
  buildDefaultManifestWidgets,
  buildLayoutFromManifestWidgets,
} from "@/lib/layout/manifest-layout";
import { ModuleWidgetCustomizer } from "./ModuleWidgetCustomizer";

interface DevpulseManifestGeneratorProps {
  projectId?: string;
  defaultService?: string;
  defaultOwner?: string;
  defaultEcosystems?: string[];
  defaultPreset?: string | null;
  defaultSources?: DevPulseJsonSources;
  initialFormat?: "json" | "yaml";
}

export function DevpulseManifestGenerator({
  projectId,
  defaultService = "",
  defaultOwner = "",
  defaultEcosystems = ["npm", "github-actions"],
  defaultPreset = "saas",
  defaultSources = {},
  initialFormat = "json",
}: DevpulseManifestGeneratorProps) {
  const [format, setFormat] = useState<"json" | "yaml">(initialFormat);
  const [service, setService] = useState(slugifyServiceName(defaultService) || "my-service");
  const [owner, setOwner] = useState(defaultOwner);
  const [tier, setTier] = useState<(typeof MANIFEST_TIERS)[number]>("tier-3");
  const [ecosystems, setEcosystems] = useState<string[]>(
    defaultEcosystems.filter((eco) => (MANIFEST_ECOSYSTEMS as readonly string[]).includes(eco))
  );

  const normalizedPreset = (
    defaultPreset && defaultPreset in STACK_PRESETS ? defaultPreset : "saas"
  ) as StackPresetId;
  const [preset, setPreset] = useState<StackPresetId>(normalizedPreset);
  const [releaseTag, setReleaseTag] = useState("v1.0.2");
  const [selectedModules, setSelectedModules] = useState<ModuleId[]>(() => [
    ...getPresetModuleSet(normalizedPreset),
  ]);
  const [sources, setSources] = useState<DevPulseJsonSources>(() => ({ ...defaultSources }));
  const [layoutWidgets, setLayoutWidgets] = useState<DevPulseJsonLayoutWidget[]>(() =>
    buildDefaultManifestWidgets(getPresetModuleSet(normalizedPreset), defaultSources)
  );
  const [layoutSyncMsg, setLayoutSyncMsg] = useState<string | null>(null);

  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [appliedOverride, setAppliedOverride] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!projectId) return;
    const saved = readProjectManifestOverride(projectId);
    if (!saved) return;
    const frame = requestAnimationFrame(() => {
      setService(saved.name);
      if (saved.release) setReleaseTag(saved.release);
      if (saved.preset) setPreset(saved.preset);
      setSelectedModules(saved.modules);
      setSources(saved.sources || {});
      if (saved.layout?.widgets && saved.layout.widgets.length > 0) {
        setLayoutWidgets(saved.layout.widgets);
      } else {
        setLayoutWidgets(buildDefaultManifestWidgets(saved.modules, saved.sources));
      }
      setAppliedOverride(true);
    });
    return () => cancelAnimationFrame(frame);
  }, [projectId]);

  const yamlResult = useMemo(
    () =>
      buildDevPulseManifestYaml(
        { service, owner, tier, ecosystems },
        `${PUBLIC_APP_URL}/docs/devpulse-yaml`
      ),
    [service, owner, tier, ecosystems]
  );

  const jsonResult = useMemo(
    () =>
      buildDevPulseJsonManifest({
        name: service || defaultService || "my-project",
        release: releaseTag,
        preset,
        modules: selectedModules,
        sources,
        widgets: layoutWidgets,
      }),
    [service, defaultService, releaseTag, preset, selectedModules, sources, layoutWidgets]
  );

  const activeText = format === "json" ? jsonResult.json : yamlResult.yaml;
  const activeErrors = format === "json" ? jsonResult.errors : yamlResult.errors;

  const toggleEcosystem = (eco: string) => {
    setEcosystems((current) =>
      current.includes(eco) ? current.filter((item) => item !== eco) : [...current, eco]
    );
  };

  const toggleModule = (modId: ModuleId, optional: boolean) => {
    if (!optional) return;
    setSelectedModules((current) => {
      const next = current.includes(modId)
        ? current.filter((item) => item !== modId)
        : [...current, modId];
      const freshDefaults = buildDefaultManifestWidgets(next, sources);
      const freshById = new Map(freshDefaults.map((w) => [w.id, w]));
      setLayoutWidgets((prev) => {
        const retained = prev.filter((w) => freshById.has(w.id));
        const retainedIds = new Set(retained.map((w) => w.id));
        const added = freshDefaults.filter((w) => !retainedIds.has(w.id));
        return [...retained, ...added];
      });
      return next;
    });
  };

  const handlePresetChange = (nextPreset: StackPresetId) => {
    setPreset(nextPreset);
    const nextMods = [...getPresetModuleSet(nextPreset)];
    setSelectedModules(nextMods);
    setLayoutWidgets(buildDefaultManifestWidgets(nextMods, sources));
  };

  const copyOutput = async () => {
    if (!activeText) return;
    try {
      await navigator.clipboard.writeText(activeText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  const downloadOutput = () => {
    if (!activeText) return;
    const filename = format === "json" ? "devpulse.json" : "devpulse.yaml";
    const blob = new Blob([activeText], {
      type: format === "json" ? "application/json;charset=utf-8" : "text/yaml;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleApplyManifestToWorkspace = async () => {
    const raw = importText.trim() || jsonResult.json || "";
    const parsed = parseDevPulseJsonManifest(raw);
    if (!parsed.ok) {
      setImportErrors(parsed.errors);
      return;
    }
    setImportErrors([]);
    setService(parsed.manifest.name);
    if (parsed.manifest.release) setReleaseTag(parsed.manifest.release);
    if (parsed.manifest.preset) setPreset(parsed.manifest.preset);
    setSelectedModules(parsed.manifest.modules);
    setSources(parsed.manifest.sources || {});
    if (parsed.manifest.layout?.widgets && parsed.manifest.layout.widgets.length > 0) {
      setLayoutWidgets(parsed.manifest.layout.widgets);
    }
    if (projectId) {
      saveProjectManifestOverride(projectId, parsed.manifest);
      setAppliedOverride(true);

      if (parsed.manifest.layout?.widgets && parsed.manifest.layout.widgets.length > 0) {
        try {
          const gridItems = buildLayoutFromManifestWidgets(parsed.manifest.layout.widgets, []);
          const res = await fetch("/api/v1/projects/layout", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ projectId, widgets: gridItems }),
          });
          setLayoutSyncMsg(
            res.ok
              ? "Saved manifest modules & widget layout to workspace!"
              : "Manifest override saved locally."
          );
        } catch {
          setLayoutSyncMsg("Manifest override saved locally.");
        }
      }
    }
    setImportOpen(false);
  };

  const handleResetWorkspaceOverride = () => {
    if (projectId) {
      clearProjectManifestOverride(projectId);
      setAppliedOverride(false);
    }
  };

  const inputClass =
    "w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-zinc-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-400";

  return (
    <section
      aria-labelledby="devpulse-manifest-generator-title"
      className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-5 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h3
            id="devpulse-manifest-generator-title"
            className="flex items-center gap-2 text-sm font-semibold text-white"
          >
            {format === "json" ? (
              <FileJson2 className="w-4 h-4 text-cyan-300" aria-hidden="true" />
            ) : (
              <FileCode2 className="w-4 h-4 text-indigo-300" aria-hidden="true" />
            )}
            <span>
              {format === "json"
                ? "Workspace Manifest (devpulse.json)"
                : "IDP Scorecard Gates (devpulse.yaml)"}
            </span>
          </h3>
          <p className="text-xs text-zinc-400 leading-relaxed">
            {format === "json" ? (
              <>
                Commit <code className="text-cyan-300">devpulse.json</code> at your repo root to
                declare your project&apos;s name, release, active modules, and connected sources as
                code.
              </>
            ) : (
              <>
                Copy this file to the root of your repository as{" "}
                <code className="text-cyan-300">devpulse.yaml</code>, then commit it. DevPulse
                reads it from GitHub to grade the production-readiness scorecard.{" "}
                <Link href="/docs/devpulse-yaml" className="text-indigo-300 hover:underline">
                  Read the guide
                </Link>
              </>
            )}
          </p>
        </div>

        <div className="inline-flex rounded-xl bg-zinc-950 border border-zinc-800 p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setFormat("json")}
            className={`px-2.5 py-1 rounded-lg font-mono transition ${
              format === "json"
                ? "bg-cyan-500/20 text-cyan-200 border border-cyan-500/40"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            devpulse.json
          </button>
          <button
            type="button"
            onClick={() => setFormat("yaml")}
            className={`px-2.5 py-1 rounded-lg font-mono transition ${
              format === "yaml"
                ? "bg-indigo-500/20 text-indigo-200 border border-indigo-500/40"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            devpulse.yaml
          </button>
        </div>
      </div>

      {format === "json" ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1 text-xs text-zinc-400">
              <span className="font-semibold text-zinc-300">Project name</span>
              <input
                value={service}
                onChange={(e) => setService(e.target.value)}
                className={inputClass}
                spellCheck={false}
                autoComplete="off"
              />
            </label>
            <label className="space-y-1 text-xs text-zinc-400">
              <span className="font-semibold text-zinc-300">Release tag</span>
              <input
                value={releaseTag}
                onChange={(e) => setReleaseTag(e.target.value)}
                placeholder="v1.0.2"
                className={inputClass}
                spellCheck={false}
                autoComplete="off"
              />
            </label>
            <label className="space-y-1 text-xs text-zinc-400">
              <span className="font-semibold text-zinc-300">Preset (module set)</span>
              <select
                value={preset}
                onChange={(e) => handlePresetChange(e.target.value as StackPresetId)}
                className={inputClass}
              >
                {Object.values(STACK_PRESETS).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <ModuleWidgetCustomizer
            selectedModules={selectedModules}
            onToggleModule={toggleModule}
            widgets={layoutWidgets}
            onWidgetsChange={setLayoutWidgets}
            showModuleToggles
            compact
          />

          {layoutSyncMsg && (
            <div className="px-3 py-2 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300">
              {layoutSyncMsg}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {(["github", "npm", "pypi", "crates", "go", "docker", "mcp"] as const).map((key) => (
              <label key={key} className="space-y-1 text-[11px] text-zinc-400">
                <span className="font-mono font-semibold text-zinc-300">sources.{key}</span>
                <input
                  value={sources[key] || ""}
                  onChange={(e) =>
                    setSources((prev) => ({
                      ...prev,
                      [key]: e.target.value,
                    }))
                  }
                  placeholder={`Optional ${key} identifier`}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs font-mono text-zinc-200"
                  spellCheck={false}
                />
              </label>
            ))}
          </div>
        </>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="space-y-1 text-xs text-zinc-400">
            <span className="font-semibold text-zinc-300">Service name</span>
            <input
              value={service}
              onChange={(e) => setService(e.target.value)}
              className={inputClass}
              spellCheck={false}
              autoComplete="off"
            />
          </label>
          <label className="space-y-1 text-xs text-zinc-400">
            <span className="font-semibold text-zinc-300">Owner (email or team)</span>
            <input
              value={owner}
              onChange={(e) => setOwner(e.target.value)}
              placeholder="security@yourcompany.com"
              className={inputClass}
              spellCheck={false}
              autoComplete="off"
            />
          </label>
          <label className="space-y-1 text-xs text-zinc-400">
            <span className="font-semibold text-zinc-300">Tier</span>
            <select
              value={tier}
              onChange={(e) => setTier(e.target.value as (typeof MANIFEST_TIERS)[number])}
              className={inputClass}
            >
              {MANIFEST_TIERS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          <fieldset className="space-y-1 text-xs text-zinc-400">
            <legend className="font-semibold text-zinc-300 mb-1">Ecosystems</legend>
            <div className="flex flex-wrap gap-2">
              {MANIFEST_ECOSYSTEMS.map((eco) => {
                const active = ecosystems.includes(eco);
                return (
                  <button
                    key={eco}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleEcosystem(eco)}
                    className={`px-2.5 py-1 rounded-lg border text-xs font-mono transition ${
                      active
                        ? "bg-indigo-500/15 border-indigo-400/50 text-indigo-200"
                        : "bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {eco}
                  </button>
                );
              })}
            </div>
          </fieldset>
        </div>
      )}

      {activeErrors.length > 0 && (
        <ul role="alert" className="space-y-1 text-xs text-amber-300">
          {activeErrors.map((err) => (
            <li key={err}>{err}</li>
          ))}
        </ul>
      )}

      <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-emerald-300">
              {format === "json" ? "devpulse.json" : "devpulse.yaml"}
            </span>
            {appliedOverride && format === "json" && (
              <span className="px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 font-mono text-[10px]">
                Active in Workspace UI
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {format === "json" && projectId && (
              <>
                <button
                  type="button"
                  onClick={handleApplyManifestToWorkspace}
                  disabled={!jsonResult.json}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-cyan-600/20 hover:bg-cyan-600/30 text-cyan-200 border border-cyan-500/40 disabled:opacity-40"
                >
                  <Check className="w-3 h-3" />
                  <span>Apply to Workspace</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setImportOpen((v) => !v);
                    setImportErrors([]);
                    if (!importText && jsonResult.json) setImportText(jsonResult.json);
                  }}
                  className="flex items-center gap-1 px-2 py-1 rounded-md bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-800"
                >
                  <Upload className="w-3 h-3" />
                  <span>Import JSON</span>
                </button>
                {appliedOverride && (
                  <button
                    type="button"
                    onClick={handleResetWorkspaceOverride}
                    className="flex items-center gap-1 px-2 py-1 rounded-md bg-zinc-900 hover:bg-zinc-800 text-zinc-400 border border-zinc-800"
                    title="Clear manifest override"
                  >
                    <RotateCcw className="w-3 h-3" />
                  </button>
                )}
              </>
            )}
            <button
              type="button"
              onClick={downloadOutput}
              disabled={!activeText}
              className="flex items-center gap-1 px-2 py-1 rounded-md bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-800 disabled:opacity-40"
            >
              <Download className="w-3 h-3" />
              <span>Download</span>
            </button>
            <button
              type="button"
              onClick={copyOutput}
              disabled={!activeText}
              className="flex items-center gap-1 px-2 py-1 rounded-md bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-800 disabled:opacity-40"
            >
              {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
              <span>{copied ? "Copied" : "Copy"}</span>
            </button>
          </div>
        </div>

        {importOpen && format === "json" && (
          <div className="p-2.5 rounded-lg bg-zinc-900/90 border border-zinc-800 space-y-2">
            <label className="block text-[11px] text-zinc-300 font-semibold">
              Paste existing devpulse.json to validate and apply to this UI
            </label>
            <textarea
              rows={6}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              className="w-full p-2 rounded-lg bg-zinc-950 border border-zinc-800 text-[11px] font-mono text-zinc-200"
            />
            {importErrors.length > 0 && (
              <ul className="text-[11px] text-amber-300 space-y-0.5">
                {importErrors.map((err) => (
                  <li key={err}>{err}</li>
                ))}
              </ul>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="px-2.5 py-1 rounded-md text-[11px] text-zinc-400 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleApplyManifestToWorkspace}
                className="px-3 py-1 rounded-md bg-indigo-600 hover:bg-indigo-500 text-[11px] font-semibold text-white"
              >
                Validate &amp; Apply
              </button>
            </div>
          </div>
        )}

        <pre
          tabIndex={0}
          aria-label={`Generated ${format === "json" ? "devpulse.json" : "devpulse.yaml"}`}
          className="text-[11px] font-mono text-zinc-300 overflow-x-auto whitespace-pre leading-relaxed"
        >
          {activeText ?? "Fix the highlighted fields to generate the manifest."}
        </pre>
      </div>
    </section>
  );
}
