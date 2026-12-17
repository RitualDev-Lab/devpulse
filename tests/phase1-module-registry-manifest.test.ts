import test from "node:test";
import assert from "node:assert/strict";

import {
  MODULE_BY_ID,
  MODULE_REGISTRY,
  getNavGroupsFromRegistry,
  isModuleEnabledForCapabilities,
  resolveAvailableWidgetsFromRegistry,
  type DevPulseModuleDefinition,
} from "../src/lib/modules/registry";
import {
  getFocusedNavGroupsForWorkspace,
  getProjectIngestEndpoints,
  getRecommendedModulesForPreset,
  resolveProjectModuleIds,
} from "../src/lib/dashboard/project-modules";
import { STACK_PRESETS, getPresetModuleSet } from "../src/lib/dashboard/presets";
import { getWorkspaceCapabilities } from "../src/lib/dashboard/workspace-nav";
import {
  DEVPULSE_JSON_SCHEMA,
  applyDevPulseJsonToProject,
  buildDevPulseJsonFromProject,
  buildDevPulseJsonManifest,
  parseDevPulseJsonManifest,
  serializeDevPulseJsonManifest,
} from "../src/lib/manifest/devpulse-json";

test("central module registry declares id, sources, endpoints, navPage, and widgets cleanly", () => {
  assert.ok(MODULE_REGISTRY.length >= 16);
  const navGroups = getNavGroupsFromRegistry();
  assert.deepEqual(
    navGroups.map((g) => g.title),
    ["Core", "Observability", "Security & AI", "Platform"]
  );
  const totalItems = navGroups.reduce((sum, group) => sum + group.items.length, 0);
  assert.equal(totalItems, MODULE_REGISTRY.length);

  for (const mod of MODULE_REGISTRY) {
    assert.equal(MODULE_BY_ID[mod.id], mod);
    assert.ok(mod.navPage.href.startsWith("/dashboard"));
    assert.ok(Array.isArray(mod.requiredSources));
    assert.ok(Array.isArray(mod.ingestEndpoints));
    assert.ok(Array.isArray(mod.widgets));
  }
});

test("adding one custom module definition + registry entry wires nav and widgets automatically", () => {
  const customAuditModule: DevPulseModuleDefinition = {
    id: "defense",
    label: "Edge Audit",
    description: "Custom module entry test",
    navGroup: "Security & AI",
    optional: true,
    requiredSources: ["githubRepo"],
    ingestEndpoints: [
      {
        method: "POST",
        path: "/api/v1/custom-audit",
        protocol: "Custom JSON",
        description: "Test ingest endpoint",
      },
    ],
    navPage: {
      href: "/dashboard/custom-audit",
      label: "Custom Audit",
      iconKey: "sparkles",
      order: 99,
    },
    activation: { anyOf: ["hasGit"] },
    widgets: [
      {
        id: "custom_audit_card",
        title: "Custom Audit Status",
        defaultW: 4,
        defaultH: 1,
        conditionKey: "has_git_or_stats",
      },
    ],
  };

  const extendedRegistry = [
    ...MODULE_REGISTRY.filter((m) => m.id !== "defense"),
    customAuditModule,
  ];
  const groups = getNavGroupsFromRegistry(extendedRegistry);
  const secGroup = groups.find((g) => g.title === "Security & AI");
  assert.ok(secGroup?.items.some((item) => item.href === "/dashboard/custom-audit"));

  const widgets = resolveAvailableWidgetsFromRegistry(
    {
      project: { githubRepo: "RitualDev-Lab/devpulse" },
      hasGithubStats: false,
      hasRevenueStats: false,
      showWebAnalytics: false,
      showUptimeMonitors: false,
      showReleaseHealth: true,
    },
    extendedRegistry
  );
  assert.ok(widgets.some((w) => w.id === "custom_audit_card"));
});

test("stack presets are named module sets whose widgets come from the registry", () => {
  for (const preset of Object.values(STACK_PRESETS)) {
    assert.ok(preset.modules.length > 0);
    const allWidgetIdsInPresetModules = new Set(
      preset.modules.flatMap((modId) => MODULE_BY_ID[modId].widgets.map((w) => w.id))
    );
    for (const widget of preset.recommendedWidgets) {
      assert.ok(
        allWidgetIdsInPresetModules.has(widget.id),
        `Widget ${widget.id} must belong to a module in preset ${preset.id}`
      );
    }
  }
  assert.deepEqual(getPresetModuleSet("mcp"), STACK_PRESETS.mcp.modules);
  assert.ok(getRecommendedModulesForPreset("package").includes("packages"));
});

