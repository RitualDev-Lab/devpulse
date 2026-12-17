import {
  MODULE_REGISTRY,
  getModuleDefinition,
  isValidModuleId,
  type ModuleId,
} from "@/lib/modules/registry";
import { getPresetModuleSet, type StackPresetId } from "@/lib/dashboard/presets";
import { getProjectStorageKey } from "@/lib/storage-keys";

export const DEVPULSE_JSON_SCHEMA_URI =
  "https://devpulse.ritualdev.in/schemas/devpulse.v1.json";

export const DEVPULSE_MANIFEST_SOURCE_KEYS = [
  "github",
  "git",
  "npm",
  "pypi",
  "crates",
  "go",
  "docker",
  "vscode",
  "mcp",
] as const;

export type DevPulseJsonSourceKey = (typeof DEVPULSE_MANIFEST_SOURCE_KEYS)[number];

export type DevPulseJsonSources = Partial<Record<DevPulseJsonSourceKey, string>>;

export interface DevPulseJsonLayoutWidget {
  id: string;
  w?: number;
  h?: number;
  visible?: boolean;
}

export interface DevPulseJsonManifest {
  $schema?: string;
  version: 1;
  name: string;
  release?: string;
  preset?: StackPresetId;
  modules: ModuleId[];
  sources: DevPulseJsonSources;
  layout?: {
    widgets?: DevPulseJsonLayoutWidget[];
  };
}

export interface DevPulseJsonDraftInput {
  name: string;
  release?: string | null;
  preset?: string | null;
  modules?: readonly string[] | null;
  sources?: Partial<Record<DevPulseJsonSourceKey, string | null | undefined>>;
  widgets?: readonly DevPulseJsonLayoutWidget[];
}

export type DevPulseJsonParseResult =
  | {
      ok: true;
      manifest: DevPulseJsonManifest;
      warnings: string[];
    }
  | {
      ok: false;
      errors: string[];
    };

const SAFE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._\s-]{0,63}$/;
const SAFE_RELEASE_RE = /^[A-Za-z0-9._+-]{1,64}$/;
const VALID_PRESETS = new Set<StackPresetId>(["saas", "package", "desktop", "mcp"]);

/**
 * JSON Schema (Draft 2020-12) for `devpulse.json`.
 */
export const DEVPULSE_JSON_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: DEVPULSE_JSON_SCHEMA_URI,
  title: "DevPulse Workspace Manifest",
  description:
    "Declarative workspace configuration for DevPulse project identity, release, modules, and sources.",
  type: "object",
  additionalProperties: false,
  required: ["version", "name", "modules"],
  properties: {
    $schema: { type: "string", format: "uri" },
    version: { type: "integer", const: 1 },
    name: { type: "string", minLength: 1, maxLength: 64 },
    release: { type: "string", minLength: 1, maxLength: 64 },
    preset: { type: "string", enum: ["saas", "package", "desktop", "mcp"] },
    modules: {
      type: "array",
      uniqueItems: true,
      items: {
        type: "string",
        enum: MODULE_REGISTRY.map((m) => m.id),
      },
    },
    sources: {
      type: "object",
      additionalProperties: false,
      properties: Object.fromEntries(
        DEVPULSE_MANIFEST_SOURCE_KEYS.map((key) => [key, { type: "string", minLength: 1 }])
      ),
    },
    layout: {
      type: "object",
      additionalProperties: false,
      properties: {
        widgets: {
          type: "array",
          items: {
            type: "object",
            required: ["id"],
            additionalProperties: false,
            properties: {
              id: { type: "string", minLength: 1 },
              w: { type: "integer", minimum: 3, maximum: 12 },
              h: { type: "integer", minimum: 1, maximum: 4 },
              visible: { type: "boolean" },
            },
          },
        },
      },
    },
  },
} as const;

