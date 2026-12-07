import test from "node:test";
import assert from "node:assert/strict";
import {
  buildFunnelSankeyOption,
  buildMcpScatter3DOption,
  buildPackageEcosystemHierarchyOption,
  buildSbomSunburstOption,
  buildTrafficBar3DOption,
} from "../src/lib/charts/echarts-builders";
import { resolveVizPalette } from "../src/lib/charts/viz-runtime";

const palette = resolveVizPalette("obsidian");

test("buildFunnelSankeyOption generates step conversion links and drop-off branches", () => {
  assert.equal(buildFunnelSankeyOption([], palette).hasData, false);

  const built = buildFunnelSankeyOption(
    [
      { event: "signup_started", users: 100, conversionFromPrevious: null, conversionFromStart: null },
      { event: "signup_completed", users: 60, conversionFromPrevious: 60, conversionFromStart: 60 },
      { event: "purchase", users: 20, conversionFromPrevious: 33.3, conversionFromStart: 20 },
    ],
    palette
  );

  assert.equal(built.hasData, true);
  const series = (built.option as { series: Array<{ type: string; links: Array<{ target: string; value: number }> }> }).series[0];
  assert.equal(series.type, "sankey");
  assert.ok(series.links.some((l) => l.target === "Dropped after step 1" && l.value === 40));
  assert.ok(series.links.some((l) => l.target === "3. purchase" && l.value === 20));
});

test("buildPackageEcosystemHierarchyOption builds treemap and sunburst hierarchies cleanly", () => {
  assert.equal(buildPackageEcosystemHierarchyOption({}, "treemap", palette).hasData, false);

  const tree = buildPackageEcosystemHierarchyOption(
    {
      pypiPackage: "my-pkg",
      pypiStats: {
        packageName: "my-pkg",
        downloadsLastDay: 120,
        downloadsLastWeek: 800,
        downloadsLastMonth: 3200,
        dailyHistory: [],
        pythonVersions: [{ version: "3.12", downloads: 2100, percentage: 65 }],
        systems: [],
        totalReleases: 4,
      },
      rustCrate: "my-crate",
      rustStats: {
        crateName: "my-crate",
        totalDownloads: 9500,
        recentDownloads: 1400,
        maxVersion: "0.4.2",
        reverseDependencies: 2,
        dailyHistory: [],
        categories: [],
      },
    },
    "sunburst",
    palette
  );

  assert.equal(tree.hasData, true);
  const series = (tree.option as { series: Array<{ type: string; data: unknown[] }> }).series[0];
  assert.equal(series.type, "sunburst");
  assert.equal(series.data.length, 2);
});

test("buildSbomSunburstOption nests packages under ecosystems and marks CVE severities", () => {
  assert.equal(buildSbomSunburstOption([], palette).hasData, false);

  const built = buildSbomSunburstOption(
    [
      {
        ecosystem: "npm",
        packageName: "demo-pkg",
        version: "1.0.0",
        license: "MIT",
        spdxCompliant: true,
        advisoryCount: 1,
        scorecardOverall: 7.5,
        sourceRepo: null,
        vulnerabilities: [
          {
            id: "GHSA-1234",
            packageName: "demo-pkg",
            ecosystem: "npm",
            version: "1.0.0",
            severity: "HIGH",
            summary: "Example advisory",
            fixedVersion: "1.0.1",
            referenceUrl: "https://osv.dev/vulnerability/GHSA-1234",
          },
        ],
      },
    ],
    palette
  );

  assert.equal(built.hasData, true);
  const series = (built.option as { series: Array<{ type: string; data: Array<{ name: string }> }> }).series[0];
  assert.equal(series.type, "sunburst");
  assert.equal(series.data[0].name, "NPM");
});

test("buildMcpScatter3DOption and buildTrafficBar3DOption produce GL3D series only with active data", () => {
  assert.equal(buildMcpScatter3DOption([], palette).hasData, false);
  assert.equal(buildTrafficBar3DOption([], palette).hasData, false);

  const mcp3d = buildMcpScatter3DOption(
    [
      {
        toolName: "search_docs",
        calls: 85,
        denied: 0,
        errors: 2,
        errorRatePercent: 2.4,
        avgDurationMs: 110,
        p50DurationMs: 95,
        p95DurationMs: 220,
        estimatedTokens: 48000,
        estimatedCostUsd: 0.06,
        attributedRevenueUsd: 0,
      },
    ],
    palette
  );
  assert.equal(mcp3d.hasData, true);
  assert.equal((mcp3d.option as { series: Array<{ type: string }> }).series[0].type, "scatter3D");

  const bar3d = buildTrafficBar3DOption(
    [
      { date: "2026-12-05", web: 120, appCli: 35, total: 155 },
      { date: "2026-12-06", web: 145, appCli: 48, total: 193 },
    ],
    palette
  );
  assert.equal(bar3d.hasData, true);
  assert.equal((bar3d.option as { series: Array<{ type: string }> }).series[0].type, "bar3D");
});