test("project-modules respects explicit enabledModules override from devpulse.json", () => {
  const project = {
    id: "prj_override",
    name: "Custom App",
    slug: "custom-app",
    githubRepo: "RitualDev-Lab/devpulse",
    npmPackage: "@ritualdev-lab/devpulse-js",
    enabledModules: ["overview", "crashes", "traces", "settings"] as const,
  };

  const resolved = resolveProjectModuleIds(project);
  assert.ok(resolved.includes("overview"));
  assert.ok(resolved.includes("crashes"));
  assert.ok(resolved.includes("traces"));
  assert.ok(resolved.includes("settings"));
  assert.equal(resolved.includes("packages"), false);
  assert.equal(resolved.includes("git"), false);

  const caps = getWorkspaceCapabilities(project);
  const focused = getFocusedNavGroupsForWorkspace(caps, "/dashboard", false);
  const hrefs = focused.flatMap((g) => g.items.map((i) => i.href));
  assert.ok(hrefs.includes("/dashboard/traces"));
  assert.equal(hrefs.includes("/dashboard/packages"), false);

  const endpoints = getProjectIngestEndpoints(project);
  assert.ok(endpoints.some((e) => e.endpoint.path === "/api/v1/sentry/[projectId]/envelope"));
  assert.ok(endpoints.some((e) => e.endpoint.path === "/api/v1/ingest/otlp/traces"));

  assert.equal(isModuleEnabledForCapabilities(MODULE_BY_ID.packages, caps, project.enabledModules), false);
});

test("devpulse.json schema, parser, serializer, and project applier pass full round-trip", () => {
  assert.equal(DEVPULSE_JSON_SCHEMA.properties.version.const, 1);
  assert.ok(DEVPULSE_JSON_SCHEMA.properties.modules.items.enum.includes("traces"));

  const built = buildDevPulseJsonManifest({
    name: "DevPulse HQ",
    release: "v1.0.2",
    preset: "package",
    modules: ["overview", "git", "packages", "packages", "crashes", "security", "settings"],
    sources: {
      github: "RitualDev-Lab/devpulse",
      npm: "@ritualdev-lab/devpulse-js",
      pypi: "devpulse-sdk",
    },
    widgets: [
      { id: "github_stats", w: 4, h: 1, visible: true },
      { id: "npm_downloads", w: 4, h: 1, visible: true },
    ],
  });

  assert.deepEqual(built.errors, []);
  assert.ok(built.json);
  assert.ok(built.manifest);

  const parsed = parseDevPulseJsonManifest(built.json!);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  assert.equal(parsed.manifest.name, "DevPulse HQ");
  assert.equal(parsed.manifest.release, "v1.0.2");
  assert.equal(parsed.manifest.preset, "package");
  // Deduplicated modules preserved in order
  assert.deepEqual(parsed.manifest.modules, [
    "overview",
    "git",
    "packages",
    "crashes",
    "security",
    "settings",
  ]);
  assert.equal(parsed.manifest.sources.github, "RitualDev-Lab/devpulse");
  assert.equal(parsed.manifest.sources.npm, "@ritualdev-lab/devpulse-js");
  assert.equal(parsed.manifest.sources.pypi, "devpulse-sdk");
  assert.equal(parsed.manifest.layout?.widgets?.length, 2);

  // Re-serialize produces identical JSON
  assert.equal(serializeDevPulseJsonManifest(parsed.manifest), built.json);

  // Apply to project object -> round-trip back via buildDevPulseJsonFromProject
  const applied = applyDevPulseJsonToProject(
    {
      id: "prj_test",
      name: "Old Name",
      slug: "devpulse",
      githubRepo: null,
      npmPackage: null,
      pypiPackage: null,
      stackPreset: "saas",
    },
    parsed.manifest
  );
  assert.equal(applied.name, "DevPulse HQ");
  assert.equal(applied.githubRepo, "RitualDev-Lab/devpulse");
  assert.equal(applied.npmPackage, "@ritualdev-lab/devpulse-js");
  assert.equal(applied.pypiPackage, "devpulse-sdk");
  assert.equal(applied.stackPreset, "package");

  const rebuiltFromProject = buildDevPulseJsonFromProject(applied);
  const reParsed = parseDevPulseJsonManifest(serializeDevPulseJsonManifest(rebuiltFromProject));
  assert.equal(reParsed.ok, true);
  if (reParsed.ok) {
    assert.deepEqual(reParsed.manifest.modules, parsed.manifest.modules);
    assert.deepEqual(reParsed.manifest.sources, parsed.manifest.sources);
    assert.equal(reParsed.manifest.release, "v1.0.2");
  }
});

test("devpulse.json parser rejects malformed JSON, invalid version, unknown module, and invalid preset", () => {
  const badSyntax = parseDevPulseJsonManifest("{ not valid json");
  assert.equal(badSyntax.ok, false);

  const badFields = parseDevPulseJsonManifest(
    JSON.stringify({
      version: 2,
      name: "   ",
      release: "bad release with spaces",
      preset: "mobile_magic",
      modules: ["overview", "nonexistent_mod"],
      sources: { npm: 123 },
    })
  );
  assert.equal(badFields.ok, false);
  if (!badFields.ok) {
    const joined = badFields.errors.join(" | ");
    assert.match(joined, /version/i);
    assert.match(joined, /name/i);
    assert.match(joined, /release/i);
    assert.match(joined, /preset/i);
    assert.match(joined, /nonexistent_mod/);
    assert.match(joined, /npm/);
  }
});
