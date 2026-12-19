import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { buildCommitToProductionReport } from "../src/lib/analytics/commit-impact";
import { classifyFunnelStep, computeBusinessImpact } from "../src/lib/crashes/impact";
import { buildCrashTriageDetail } from "../src/lib/crashes/triage-correlator";

test("buildCommitToProductionReport computes new crash groups, LCP delta, dep risk delta, and download lift", () => {
  const report = buildCommitToProductionReport({
    releases: [
      {
        id: "rel_2",
        version: "v2.4.1",
        commitSha: "9f3c1a2e7b44",
        commitAuthor: "alice",
        commitMessage: "feat(checkout): update template renderer",
        source: "github_release",
        status: "success",
        timestampIso: "2026-12-10T10:00:00Z",
      },
      {
        id: "rel_1",
        version: "v2.4.0",
        commitSha: "4c8e210ab911",
        commitAuthor: "alice",
        commitMessage: "perf: stream telemetry",
        source: "github_release",
        status: "success",
        timestampIso: "2026-12-05T10:00:00Z",
      },
    ],
    errors: [
      {
        id: "err_old",
        version: "v2.4.0",
        commitSha: "4c8e210ab911",
        fingerprint: "fp_existing",
        errorName: "MinorTimeout",
        estimatedLostRevenueCents: 0,
        createdAt: "2026-12-06T00:00:00Z",
      },
      {
        id: "err_repeat",
        version: "v2.4.1",
        commitSha: "9f3c1a2e7b44",
        fingerprint: "fp_existing",
        errorName: "MinorTimeout",
        estimatedLostRevenueCents: 0,
        createdAt: "2026-12-10T12:00:00Z",
      },
      {
        id: "err_new",
        version: "v2.4.1",
        commitSha: "9f3c1a2e7b44",
        fingerprint: "fp_checkout_boom",
        errorName: "CheckoutRenderError",
        estimatedLostRevenueCents: 18500,
        createdAt: "2026-12-10T13:00:00Z",
      },
    ],
    vitalSamples: [
      { metric: "LCP", value: 3300, release: "v2.4.1", route: "/checkout" },
      { metric: "LCP", value: 1800, release: "v2.4.0", route: "/checkout" },
    ],
    dependencies: [
      {
        packageName: "zod",
        ecosystem: "npm",
        riskScore: 0,
        advisoryCount: 0,
        createdAt: "2026-12-04T00:00:00Z",
      },
      {
        packageName: "lodash",
        ecosystem: "npm",
        riskScore: 45,
        advisoryCount: 1,
        createdAt: "2026-12-10T09:00:00Z",
      },
    ],
    downloadsByDay: [
      { date: "2026-12-08", downloads: 100 },
      { date: "2026-12-09", downloads: 100 },
      { date: "2026-12-10", downloads: 150 },
      { date: "2026-12-11", downloads: 150 },
    ],
  });

  assert.equal(report.cards.length, 2);
  const latest = report.cards[0];
  assert.equal(latest.version, "v2.4.1");
  assert.equal(latest.newCrashGroups, 1); // ignores fp_existing first seen on v2.4.0
  assert.equal(latest.totalCrashes, 2);
  assert.equal(latest.lcpDeltaMs, 1500);
  assert.equal(latest.lostRevenueCents, 18500);
  assert.ok(latest.depRiskDelta > 0);
  assert.equal(latest.packageDownloadLiftPct, 50);
  assert.equal(latest.verdict, "critical");
});

test("classifyFunnelStep & computeBusinessImpact rank checkout crashes above landing noise", () => {
  const checkout = computeBusinessImpact({
    routePath: "/checkout",
    message: "Stripe PaymentIntent failed",
    affectedUsersCount: 25,
    environment: "production",
  });
  const landing = computeBusinessImpact({
    routePath: "/about",
    message: "Minor tooltip glitch",
    affectedUsersCount: 25,
    environment: "production",
  });

  assert.equal(checkout.funnelStep, "checkout_payment");
  assert.equal(checkout.funnelStepLabel, "Checkout & Payment");
  assert.equal(classifyFunnelStep("/onboarding").funnelStep, "signup_onboarding");
  assert.equal(classifyFunnelStep("/auth/callback").funnelStep, "auth_login");
  assert.ok(checkout.estimatedLostRevenueCents > landing.estimatedLostRevenueCents);
});

test("buildCrashTriageDetail correlates suspect commit, bumped stack package, and preceding pageview trail", () => {
  const triage = buildCrashTriageDetail({
    event: {
      id: "err_triage_1",
      errorName: "TemplateRenderError",
      message: "Checkout template crash",
      stackTrace:
        "TypeError: bad template\n    at template (/app/node_modules/lodash/template.js:142:11)\n    at render (/app/src/checkout.tsx:18:4)",
      runtime: "node",
      version: "v2.4.1",
      environment: "production",
      commitSha: "9f3c1a2e7b44",
      traceId: "tr_checkout_99",
      routePath: "/checkout",
      affectedUsersCount: 40,
      estimatedLostRevenueCents: 32000,
      breadcrumbsJson: JSON.stringify([
        {
          timestamp: "2026-12-10T12:59:50Z",
          category: "ui.click",
          message: "Clicked Pay $29/mo",
        },
      ]),
      githubIssueNumber: 77,
      githubIssueUrl: "https://github.com/acme/app/issues/77",
      createdAt: "2026-12-10T13:00:00Z",
    },
    releases: [
      {
        version: "v2.4.1",
        commitSha: "9f3c1a2e7b44",
        commitAuthor: "alice",
        commitMessage: "bump lodash & checkout UI",
        source: "github_release",
        releasedAt: "2026-12-10T10:00:00Z",
      },
    ],
    dependencyNodes: [
      {
        ecosystem: "npm",
        packageName: "lodash",
        version: "4.17.20",
        riskScore: 45,
        advisoryCount: 1,
      },
      {
        ecosystem: "npm",
        packageName: "zod",
        version: "3.24.2",
        riskScore: 0,
        advisoryCount: 0,
      },
    ],
    precedingPageviews: [
      {
        path: "/pricing",
        eventName: "pageview",
        referrer: "google",
        traceId: null,
        createdAt: "2026-12-10T12:58:10Z",
      },
      {
        path: "/checkout",
        eventName: "checkout",
        referrer: "direct",
        traceId: "tr_checkout_99",
        createdAt: "2026-12-10T12:59:40Z",
      },
    ],
  });

  assert.equal(triage.funnelStepLabel, "Checkout & Payment");
  assert.equal(triage.businessImpact.estimatedLostRevenueCents, 32000);
  assert.equal(triage.suspectCommit?.commitSha, "9f3c1a2e7b44");
  assert.equal(triage.suspectCommit?.matchConfidence, "exact_commit");
  assert.equal(triage.suspectDependencies.length, 1);
  assert.equal(triage.suspectDependencies[0].packageName, "lodash");
  assert.equal(triage.sessionTrail.length, 4);
  assert.equal(triage.sessionTrail[0].path, "/pricing");
  assert.equal(triage.sessionTrail[1].category, "trace");
  assert.equal(triage.sessionTrail[2].category, "breadcrumb");
  assert.equal(triage.sessionTrail[3].category, "crash");
  assert.equal(triage.githubIssueNumber, 77);

  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  assert.ok(fs.existsSync(path.join(rootDir, "src", "app", "api", "v1", "projects", "commit-impact", "route.ts")));
  assert.ok(fs.existsSync(path.join(rootDir, "src", "app", "api", "v1", "crashes", "triage", "route.ts")));
});
