import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const {
  buildSentryMigrationPayload,
  buildPostHogMigrationPayload,
  pushMigrationPayloadToDevPulse,
} = require("../cli/lib/importers.js");

const ROOT = path.resolve(__dirname, "..");

test("Phase 11: buildSentryMigrationPayload maps releases, alert rules, and daily baselines cleanly", async () => {
  const mockFetch: typeof fetch = async (input) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.endsWith("/releases/")) {
      return new Response(
        JSON.stringify([
          { version: "2.4.1", lastCommit: { id: "9f3c1a2e" }, dateReleased: "2026-12-19T12:00:00Z" },
        ]),
        { status: 200 },
      );
    }
    if (url.endsWith("/rules/")) {
      return new Response(
        JSON.stringify([{ name: "High Error Spike", frequency: 10 }]),
        { status: 200 },
      );
    }
    return new Response(
      JSON.stringify([
        [1766102400, 120],
        [1766188800, 240],
      ]),
      { status: 200 },
    );
  };

  const payload = await buildSentryMigrationPayload({
    token: "sntrys_test",
    org: "ritualdev",
    project: "checkout",
    fetchFn: mockFetch,
  });

  assert.equal(payload.provider, "sentry");
  assert.equal(payload.releases.length, 1);
  assert.equal(payload.releases[0].commitSha, "9f3c1a2e");
  assert.equal(payload.alertRules.length, 1);
  assert.equal(payload.alertRules[0].ruleType, "session_impact");
  assert.equal(payload.dailyBaselines.length, 2);

  const dry = await pushMigrationPayloadToDevPulse({
    endpoint: "https://devpulse.ritualdev.in",
    apiKey: "",
    payload,
    dryRun: true,
  });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.imported.releases, 1);
  assert.equal(dry.imported.alertRules, 1);
  assert.equal(dry.imported.dailyBaselines, 2);
});

test("Phase 11: buildPostHogMigrationPayload maps feature flags, annotations, and daily trends", async () => {
  const mockFetch: typeof fetch = async (input) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.includes("/feature_flags/")) {
      return new Response(
        JSON.stringify({
          results: [
            {
              key: "new-onboarding",
              name: "New Onboarding Flow",
              active: true,
              filters: { groups: [{ rollout_percentage: 50 }] },
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (url.includes("/annotations/")) {
      return new Response(
        JSON.stringify({ results: [{ content: "v2.4.0 Launch", date_marker: "2026-12-18T10:00:00Z" }] }),
        { status: 200 },
      );
    }
    return new Response(
      JSON.stringify({
        results: [
          {
            result: [
              {
                days: ["2026-12-18", "2026-12-19"],
                data: [410, 520],
              },
            ],
          },
        ],
      }),
      { status: 200 },
    );
  };

  const payload = await buildPostHogMigrationPayload({
    token: "phx_test",
    projectId: "12345",
    fetchFn: mockFetch,
  });

  assert.equal(payload.provider, "posthog");
  assert.equal(payload.featureFlags.length, 1);
  assert.equal(payload.featureFlags[0].key, "new-onboarding");
  assert.equal(payload.featureFlags[0].rolloutPercent, 50);
  assert.equal(payload.releases.length, 1);
  assert.equal(payload.dailyBaselines.length, 2);
  assert.equal(payload.dailyBaselines[1].value, 520);
});

test("Phase 11: CLI help lists import command & deep runbook docs exist", () => {
  const helpOut = execFileSync(process.execPath, [path.join(ROOT, "cli/bin/devpulse.js"), "help"], {
    encoding: "utf8",
  });
  assert.ok(helpOut.includes("import"));
  assert.ok(helpOut.includes("sentry|posthog"));

  for (const docFile of [
    "docs/MOBILE_SYMBOLICATION.md",
    "docs/BUNDLERS_AND_SOURCEMAPS.md",
    "docs/CLICKHOUSE_AND_HOSTMETRICS.md",
    "docs/MIGRATION_SENTRY_POSTHOG.md",
  ]) {
    assert.ok(fs.existsSync(path.join(ROOT, docFile)), `Missing runbook ${docFile}`);
  }
});
