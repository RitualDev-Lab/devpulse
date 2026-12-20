import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { shouldRenderWebGlLayer } from "../src/lib/charts/viz-runtime";
import {
  buildDemoIncidentTimeline,
  buildUnifiedIncidentTimeline,
} from "../src/lib/incidents/timeline";

const ROOT = path.resolve(__dirname, "..");

test("Phase 6: WorkspaceShell & VizCanvasFrame default to 2D Fast Triage mode (minimal)", () => {
  const shellSrc = fs.readFileSync(
    path.join(ROOT, "src/components/dashboard/WorkspaceShell.tsx"),
    "utf8",
  );
  assert.ok(shellSrc.includes('useState<VizPerformanceMode>("minimal")'));
  assert.ok(shellSrc.includes('vizMode: "minimal"'));
  assert.ok(shellSrc.includes("2D Triage"));
  assert.ok(shellSrc.includes("3D Command Center"));

  // Minimal mode blocks WebGL mounting by default; rich mode restores WebGL
  assert.equal(
    shouldRenderWebGlLayer({
      requiresWebGl2: true,
      hasWebGl2: true,
      slotGranted: true,
      webglFailed: false,
      vizMode: "minimal",
    }),
    false,
  );
  assert.equal(
    shouldRenderWebGlLayer({
      requiresWebGl2: true,
      hasWebGl2: true,
      slotGranted: true,
      webglFailed: false,
      vizMode: "rich",
    }),
    true,
  );
});

test("Phase 6: Unified Incident Timeline merges all 5 streams and correlates root causes", () => {
  const nowMs = Date.parse("2026-12-20T12:00:00.000Z");
  const iso = (minutesAgo: number) => new Date(nowMs - minutesAgo * 60_000).toISOString();

  const timeline = buildUnifiedIncidentTimeline({
    windowHours: 24,
    nowMs,
    deployments: [
      {
        id: "dep_1",
        version: "v3.1.0",
        commitSha: "abc123456789",
        branch: "main",
        deployer: "alice",
        status: "success",
        changelogSummary: "feat(pay): upgrade checkout parser",
        deployedAt: iso(90),
      },
    ],
    packageSnapshots: [
      {
        source: "npm",
        packageName: "@acme/sdk",
        version: "3.1.0",
        snapshotDate: "2026-12-20",
        downloadsDay: 1250,
        downloadsTotal: 45000,
        fetchedAt: iso(180),
      },
    ],
    featureFlags: [
      {
        id: "flg_1",
        key: "new-pay-flow",
        isEnabled: false,
        rolloutPercent: 0,
        status: "rolled_back",
        rollbackReason: "Crash spike > 5%",
        rolledBackAt: iso(40),
        updatedAt: iso(40),
        createdAt: iso(200),
      },
    ],
    uptimeIncidents: [
      {
        id: "up_1",
        title: "Checkout API 502 spike",
        severity: "critical",
        status: "resolved",
        durationMinutes: 12,
        impactSummary: "Edge gateway errors",
        startedAt: iso(65),
        resolvedAt: iso(53),
      },
    ],
    errorEvents: [
      ...Array.from({ length: 4 }, (_, i) => ({
        id: `err_${i}`,
        errorName: "TypeError",
        message: "Cannot read paymentIntentId in /checkout",
        runtime: "browser",
        version: "v3.1.0",
        environment: "production",
        commitSha: "abc123456789",
        routePath: "/checkout",
        affectedUsersCount: 15,
        estimatedLostRevenueCents: 18_000,
        isRegression: i === 0,
        createdAt: iso(60 - i),
      })),
    ],
  });

  assert.equal(timeline.windowHours, 24);
  assert.equal(timeline.bucketMinutes, 30);
  assert.ok(timeline.summary.countsByStream.git_commit >= 1);
  assert.ok(timeline.summary.countsByStream.package_release >= 1);
  assert.ok(timeline.summary.countsByStream.feature_flag >= 1);
  assert.ok(timeline.summary.countsByStream.uptime_transition >= 1);
  assert.ok(timeline.summary.countsByStream.crash_anomaly >= 1);

  assert.ok(timeline.buckets.length > 0);
  assert.ok(timeline.correlations.length >= 1);
  const topCorr = timeline.correlations.find((c) => c.effectStream === "crash_anomaly");
  assert.ok(topCorr);
  assert.equal(topCorr.causeStream, "git_commit");
  assert.equal(topCorr.confidence, "high");
  assert.ok(timeline.summary.lostRevenueCents >= 72_000);
});

test("Phase 6: buildDemoIncidentTimeline returns populated multi-stream timeline & correlations", () => {
  const demo = buildDemoIncidentTimeline(72, Date.parse("2026-12-20T12:00:00.000Z"));
  assert.ok(demo.events.length >= 6);
  assert.equal(demo.summary.countsByStream.git_commit > 0, true);
  assert.equal(demo.summary.countsByStream.package_release > 0, true);
  assert.equal(demo.summary.countsByStream.feature_flag > 0, true);
  assert.equal(demo.summary.countsByStream.uptime_transition > 0, true);
  assert.equal(demo.summary.countsByStream.crash_anomaly > 0, true);
  assert.ok(demo.correlations.length >= 1);
});
