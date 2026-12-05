import test from "node:test";
import assert from "node:assert/strict";

import { evaluateIdpScorecard, type DevPulseServiceManifest } from "../src/lib/idp/manifest";

const manifest: DevPulseServiceManifest = {
  gates: { minOpenSsfScore: 7, maxCriticalCves: 0, minCrashFreeRate: 99, requireSlsaProvenance: false },
} as unknown as DevPulseServiceManifest;

test("missing upstream data never passes a gate", () => {
  const result = evaluateIdpScorecard({ manifest });
  const failed = result.checks.filter((c) => !c.passed).map((c) => c.name);
  assert.ok(failed.includes("OpenSSF Scorecard"));
  assert.ok(failed.includes("Crash-Free Sessions"));
});

test("known values that meet the gates pass", () => {
  const result = evaluateIdpScorecard({
    manifest,
    openSsfScore: 8,
    criticalCves: 0,
    crashFreeRate: 99.9,
  });
  assert.ok(result.checks.filter((c) => c.name !== "SLSA Provenance").every((c) => c.passed));
});