export function parseDevPulseJsonManifest(raw: string | unknown): DevPulseJsonParseResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  let parsed: unknown = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      return {
        ok: false,
        errors: [
          `Invalid JSON syntax: ${err instanceof Error ? err.message : "Unable to parse JSON"}`,
        ],
      };
    }
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, errors: ["devpulse.json must be a JSON object at top level."] };
  }

  const obj = parsed as Record<string, unknown>;

  if (obj.version !== 1) {
    errors.push('Manifest "version" must be integer 1.');
  }

  const name = typeof obj.name === "string" ? obj.name.trim() : "";
  if (!name || !SAFE_NAME_RE.test(name)) {
    errors.push('Manifest "name" must be 1-64 alphanumeric, space, dot, underscore, or dash characters.');
  }

  let release: string | undefined;
  if (obj.release !== undefined && obj.release !== null) {
    if (typeof obj.release !== "string" || !SAFE_RELEASE_RE.test(obj.release.trim())) {
      errors.push('Manifest "release" must be 1-64 tag characters (e.g. v1.0.2).');
    } else {
      release = obj.release.trim();
    }
  }

  let preset: StackPresetId | undefined;
  if (obj.preset !== undefined && obj.preset !== null) {
    if (typeof obj.preset !== "string" || !VALID_PRESETS.has(obj.preset as StackPresetId)) {
      errors.push('Manifest "preset" must be one of: saas, package, desktop, mcp.');
    } else {
      preset = obj.preset as StackPresetId;
    }
  }

  const modules: ModuleId[] = [];
  if (!Array.isArray(obj.modules)) {
    errors.push('Manifest "modules" must be an array of module IDs.');
  } else {
    for (const entry of obj.modules) {
      if (typeof entry !== "string" || !isValidModuleId(entry)) {
        errors.push(`Unknown module id in "modules": ${String(entry)}`);
      } else if (!modules.includes(entry)) {
        modules.push(entry);
      }
    }
  }

  const sources: DevPulseJsonSources = {};
  if (obj.sources !== undefined) {
    if (!obj.sources || typeof obj.sources !== "object" || Array.isArray(obj.sources)) {
      errors.push('Manifest "sources" must be an object mapping source types to identifiers.');
    } else {
      const sourceObj = obj.sources as Record<string, unknown>;
      for (const [k, v] of Object.entries(sourceObj)) {
        if (!(DEVPULSE_MANIFEST_SOURCE_KEYS as readonly string[]).includes(k)) {
          warnings.push(`Ignored unrecognized source key "${k}".`);
          continue;
        }
        if (v === undefined || v === null || v === "") continue;
        if (typeof v !== "string") {
          errors.push(`Source "${k}" must be a string identifier.`);
          continue;
        }
        sources[k as DevPulseJsonSourceKey] = v.trim();
      }
    }
  }

  let layout: DevPulseJsonManifest["layout"];
  if (obj.layout !== undefined) {
    if (!obj.layout || typeof obj.layout !== "object" || Array.isArray(obj.layout)) {
      errors.push('Manifest "layout" must be an object.');
    } else {
      const rawLayout = obj.layout as Record<string, unknown>;
      if (rawLayout.widgets !== undefined) {
        if (!Array.isArray(rawLayout.widgets)) {
          errors.push('Manifest "layout.widgets" must be an array.');
        } else {
          const widgets: DevPulseJsonLayoutWidget[] = [];
          for (const item of rawLayout.widgets) {
            if (!item || typeof item !== "object" || Array.isArray(item)) {
              errors.push("Each entry in layout.widgets must be an object.");
              continue;
            }
            const wObj = item as Record<string, unknown>;
            if (typeof wObj.id !== "string" || !wObj.id.trim()) {
              errors.push("Each entry in layout.widgets requires a non-empty string id.");
              continue;
            }
            widgets.push({
              id: wObj.id.trim(),
              ...(typeof wObj.w === "number" ? { w: Math.min(12, Math.max(3, Math.round(wObj.w))) } : {}),
              ...(typeof wObj.h === "number" ? { h: Math.min(4, Math.max(1, Math.round(wObj.h))) } : {}),
              ...(typeof wObj.visible === "boolean" ? { visible: wObj.visible } : {}),
            });
          }
          layout = { widgets };
        }
      }
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const normalizedModules: ModuleId[] =
    modules.length > 0 ? modules : [...getPresetModuleSet(preset ?? "saas")];

  if (modules.length === 0) {
    warnings.push("Empty modules list defaulted to preset module set.");
  }

  return {
    ok: true,
    manifest: {
      $schema:
        typeof obj.$schema === "string" && obj.$schema.trim()
          ? obj.$schema.trim()
          : DEVPULSE_JSON_SCHEMA_URI,
      version: 1,
      name,
      ...(release ? { release } : {}),
      ...(preset ? { preset } : {}),
      modules: normalizedModules,
      sources,
      ...(layout ? { layout } : {}),
    },
    warnings,
  };
}

export function serializeDevPulseJsonManifest(manifest: DevPulseJsonManifest): string {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

export function buildDevPulseJsonManifest(input: DevPulseJsonDraftInput): {
  json: string | null;
  manifest: DevPulseJsonManifest | null;
  errors: string[];
} {
  const cleanSources: DevPulseJsonSources = {};
  if (input.sources) {
    for (const key of DEVPULSE_MANIFEST_SOURCE_KEYS) {
      const val = input.sources[key];
      if (typeof val === "string" && val.trim().length > 0) {
        cleanSources[key] = val.trim();
      }
    }
  }

  const preset =
    input.preset && VALID_PRESETS.has(input.preset as StackPresetId)
      ? (input.preset as StackPresetId)
      : "saas";

  const candidateModules =
    input.modules && input.modules.length > 0
      ? input.modules
      : getPresetModuleSet(preset);

  const rawManifest: Record<string, unknown> = {
    $schema: DEVPULSE_JSON_SCHEMA_URI,
    version: 1,
    name: input.name,
    ...(input.release && input.release.trim() ? { release: input.release.trim() } : {}),
    preset,
    modules: Array.from(new Set(candidateModules)),
    sources: cleanSources,
    ...(input.widgets && input.widgets.length > 0 ? { layout: { widgets: input.widgets } } : {}),
  };

  const result = parseDevPulseJsonManifest(rawManifest);
  if (!result.ok) {
    return { json: null, manifest: null, errors: result.errors };
  }

  return {
    json: serializeDevPulseJsonManifest(result.manifest),
    manifest: result.manifest,
    errors: [],
  };
}

export function buildDevPulseJsonFromProject(project: {
  name: string;
  stackPreset?: string | null;
  enabledModules?: readonly string[] | null;
  githubRepo?: string | null;
  gitRepo?: string | null;
  npmPackage?: string | null;
  pypiPackage?: string | null;
  rustCrate?: string | null;
  goModule?: string | null;
  dockerImage?: string | null;
  vscodeExtension?: string | null;
  mcpServerName?: string | null;
  release?: string | null;
  layoutWidgets?: readonly DevPulseJsonLayoutWidget[] | null;
}): DevPulseJsonManifest {
  const preset =
    project.stackPreset && VALID_PRESETS.has(project.stackPreset as StackPresetId)
      ? (project.stackPreset as StackPresetId)
      : "saas";

  const modules =
    project.enabledModules && project.enabledModules.length > 0
      ? project.enabledModules.filter((id): id is ModuleId => Boolean(getModuleDefinition(id)))
      : [...getPresetModuleSet(preset)];

  const sources: DevPulseJsonSources = {
    ...(project.githubRepo ? { github: project.githubRepo } : {}),
    ...(project.gitRepo && project.gitRepo !== project.githubRepo ? { git: project.gitRepo } : {}),
    ...(project.npmPackage ? { npm: project.npmPackage } : {}),
    ...(project.pypiPackage ? { pypi: project.pypiPackage } : {}),
    ...(project.rustCrate ? { crates: project.rustCrate } : {}),
    ...(project.goModule ? { go: project.goModule } : {}),
    ...(project.dockerImage ? { docker: project.dockerImage } : {}),
    ...(project.vscodeExtension ? { vscode: project.vscodeExtension } : {}),
    ...(project.mcpServerName ? { mcp: project.mcpServerName } : {}),
  };

  const widgets =
    project.layoutWidgets && project.layoutWidgets.length > 0
      ? project.layoutWidgets.map((w) => ({
          id: w.id,
          ...(typeof w.w === "number" ? { w: w.w } : {}),
          ...(typeof w.h === "number" ? { h: w.h } : {}),
          ...(typeof w.visible === "boolean" ? { visible: w.visible } : {}),
        }))
      : undefined;

  return {
    $schema: DEVPULSE_JSON_SCHEMA_URI,
    version: 1,
    name: project.name || "devpulse-project",
    ...(project.release ? { release: project.release } : {}),
    preset,
    modules,
    sources,
    ...(widgets && widgets.length > 0 ? { layout: { widgets } } : {}),
  };
}

export function applyDevPulseJsonToProject<
  T extends {
    name?: string;
    stackPreset?: string | null;
    enabledModules?: readonly string[] | null;
    githubRepo?: string | null;
    gitRepo?: string | null;
    npmPackage?: string | null;
    pypiPackage?: string | null;
    rustCrate?: string | null;
    goModule?: string | null;
    dockerImage?: string | null;
    vscodeExtension?: string | null;
    mcpServerName?: string | null;
    release?: string | null;
    layoutWidgets?: readonly DevPulseJsonLayoutWidget[] | null;
  },
>(
  project: T,
  manifest: DevPulseJsonManifest
): T & { enabledModules: ModuleId[]; layoutWidgets?: DevPulseJsonLayoutWidget[] } {
  return {
    ...project,
    name: manifest.name || project.name,
    ...(manifest.release ? { release: manifest.release } : {}),
    stackPreset: manifest.preset ?? project.stackPreset ?? "saas",
    enabledModules: [...manifest.modules],
    ...(manifest.layout?.widgets
      ? { layoutWidgets: manifest.layout.widgets.map((w) => ({ ...w })) }
      : {}),
    githubRepo: manifest.sources.github ?? project.githubRepo ?? null,
    gitRepo: manifest.sources.git ?? manifest.sources.github ?? project.gitRepo ?? null,
    npmPackage: manifest.sources.npm ?? project.npmPackage ?? null,
    pypiPackage: manifest.sources.pypi ?? project.pypiPackage ?? null,
    rustCrate: manifest.sources.crates ?? project.rustCrate ?? null,
    goModule: manifest.sources.go ?? project.goModule ?? null,
    dockerImage: manifest.sources.docker ?? project.dockerImage ?? null,
    vscodeExtension: manifest.sources.vscode ?? project.vscodeExtension ?? null,
    mcpServerName: manifest.sources.mcp ?? project.mcpServerName ?? null,
  };
}

export const MANIFEST_UPDATED_EVENT = "devpulse:manifest-updated";

export function readProjectManifestOverride(projectId: string): DevPulseJsonManifest | null {
  if (typeof window === "undefined" || !projectId) return null;
  try {
    const raw = window.localStorage.getItem(getProjectStorageKey("manifest_json", projectId));
    if (!raw) return null;
    const parsed = parseDevPulseJsonManifest(raw);
    return parsed.ok ? parsed.manifest : null;
  } catch {
    return null;
  }
}

export function saveProjectManifestOverride(projectId: string, manifest: DevPulseJsonManifest): void {
  if (typeof window === "undefined" || !projectId) return;
  try {
    window.localStorage.setItem(
      getProjectStorageKey("manifest_json", projectId),
      serializeDevPulseJsonManifest(manifest)
    );
    window.dispatchEvent(new CustomEvent(MANIFEST_UPDATED_EVENT, { detail: { projectId, manifest } }));
  } catch {
    // ignore storage quota errors
  }
}

export function clearProjectManifestOverride(projectId: string): void {
  if (typeof window === "undefined" || !projectId) return;
  try {
    window.localStorage.removeItem(getProjectStorageKey("manifest_json", projectId));
    window.dispatchEvent(new CustomEvent(MANIFEST_UPDATED_EVENT, { detail: { projectId, manifest: null } }));
  } catch {
    // ignore
  }
}
