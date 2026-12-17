import { MODULE_REGISTRY, type ModuleSnapshotKey, type ModuleSourceField } from "@/lib/modules/registry";
import { STACK_PRESETS, type StackPresetId } from "./presets";

export interface EcosystemWidgetSpec {
  field: Exclude<ModuleSourceField, "gitRepo" | "stripeApiKey" | "dodoPaymentsApiKey">;
  widgetId: string;
  title: string;
  snapshotKey: ModuleSnapshotKey;
}

/**
 * Derived directly from MODULE_REGISTRY so ecosystem widget specs never drift from modules.
 */
export const ECOSYSTEM_WIDGET_DEFS: readonly EcosystemWidgetSpec[] = MODULE_REGISTRY.flatMap(
  (mod) =>
    mod.widgets
      .filter(
        (w): w is typeof w & {
          sourceField: EcosystemWidgetSpec["field"];
          snapshotKey: ModuleSnapshotKey;
        } => Boolean(w.sourceField && w.snapshotKey)
      )
      .map((w) => ({
        field: w.sourceField,
        widgetId: w.id,
        title: w.title,
        snapshotKey: w.snapshotKey,
      }))
);

export type EcosystemFieldsInput = Partial<
  Record<EcosystemWidgetSpec["field"], string | null | undefined>
>;

/**
 * Builds deduplicated default widgets for standalone (no-Git) or repo-backed workspaces,
 * omitting ecosystem-specific preset cards whose backing identifier was not configured.
 */
export function buildEcosystemWidgets(
  fields: EcosystemFieldsInput,
  stackPreset: StackPresetId
): Array<{ id: string; title: string; defaultW: number; defaultH: number }> {
  const widgetMap = new Map<
    string,
    { id: string; title: string; defaultW: number; defaultH: number }
  >();

  for (const spec of ECOSYSTEM_WIDGET_DEFS) {
    const val = fields[spec.field];
    if (typeof val === "string" && val.trim().length > 0) {
      widgetMap.set(spec.widgetId, {
        id: spec.widgetId,
        title: spec.title,
        defaultW: 4,
        defaultH: 1,
      });
    }
  }

  const presetDefs = STACK_PRESETS[stackPreset].recommendedWidgets;
  for (const def of presetDefs) {
    const matchingSpec = ECOSYSTEM_WIDGET_DEFS.find((s) => s.widgetId === def.id);
    if (matchingSpec) {
      const val = fields[matchingSpec.field];
      if (!(typeof val === "string" && val.trim().length > 0)) continue;
    }
    if (!widgetMap.has(def.id)) {
      widgetMap.set(def.id, def);
    }
  }

  if (!widgetMap.has("telemetry_setup")) {
    widgetMap.set("telemetry_setup", {
      id: "telemetry_setup",
      title: "SDK Integration",
      defaultW: 4,
      defaultH: 1,
    });
  }
  if (!widgetMap.has("bug_report_badge")) {
    widgetMap.set("bug_report_badge", {
      id: "bug_report_badge",
      title: "Public Bug Portal",
      defaultW: 4,
      defaultH: 1,
    });
  }

  return Array.from(widgetMap.values());
}
