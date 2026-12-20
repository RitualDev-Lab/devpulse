import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { SCOPABLE_RULE_TYPES } from "../src/lib/alerts/scope";
import { evaluateSessionImpactThreshold } from "../src/lib/alerts/session-impact";
import { isBuiltinDevPulseMcpTool } from "../src/lib/integrations/mcp-policy";

const ROOT = path.resolve(__dirname, "..");

function queryMcpStdio(method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(ROOT, "packages/devpulse-mcp/index.mjs")], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("MCP stdio timeout"));
    }, 5000);

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
      const line = stdout.split(/\r?\n/).find((l) => l.trim().length > 0);
      if (line) {
        clearTimeout(timer);
        child.kill();
        resolve(JSON.parse(line) as Record<string, unknown>);
      }
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })}\n`);
  });
}

test("Phase 10: devpulse-mcp exposes triage_crash & get_incident_timeline in stdio tools/list and policy allowlist", async () => {
  assert.equal(isBuiltinDevPulseMcpTool("triage_crash"), true);
  assert.equal(isBuiltinDevPulseMcpTool("get_incident_timeline"), true);

  const resp = await queryMcpStdio("tools/list");
  const result = resp.result as { tools?: Array<{ name: string; description: string }> };
  const names = (result.tools || []).map((t) => t.name);

  assert.ok(names.includes("triage_crash"), "triage_crash must appear in MCP tools/list");
  assert.ok(names.includes("get_incident_timeline"), "get_incident_timeline must appear in MCP tools/list");

  const triageRouteSrc = fs.readFileSync(
    path.join(ROOT, "src/app/api/v1/crashes/triage/route.ts"),
    "utf8",
  );
  assert.ok(triageRouteSrc.includes("verifyScopedTelemetryApiKey"));
  assert.ok(triageRouteSrc.includes("symbolicatedStack"));
  assert.ok(triageRouteSrc.includes("activeFeatureFlags"));
  assert.ok(triageRouteSrc.includes("commitDiff"));
});

test("Phase 10: evaluateSessionImpactThreshold suppresses 1-off noise and fires on rolling >1.5% session breach", () => {
  assert.equal(SCOPABLE_RULE_TYPES.has("session_impact"), true);

  const nowMs = Date.parse("2026-12-20T09:00:00.000Z");
  const iso = (minAgo: number) => new Date(nowMs - minAgo * 60_000).toISOString();

  const active200 = Array.from({ length: 200 }, (_, i) => ({
    sessionKey: `sess_${i}`,
    createdAt: iso(4),
  }));

  // 1) 1-off crash on small traffic is suppressed by minCrashSessions=2
  const singleCrashSmallTraffic = evaluateSessionImpactThreshold({
    errors: [{ id: "e1", sessionKey: "sess_0", version: "v1.0", fingerprint: "fp1", createdAt: iso(2) }],
    sessions: active200.slice(0, 10),
    windowMinutes: 10,
    thresholdPercent: 1.5,
    nowMs,
  });
  assert.equal(singleCrashSmallTraffic.fired, false);
  assert.equal(singleCrashSmallTraffic.crashSessions, 1);

  // 2) Multiple crashes from the SAME session deduplicate cleanly -> 1 session = suppressed
  const sameSessionSpam = evaluateSessionImpactThreshold({
    errors: [
      { id: "e1", sessionKey: "sess_0", version: "v1.0", fingerprint: "fp1", createdAt: iso(2) },
      { id: "e2", sessionKey: "sess_0", version: "v1.0", fingerprint: "fp1", createdAt: iso(1) },
      { id: "e3", sessionKey: "sess_0", version: "v1.0", fingerprint: "fp1", createdAt: iso(1) },
    ],
    sessions: active200.slice(0, 20),
    windowMinutes: 10,
    thresholdPercent: 1.5,
    nowMs,
  });
  assert.equal(sameSessionSpam.crashSessions, 1);
  assert.equal(sameSessionSpam.fired, false);

  // 3) 2 distinct sessions out of 200 = 1.0% <= 1.5% -> suppressed
  const belowThreshold = evaluateSessionImpactThreshold({
    errors: [
      { id: "e1", sessionKey: "sess_0", version: "v1.0", fingerprint: "fp1", createdAt: iso(3) },
      { id: "e2", sessionKey: "sess_1", version: "v1.0", fingerprint: "fp1", createdAt: iso(2) },
    ],
    sessions: active200,
    windowMinutes: 10,
    thresholdPercent: 1.5,
    nowMs,
  });
  assert.equal(belowThreshold.impactPercent, 1);
  assert.equal(belowThreshold.fired, false);

  // 4) 4 distinct sessions out of 200 = 2.0% > 1.5% -> FIRED!
  const breached = evaluateSessionImpactThreshold({
    errors: [
      { id: "e1", sessionKey: "sess_0", version: "v1.0", fingerprint: "fp1", createdAt: iso(5) },
      { id: "e2", sessionKey: "sess_1", version: "v1.0", fingerprint: "fp1", createdAt: iso(4) },
      { id: "e3", sessionKey: "sess_2", version: "v1.0", fingerprint: "fp1", createdAt: iso(2) },
      { id: "e4", sessionKey: "sess_3", version: "v1.0", fingerprint: "fp1", createdAt: iso(1) },
    ],
    sessions: active200,
    windowMinutes: 10,
    thresholdPercent: 1.5,
    nowMs,
  });
  assert.equal(breached.crashSessions, 4);
  assert.equal(breached.activeSessions, 200);
  assert.equal(breached.impactPercent, 2);
  assert.equal(breached.fired, true);
});
