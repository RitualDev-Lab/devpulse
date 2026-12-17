"use client";

import React, { useMemo } from "react";
import { ArrowDown, ArrowUp, Eye, EyeOff, LayoutGrid } from "lucide-react";
import { MODULE_REGISTRY, type ModuleId } from "@/lib/modules/registry";
import type { DevPulseJsonLayoutWidget } from "@/lib/manifest/devpulse-json";
import { listWidgetsGroupedByModule } from "@/lib/layout/manifest-layout";

interface ModuleWidgetCustomizerProps {
  selectedModules: readonly ModuleId[];
  onToggleModule?: (moduleId: ModuleId, optional: boolean) => void;
  widgets: readonly DevPulseJsonLayoutWidget[];
  onWidgetsChange: (next: DevPulseJsonLayoutWidget[]) => void;
  showModuleToggles?: boolean;
  compact?: boolean;
}

const WIDTH_OPTIONS: Array<{ w: number; label: string }> = [
  { w: 3, label: "Quarter (3/12)" },
  { w: 4, label: "Third (4/12)" },
  { w: 6, label: "Half (6/12)" },
  { w: 9, label: "Wide (9/12)" },
  { w: 12, label: "Full (12/12)" },
];

export function ModuleWidgetCustomizer({
  selectedModules,
  onToggleModule,
  widgets,
  onWidgetsChange,
  showModuleToggles = true,
  compact = false,
}: ModuleWidgetCustomizerProps) {
  const groups = useMemo(
    () => listWidgetsGroupedByModule(selectedModules),
    [selectedModules]
  );

  // Merge user-ordered widget state with defaults for any module widgets not yet tracked
  const orderedWidgets = useMemo(() => {
    const allowedIds = new Set<string>();
    const defById = new Map<
      string,
      { id: string; title: string; defaultW: number; defaultH: number; moduleId: ModuleId; moduleLabel: string }
    >();

    for (const grp of groups) {
      for (const w of grp.widgets) {
        allowedIds.add(w.id);
        if (!defById.has(w.id)) {
          defById.set(w.id, {
            id: w.id,
            title: w.title,
            defaultW: w.defaultW,
            defaultH: w.defaultH,
            moduleId: grp.moduleId,
            moduleLabel: grp.moduleLabel,
          });
        }
      }
    }

    const result: Array<{
      widget: DevPulseJsonLayoutWidget;
      title: string;
      moduleId: ModuleId;
      moduleLabel: string;
    }> = [];
    const seen = new Set<string>();

    for (const w of widgets) {
      if (!allowedIds.has(w.id) || seen.has(w.id)) continue;
      seen.add(w.id);
      const def = defById.get(w.id)!;
      result.push({
        widget: {
          id: w.id,
          w: w.w ?? def.defaultW,
          h: w.h ?? def.defaultH,
          visible: w.visible !== false,
        },
        title: def.title,
        moduleId: def.moduleId,
        moduleLabel: def.moduleLabel,
      });
    }

    for (const def of defById.values()) {
      if (seen.has(def.id)) continue;
      seen.add(def.id);
      result.push({
        widget: {
          id: def.id,
          w: def.defaultW,
          h: def.defaultH,
          visible: true,
        },
        title: def.title,
        moduleId: def.moduleId,
        moduleLabel: def.moduleLabel,
      });
    }

    return result;
  }, [groups, widgets]);

  const emitList = (next: Array<{ widget: DevPulseJsonLayoutWidget }>) => {
    onWidgetsChange(next.map((item) => ({ ...item.widget })));
  };

  const toggleVisibility = (widgetId: string) => {
    const next = orderedWidgets.map((item) =>
      item.widget.id === widgetId
        ? {
            ...item,
            widget: {
              ...item.widget,
              visible: item.widget.visible === false,
            },
          }
        : item
    );
    emitList(next);
  };

  const updateSize = (widgetId: string, patch: { w?: number; h?: number }) => {
    const next = orderedWidgets.map((item) =>
      item.widget.id === widgetId
        ? {
            ...item,
            widget: {
              ...item.widget,
              ...(patch.w !== undefined ? { w: patch.w } : {}),
              ...(patch.h !== undefined ? { h: patch.h } : {}),
            },
          }
        : item
    );
    emitList(next);
  };

  const moveWidget = (widgetId: string, delta: -1 | 1) => {
    const idx = orderedWidgets.findIndex((item) => item.widget.id === widgetId);
    const target = idx + delta;
    if (idx === -1 || target < 0 || target >= orderedWidgets.length) return;
    const copy = [...orderedWidgets];
    const [moved] = copy.splice(idx, 1);
    copy.splice(target, 0, moved);
    emitList(copy);
  };

  const visibleCount = orderedWidgets.filter((item) => item.widget.visible !== false).length;

  return (
    <div className="space-y-4">
      {showModuleToggles && onToggleModule && (
        <fieldset className="space-y-2 text-xs text-zinc-400">
          <legend className="font-semibold text-zinc-200 flex items-center justify-between w-full">
            <span>Enabled Modules ({selectedModules.length})</span>
            <span className="text-[11px] font-normal text-zinc-500">
              Toggle features included in devpulse.json
            </span>
          </legend>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {MODULE_REGISTRY.map((mod) => {
              const active = selectedModules.includes(mod.id) || !mod.optional;
              return (
                <button
                  key={mod.id}
                  type="button"
                  disabled={!mod.optional}
                  aria-pressed={active}
                  onClick={() => onToggleModule(mod.id, mod.optional)}
                  className={`p-2.5 rounded-xl border text-left transition flex items-start justify-between gap-2 ${
                    active
                      ? "bg-cyan-500/12 border-cyan-500/40 text-zinc-100"
                      : "bg-zinc-950 border-zinc-800 text-zinc-400 hover:border-zinc-700"
                  } disabled:opacity-75`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-semibold truncate">{mod.navPage.label}</span>
                      <span className="text-[10px] font-mono text-zinc-400">{mod.id}</span>
                    </div>
                    {!compact && (
                      <p className="text-[11px] text-zinc-400 line-clamp-1 mt-0.5">
                        {mod.description}
                      </p>
                    )}
                  </div>
                  <span
                    className={`shrink-0 text-[10px] font-mono px-1.5 py-0.5 rounded ${
                      !mod.optional
                        ? "bg-zinc-800 text-zinc-300"
                        : active
                          ? "bg-cyan-500/20 text-cyan-200"
                          : "bg-zinc-900 text-zinc-500"
                    }`}
                  >
                    {!mod.optional ? "Core" : active ? "ON" : "OFF"}
                  </span>
                </button>
              );
            })}
          </div>
        </fieldset>
      )}

      {/* Pick & Arrange Widgets Per Module */}
      <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
            <LayoutGrid className="w-3.5 h-3.5 text-indigo-400" />
            <span>
              Widgets by Module ({visibleCount}/{orderedWidgets.length} visible)
            </span>
          </div>
          <span className="text-[11px] text-zinc-400">
            Arrange order &amp; grid size — saved directly to{" "}
            <code className="text-cyan-300">layout.widgets</code> in devpulse.json
          </span>
        </div>

        {/* Grouped quick pickers by module */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {groups.map((grp) => (
            <div
              key={grp.moduleId}
              className="rounded-lg bg-zinc-900/70 border border-zinc-800/80 p-2.5 space-y-1.5"
            >
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-zinc-200">{grp.moduleLabel}</span>
                <span className="font-mono text-zinc-500">{grp.moduleId}</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {grp.widgets.map((def) => {
                  const current = orderedWidgets.find((w) => w.widget.id === def.id);
                  const isVis = current ? current.widget.visible !== false : true;
                  return (
                    <button
                      key={def.id}
                      type="button"
                      aria-pressed={isVis}
                      onClick={() => toggleVisibility(def.id)}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] transition ${
                        isVis
                          ? "bg-indigo-500/15 border-indigo-500/40 text-indigo-200"
                          : "bg-zinc-950 border-zinc-800 text-zinc-500 hover:text-zinc-300"
                      }`}
                    >
                      {isVis ? (
                        <Eye className="w-3 h-3 text-emerald-400" />
                      ) : (
                        <EyeOff className="w-3 h-3 text-zinc-500" />
                      )}
                      <span>{def.title}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        {/* Exact layout order & sizing controls */}
        {orderedWidgets.length > 0 && (
          <div className="space-y-1.5 pt-1">
            <div className="text-[11px] font-semibold text-zinc-400">
              Layout Order &amp; Grid Dimensions
            </div>
            <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
              {orderedWidgets.map((item, idx) => {
                const isVis = item.widget.visible !== false;
                return (
                  <div
                    key={item.widget.id}
                    className={`flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-xs ${
                      isVis
                        ? "bg-zinc-900 border-zinc-800 text-zinc-100"
                        : "bg-zinc-950/60 border-zinc-900 text-zinc-500"
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono text-[10px] text-zinc-500 w-4 text-right">
                        {idx + 1}.
                      </span>
                      <span className="font-medium truncate">{item.title}</span>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-950 border border-zinc-800 text-zinc-400">
                        {item.moduleId}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <select
                        aria-label={`Width for ${item.title}`}
                        value={item.widget.w ?? 4}
                        onChange={(e) => updateSize(item.widget.id, { w: Number(e.target.value) })}
                        className="px-1.5 py-0.5 rounded bg-zinc-950 border border-zinc-800 text-[11px] font-mono text-zinc-300"
                      >
                        {WIDTH_OPTIONS.map((opt) => (
                          <option key={opt.w} value={opt.w}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label={`Height for ${item.title}`}
                        value={item.widget.h ?? 1}
                        onChange={(e) => updateSize(item.widget.id, { h: Number(e.target.value) })}
                        className="px-1.5 py-0.5 rounded bg-zinc-950 border border-zinc-800 text-[11px] font-mono text-zinc-300"
                      >
                        <option value={1}>1 row</option>
                        <option value={2}>2 rows</option>
                      </select>
                      <button
                        type="button"
                        disabled={idx === 0}
                        aria-label={`Move ${item.title} up`}
                        onClick={() => moveWidget(item.widget.id, -1)}
                        className="p-1 rounded bg-zinc-950 border border-zinc-800 text-zinc-300 hover:bg-zinc-800 disabled:opacity-30"
                      >
                        <ArrowUp className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === orderedWidgets.length - 1}
                        aria-label={`Move ${item.title} down`}
                        onClick={() => moveWidget(item.widget.id, 1)}
                        className="p-1 rounded bg-zinc-950 border border-zinc-800 text-zinc-300 hover:bg-zinc-800 disabled:opacity-30"
                      >
                        <ArrowDown className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        aria-label={`${isVis ? "Hide" : "Show"} ${item.title}`}
                        onClick={() => toggleVisibility(item.widget.id)}
                        className="px-2 py-0.5 rounded bg-zinc-950 border border-zinc-800 text-[11px] text-zinc-300 hover:bg-zinc-800"
                      >
                        {isVis ? "Visible" : "Hidden"}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
