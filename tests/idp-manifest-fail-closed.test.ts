import test from "node:test";
import assert from "node:assert/strict";

import { evaluateIdpScorecard, type DevPulseServiceManifest } from "../src/lib/idp/manifest";

const manifest: DevPulseServiceManifest = {
  service: "svc",
  tier: "tier-1",
  owner: "owner@example.com",
  ecosystems: [],
  gates: { minOpenSsfScore: 7, maxCriticalCves: 0, minCrashFreeRate: 99, requireSlsaProvenance: true },
};

test("missing upstream data never passes a gate", () => {
  const result = evaluateIdpScorecard({ manifest });
  assert.equal(result.grade, "Needs Remediation");
  assert.equal(result.passedGates, 0);
  const failed = result.checks.filter((c) => !c.passed).map((c) => c.name);
  assert.ok(failed.includes("Zero Critical CVEs"));
  assert.ok(failed.includes("Crash-Free Sessions"));
});

test("known values that meet the gates pass", () => {
  const result = evaluateIdpScorecard({ manifest, criticalCves: 0, crashFreeRate: 99.9 });
  assert.equal(result.grade, "Gold");
  assert.ok(result.checks.every((c) => c.passed));
});

test("OpenSSF and SLSA are reported as unavailable, not graded", () => {
  const result = evaluateIdpScorecard({ manifest, criticalCves: 0, crashFreeRate: 99.9 });
  assert.equal(result.totalGates, 2);
  assert.deepEqual(result.unavailable.map((u) => u.name), ["OpenSSF Scorecard", "SLSA L3 Provenance"]);
});

test("a critical CVE fails the gate even when crash-free passes", () => {
  const result = evaluateIdpScorecard({ manifest, criticalCves: 1, crashFreeRate: 100 });
  assert.equal(result.grade, "Needs Remediation");
});
