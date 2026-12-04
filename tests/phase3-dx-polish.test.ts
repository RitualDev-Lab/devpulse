import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import {
  corsJsonResponse,
  corsPreflightResponse,
  withCorsHeaders,
} from "../src/lib/security/cors";
import {
  evaluateQuotaAlertStatus,
  shouldSampleEvent,
} from "../src/lib/ingest/sampling";
import { resolveTriageKeyboardCommand } from "../src/lib/crashes/triage-shortcuts";

test("cors helpers attach Access-Control-Allow-Origin * on preflight, errors, and arbitrary responses", () => {
  const preflight = corsPreflightResponse("GET, POST, OPTIONS");
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("Access-Control-Allow-Origin"), "*");
  assert.match(preflight.headers.get("Access-Control-Allow-Methods") || "", /POST/);

  for (const status of [400, 401, 403, 413, 429, 500]) {
    const errRes = corsJsonResponse({ error: "fail" }, status);
    assert.equal(errRes.status, status);
    assert.equal(errRes.headers.get("Access-Control-Allow-Origin"), "*");
  }

  const redir = withCorsHeaders(NextResponse.json({ ok: true }, { status: 202 }));
  assert.equal(redir.headers.get("Access-Control-Allow-Origin"), "*");
});

test("ingestion sampling and quota alert evaluator handle deterministic seeds and bypasses", () => {
  assert.equal(shouldSampleEvent(10000, "trace-1"), true);
  assert.equal(shouldSampleEvent(0, "trace-1", false), false);
  assert.equal(shouldSampleEvent(0, "trace-1", true), true);

  const first = shouldSampleEvent(5000, "consistent-trace-seed");
  const second = shouldSampleEvent(5000, "consistent-trace-seed");
  assert.equal(first, second);

  const okQuota = evaluateQuotaAlertStatus({ used: 4000, limit: 10000, thresholdPercent: 80 });
  assert.equal(okQuota.percentUsed, 40);
  assert.equal(okQuota.alertTriggered, false);
  assert.equal(okQuota.exceeded, false);

  const warnQuota = evaluateQuotaAlertStatus({ used: 8500, limit: 10000, thresholdPercent: 80 });
  assert.equal(warnQuota.percentUsed, 85);
  assert.equal(warnQuota.alertTriggered, true);
  assert.equal(warnQuota.exceeded, false);

  const maxQuota = evaluateQuotaAlertStatus({ used: 10000, limit: 10000, thresholdPercent: 80 });
  assert.equal(maxQuota.exceeded, true);
});

test("resolveTriageKeyboardCommand handles J/K/R/I/A and skips form inputs & modifier keys", () => {
  assert.deepEqual(resolveTriageKeyboardCommand({ key: "j" }), { type: "next" });
  assert.deepEqual(resolveTriageKeyboardCommand({ key: "K" }), { type: "prev" });
  assert.deepEqual(resolveTriageKeyboardCommand({ key: "r" }), { type: "resolve" });
  assert.deepEqual(resolveTriageKeyboardCommand({ key: "i" }), { type: "ignore" });
  assert.deepEqual(resolveTriageKeyboardCommand({ key: "a" }), { type: "assign" });
  assert.deepEqual(resolveTriageKeyboardCommand({ key: "Escape" }), { type: "close" });

  assert.equal(resolveTriageKeyboardCommand({ key: "j", targetTagName: "INPUT" }), null);
  assert.equal(resolveTriageKeyboardCommand({ key: "r", targetTagName: "TEXTAREA" }), null);
  assert.equal(resolveTriageKeyboardCommand({ key: "k", targetTagName: "SELECT" }), null);
  assert.equal(resolveTriageKeyboardCommand({ key: "r", isContentEditable: true }), null);
  assert.equal(resolveTriageKeyboardCommand({ key: "r", metaKey: true }), null);
});

test("dashboard error boundary, org admin route, and ingest CORS coverage exist", () => {
  const root = process.cwd();
  assert.equal(fs.existsSync(path.join(root, "src/app/dashboard/error.tsx")), true);
  assert.equal(fs.existsSync(path.join(root, "src/app/dashboard/admin/page.tsx")), true);
  assert.equal(fs.existsSync(path.join(root, "src/app/api/v1/crashes/test/route.ts")), true);
  assert.equal(
    fs.existsSync(path.join(root, "src/app/api/v1/projects/ingest-settings/route.ts")),
    true
  );

  for (const rel of [
    "src/app/api/v1/event/route.ts",
    "src/app/api/v1/report/route.ts",
    "src/app/api/v1/ingest/unified/route.ts",
    "src/app/api/v1/sentry/[projectId]/envelope/route.ts",
    "src/app/api/v1/flags/evaluate/route.ts",
    "src/app/api/v1/ping/[monitorKey]/route.ts",
    "src/app/api/v1/analytics/route.ts",
    "src/app/api/v1/releases/route.ts",
    "src/app/api/v1/mcp/route.ts",
  ]) {
    const content = fs.readFileSync(path.join(root, rel), "utf8");
    assert.match(content, /@\/lib\/security\/cors/, `Expected CORS helper in ${rel}`);
    assert.match(content, /export async function OPTIONS/, `Expected OPTIONS handler in ${rel}`);
  }
});
