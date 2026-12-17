import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { rectsCollide } from "../src/lib/layout/grid-engine";
import {
  buildDefaultManifestWidgets,
  buildLayoutFromManifestWidgets,
  gridItemsToManifestWidgets,
  listWidgetsGroupedByModule,
  sanitizeManifestWidgetsInput,
} from "../src/lib/layout/manifest-layout";
import {
  applyDevPulseJsonToProject,
  buildDevPulseJsonFromProject,
  buildDevPulseJsonManifest,
  parseDevPulseJsonManifest,
} from "../src/lib/manifest/devpulse-json";

const ROOT = path.resolve(process.cwd());

test("Phase 5: listWidgetsGroupedByModule groups widgets by active module", () => {
  const saasGroups = listWidgetsGroupedByModule([
    "overview",
    "analytics",
    "crashes",
    "uptime",
    "settings",
  ]);
  const ids = saasGroups.map((g) => g.moduleId);
  assert.ok(ids.includes("analytics"));
  assert.ok(ids.includes("crashes"));
  assert.ok(ids.includes("uptime"));
  // overview defines no standalone widgets, and packages was not enabled
  assert.equal(ids.includes("overview"), false);
  assert.equal(ids.includes("packages"), false);
});

test("Phase 5: arranged widgets save into devpulse.json and restore non-overlapping 12-col layout", () => {
  const defaults = buildDefaultManifestWidgets(
    ["overview", "git", "analytics", "crashes", "uptime"],
    { github: "RitualDev-Lab/devpulse" }
  );
  assert.ok(defaults.length >= 4);

  // User customizes order, visibility, and dimensions per module
  const arranged = [
    { id: "uptime_monitors", w: 6, h: 2, visible: true },
    { id: "error_stream", w: 6, h: 2, visible: true },
    { id: "web_analytics", w: 12, h: 1, visible: true },
    { id: "github_stats", w: 4, h: 1, visible: false },
  ];

  const built = buildDevPulseJsonManifest({
    name: "Wizard App",
    release: "v1.0.5",
    preset: "saas",
    modules: ["overview", "git", "analytics", "crashes", "uptime", "settings"],
    sources: { github: "RitualDev-Lab/devpulse" },
    widgets: arranged,
  });
  assert.deepEqual(built.errors, []);
  assert.ok(built.json);

  const parsed = parseDevPulseJsonManifest(built.json!);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  assert.equal(parsed.manifest.layout?.widgets?.length, 4);
  assert.equal(parsed.manifest.layout?.widgets?.[0]?.id, "uptime_monitors");
  assert.equal(parsed.manifest.layout?.widgets?.[3]?.visible, false);

  const applied = applyDevPulseJsonToProject(
    { id: "prj_1", name: "Old", slug: "wizard-app" },
    parsed.manifest
  );
  assert.equal(applied.layoutWidgets?.length, 4);

  const rebuiltManifest = buildDevPulseJsonFromProject(applied);
  assert.deepEqual(rebuiltManifest.layout?.widgets, parsed.manifest.layout?.widgets);

  // Build 12-col grid coordinates from manifest layout & verify no colliding visible cards
  const gridItems = buildLayoutFromManifestWidgets(parsed.manifest.layout!.widgets!, [
    { id: "uptime_monitors", title: "Uptime & P95 Latency", defaultW: 4, defaultH: 1 },
    { id: "error_stream", title: "Live Error Stream", defaultW: 4, defaultH: 1 },
    { id: "web_analytics", title: "Web & DAU Analytics", defaultW: 4, defaultH: 1 },
    { id: "github_stats", title: "GitHub Repository Pulse", defaultW: 4, defaultH: 1 },
  ]);

  const visible = gridItems.filter((item) => item.isVisible);
  assert.equal(visible.length, 3);
  for (let i = 0; i < visible.length; i++) {
    for (let j = i + 1; j < visible.length; j++) {
      assert.equal(
        rectsCollide(visible[i], visible[j]),
        false,
        `Widgets ${visible[i].id} and ${visible[j].id} must not collide`
      );
    }
  }

  // Re-exporting grid items back to manifest preserves visibility and dimensions
  const roundTripped = gridItemsToManifestWidgets(gridItems);
  assert.equal(roundTripped.length, 4);
  assert.equal(roundTripped.find((w) => w.id === "github_stats")?.visible, false);
  assert.equal(roundTripped.find((w) => w.id === "uptime_monitors")?.w, 6);
});

test("Phase 5: sanitizeManifestWidgetsInput clamps grid bounds and deduplicates", () => {
  const clean = sanitizeManifestWidgetsInput([
    { id: "error_stream", w: 99, h: 10, visible: true },
    { id: "error_stream", w: 4, h: 1, visible: false },
    { id: "uptime_monitors", w: 1, h: 0, visible: false },
    { id: "   " },
    null,
  ]);
  assert.equal(clean.length, 2);
  assert.deepEqual(clean[0], { id: "error_stream", w: 12, h: 4, visible: true });
  assert.deepEqual(clean[1], { id: "uptime_monitors", w: 3, h: 1, visible: false });
});

test("Phase 5: guided 5-step onboarding wizard wires all steps, module customizer, snippets, and first-event check", () => {
  const onboarding = fs.readFileSync(
    path.join(ROOT, "src/components/dashboard/DashboardOnboardingView.tsx"),
    "utf8"
  );
  assert.match(onboarding, /Connect/);
  assert.match(onboarding, /Detected Stack/);
  assert.match(onboarding, /Modules & Widgets/);
  assert.match(onboarding, /Copy Snippet/);
  assert.match(onboarding, /Confirm First Event/);
  assert.match(onboarding, /ModuleWidgetCustomizer/);
  assert.match(onboarding, /getStandardIngestSnippets/);
  assert.match(onboarding, /\/api\/v1\/projects\/first-event/);
  assert.match(onboarding, /useDevPulseLiveStream/);
  assert.match(onboarding, /Listening for first event…/);

  const firstEventRoute = fs.readFileSync(
    path.join(ROOT, "src/app/api/v1/projects/first-event/route.ts"),
    "utf8"
  );
  assert.match(firstEventRoute, /resolveProjectAccess/);
  assert.match(firstEventRoute, /errorEvents/);
  assert.match(firstEventRoute, /otelTraces/);
  assert.match(firstEventRoute, /structuredLogs/);
  assert.match(firstEventRoute, /unified_events/);
});
