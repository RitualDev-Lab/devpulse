import {
  packDenseLayout,
  type GridWidgetItem,
} from "@/lib/layout/grid-engine";
import {
  MODULE_REGISTRY,
  type DevPulseModuleDefinition,
  type ModuleId,
  type ModuleNavGroup,
  type ModuleWidgetDef,
} from "@/lib/modules/registry";
import type { DevPulseJsonLayoutWidget } from "@/lib/manifest/devpulse-json";

export interface ModuleWidgetGroup {
  moduleId: ModuleId;
  moduleLabel: string;
  navGroup: ModuleNavGroup;
  description: string;
  widgets: ModuleWidgetDef[];
}

export interface WidgetMetaDef {
  id: string;
  title: string;
  defaultW?: number;
  defaultH?: number;
}

/**
 * Lists all registered widgets grouped by their owning module.
 * Modules with zero dashboard widgets are excluded.
 */
export function listWidgetsGroupedByModule(
  activeModules?: readonly string[] | null,
  registry: readonly DevPulseModuleDefinition[] = MODULE_REGISTRY
): ModuleWidgetGroup[] {
  const activeSet =
    activeModules && activeModules.length > 0 ? new Set(activeModules) : null;

  const groups: ModuleWidgetGroup[] = [];
  for (const mod of registry) {
    if (mod.widgets.length === 0) continue;
    if (activeSet && mod.optional && !activeSet.has(mod.id)) continue;
    groups.push({
      moduleId: mod.id,
      moduleLabel: mod.navPage.label,
      navGroup: mod.navGroup,
      description: mod.description,
      widgets: [...mod.widgets],
    });
  }
  return groups;
}

/**
 * Builds the default manifest `layout.widgets` list for a set of enabled modules
 * and connected sources, deduplicating shared widget IDs while preserving module order.
 */
export function buildDefaultManifestWidgets(
  activeModules?: readonly string[] | null,
  sources?: Record<string, string | null | undefined>,
  registry: readonly DevPulseModuleDefinition[] = MODULE_REGISTRY
): DevPulseJsonLayoutWidget[] {
  const groups = listWidgetsGroupedByModule(activeModules, registry);
  const seen = new Set<string>();
  const result: DevPulseJsonLayoutWidget[] = [];

  for (const group of groups) {
    for (const widget of group.widgets) {
      if (seen.has(widget.id)) continue;
      seen.add(widget.id);

      const hasSource = widget.sourceField
        ? Boolean(sources?.[widget.sourceField]?.trim())
        : true;
      const visible =
        widget.conditionKey === "has_source_field" ? hasSource : true;

      result.push({
        id: widget.id,
        w: Math.min(12, Math.max(3, widget.defaultW)),
        h: Math.min(4, Math.max(1, widget.defaultH)),
        visible,
      });
    }
  }

  return result;
}

/**
 * Serializes live 2D GridWidgetItems into manifest `layout.widgets` order:
 * visible cards sorted top-to-bottom / left-to-right, followed by hidden cards.
 */
export function gridItemsToManifestWidgets(
  items: readonly GridWidgetItem[]
): DevPulseJsonLayoutWidget[] {
  const sorted = [...items].sort((a, b) => {
    if (a.isVisible !== b.isVisible) return a.isVisible ? -1 : 1;
    if (a.y !== b.y) return a.y - b.y;
    return a.x - b.x;
  });

  const seen = new Set<string>();
  const widgets: DevPulseJsonLayoutWidget[] = [];
  for (const item of sorted) {
    if (!item.id || seen.has(item.id)) continue;
    seen.add(item.id);
    widgets.push({
      id: item.id,
      w: Math.min(12, Math.max(3, Math.round(item.w || 4))),
      h: Math.min(4, Math.max(1, Math.round(item.h || 1))),
      visible: item.isVisible !== false,
    });
  }
  return widgets;
}

/**
 * Turns an ordered list of manifest `layout.widgets` into packed, non-overlapping 12-col
 * GridWidgetItem coordinates, appending any active `availableDefs` not yet listed.
 */
export function buildLayoutFromManifestWidgets(
  manifestWidgets: readonly DevPulseJsonLayoutWidget[],
  availableDefs: ReadonlyArray<WidgetMetaDef>
): GridWidgetItem[] {
  const defMap = new Map<string, WidgetMetaDef>();
  for (const def of availableDefs) {
    defMap.set(def.id, def);
  }
  // Include registry titles as fallback if a manifest widget references a known module widget
  for (const mod of MODULE_REGISTRY) {
    for (const w of mod.widgets) {
      if (!defMap.has(w.id)) {
        defMap.set(w.id, {
          id: w.id,
          title: w.title,
          defaultW: w.defaultW,
          defaultH: w.defaultH,
        });
      }
    }
  }

  const ordered: GridWidgetItem[] = [];
  const seen = new Set<string>();
  let seqY = 0;

  for (const mw of manifestWidgets) {
    if (!mw.id || seen.has(mw.id)) continue;
    const def = defMap.get(mw.id);
    if (!def && availableDefs.length > 0) continue;

    seen.add(mw.id);
    ordered.push({
      id: mw.id,
      title: def?.title ?? mw.id,
      x: 0,
      y: seqY++,
      w: Math.min(12, Math.max(3, mw.w ?? def?.defaultW ?? 4)),
      h: Math.min(4, Math.max(1, mw.h ?? def?.defaultH ?? 1)),
      isVisible: mw.visible !== false,
    });
  }

  for (const def of availableDefs) {
    if (seen.has(def.id)) continue;
    seen.add(def.id);
    ordered.push({
      id: def.id,
      title: def.title,
      x: 0,
      y: seqY++,
      w: Math.min(12, Math.max(3, def.defaultW ?? 4)),
      h: Math.min(4, Math.max(1, def.defaultH ?? 1)),
      isVisible: true,
    });
  }

  return packDenseLayout(ordered, 12);
}

/**
 * Sanitizes incoming `layout.widgets` arrays from API requests.
 */
export function sanitizeManifestWidgetsInput(
  raw: unknown
): DevPulseJsonLayoutWidget[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const clean: DevPulseJsonLayoutWidget[] = [];

  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === "string" ? obj.id.trim().slice(0, 64) : "";
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const wNum = typeof obj.w === "number" ? obj.w : Number(obj.w);
    const hNum = typeof obj.h === "number" ? obj.h : Number(obj.h);

    clean.push({
      id,
      ...(Number.isFinite(wNum) ? { w: Math.min(12, Math.max(3, Math.round(wNum))) } : {}),
      ...(Number.isFinite(hNum) ? { h: Math.min(4, Math.max(1, Math.round(hNum))) } : {}),
      visible: obj.visible !== false,
    });
  }

  return clean;
}
