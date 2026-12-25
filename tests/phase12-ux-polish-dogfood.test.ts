import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildPostgresEnterpriseSchemaSql } from "../src/db/postgres-oltp";

const root = process.cwd();

test("Package intelligence page & Security Center surface /badge/behavior/ SVG snippets", () => {
  const pkgPage = readFileSync(
    join(root, "src/app/pkg/[ecosystem]/[...name]/page.tsx"),
    "utf8"
  );
  assert.equal(pkgPage.includes("/badge/behavior/"), true);
  assert.equal(pkgPage.includes("Behavior & AST Risk"), true);

  const secView = readFileSync(
    join(root, "src/components/dashboard/pages/SecurityCenterFullView.tsx"),
    "utf8"
  );
  assert.equal(secView.includes("/badge/behavior/"), true);
  assert.equal(secView.includes("Embeddable Behavioral Risk SVG Badges"), true);
});

test("Onboarding and Settings Quick Connect surface CLI Migration Importers", () => {
  const onboarding = readFileSync(
    join(root, "src/components/dashboard/DashboardOnboardingView.tsx"),
    "utf8"
  );
  assert.equal(onboarding.includes("devpulse-cli import sentry"), true);
  assert.equal(onboarding.includes("devpulse-cli import posthog"), true);
  assert.equal(onboarding.includes("@ritualdev-lab/devpulse-react-native"), true);

  const settings = readFileSync(
    join(root, "src/components/dashboard/pages/SettingsFullView.tsx"),
    "utf8"
  );
  assert.equal(settings.includes("devpulse-cli import sentry"), true);
  assert.equal(settings.includes("devpulse-cli import posthog"), true);
  assert.equal(settings.includes("@ritualdev-lab/devpulse-react-native"), true);
});

test("ErrorStreamCard exposes 1-click Copy AI Fix Context backed by includeDiff=1", () => {
  const card = readFileSync(
    join(root, "src/components/dashboard/widgets/ErrorStreamCard.tsx"),
    "utf8"
  );
  assert.equal(card.includes("Copy AI Fix Context"), true);
  assert.equal(card.includes("/api/v1/crashes/triage?projectId="), true);
  assert.equal(card.includes("includeDiff=1"), true);
  assert.equal(card.includes("symbolicatedStack"), true);
  assert.equal(card.includes("commitDiff"), true);
  assert.equal(card.includes("aiPromptHint"), true);
});

test("llms.txt and llms-full.txt document Phase 6-11 endpoints, mobile SDK, and importers", () => {
  const llms = readFileSync(join(root, "public/llms.txt"), "utf8");
  const rootLlms = readFileSync(join(root, "llms.txt"), "utf8");
  assert.equal(llms, rootLlms);
  for (const needle of [
    "@ritualdev-lab/devpulse-react-native",
    "/badge/behavior/{ecosystem}/{pkg}.svg",
    "/api/v1/ingest/otlp/metrics",
    "/api/v1/incidents/timeline",
    "triage_crash",
    "devpulse import sentry",
    "devpulse import posthog",
  ]) {
    assert.equal(llms.includes(needle), true, `Missing ${needle} in llms.txt`);
  }

  const llmsFull = readFileSync(join(root, "public/llms-full.txt"), "utf8");
  assert.equal(llmsFull.includes("/api/v1/ingest/otlp/metrics"), true);
  assert.equal(llmsFull.includes("/api/v1/incidents/timeline"), true);
  assert.equal(llmsFull.includes("triage_crash"), true);
});

test("CI workflow dogfoods ./.github/actions/devpulse-action on pull requests", () => {
  const ci = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
  assert.equal(ci.includes("supply-chain-pr-gate:"), true);
  assert.equal(ci.includes("github.event_name == 'pull_request'"), true);
  assert.equal(ci.includes("uses: ./.github/actions/devpulse-action"), true);
});

test("Scale Postgres 16 + ClickHouse 24 live container smoke harness exists", () => {
  const script = readFileSync(join(root, "scripts/verify-scale-postgres-clickhouse.ts"), "utf8");
  assert.equal(script.includes("ensurePostgresEnterpriseSchema"), true);
  assert.equal(script.includes("runWithTenantOrgContext"), true);
  assert.equal(script.includes("queryClickHouseReadOnly"), true);

  const wf = readFileSync(join(root, ".github/workflows/scale-smoke-test.yml"), "utf8");
  assert.equal(wf.includes("DEVPULSE_STORAGE_MODE=scale docker compose"), true);
  assert.equal(wf.includes("--profile scale up"), true);
  assert.equal(wf.includes("verify-scale-postgres-clickhouse.ts"), true);

  const pgDdl = buildPostgresEnterpriseSchemaSql().ddlStatements.join("\n");
  assert.equal(pgDdl.includes("to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC'"), true);
});

test("Gateway, Turnstile portals, and dev seed contain zero hardcoded fallback secrets or site keys", () => {
  const gateway = readFileSync(join(root, "src/app/api/v1/gateway/[slug]/route.ts"), "utf8");
  assert.equal(gateway.includes("devpulse-gateway"), false);

  const statusPage = readFileSync(join(root, "src/app/portal/[hostKey]/status/page.tsx"), "utf8");
  const reportPage = readFileSync(join(root, "src/app/report/[slug]/page.tsx"), "utf8");
  assert.equal(statusPage.includes("0x4AAAAA"), false);
  assert.equal(reportPage.includes("0x4AAAAA"), false);

  const seed = readFileSync(join(root, "src/db/seed.ts"), "utf8");
  assert.equal(seed.includes("dp_live_8f93e1b74a9c82"), false);
  assert.equal(seed.includes("crypto.randomBytes"), true);
});
