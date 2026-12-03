import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type net from "node:net";
import {
  buildR2LifecycleConfigurationXml,
  computeCutoffTimestamp,
  resolveRetentionDaysForTier,
} from "../src/lib/retention/policy";
import {
  dispatchToDistributedRunner,
  resolveDistributedRunnerEndpoints,
} from "../src/lib/synthetics/distributed";

test("resolves advertised 7/90/365-day tier retention policies and builds valid R2 lifecycle XML", () => {
  assert.equal(resolveRetentionDaysForTier("free"), 7);
  assert.equal(resolveRetentionDaysForTier("pro"), 90);
  assert.equal(resolveRetentionDaysForTier("team"), 365);
  assert.equal(resolveRetentionDaysForTier("enterprise"), 365);

  const nowMs = Date.UTC(2026, 5, 10, 0, 0, 0);
  assert.equal(computeCutoffTimestamp(7, nowMs), "2026-06-03 00:00:00");
  assert.equal(computeCutoffTimestamp(90, nowMs), "2026-03-12 00:00:00");

  const xml = buildR2LifecycleConfigurationXml();
  assert.ok(xml.includes("<LifecycleConfiguration>"));
  assert.ok(xml.includes("<Days>7</Days>"));
  assert.ok(xml.includes("<Days>90</Days>"));
  assert.ok(xml.includes("<Days>365</Days>"));
});

test("dispatches synthetic tests to distributed regional runners with circuit breaker failover", async () => {
  const hits: string[] = [];
  const backupRunner = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => {
      body += c;
    });
    req.on("end", () => {
      hits.push(`${req.headers["x-devpulse-region"]}:${body.length > 0}`);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          status: "pass",
          totalLatencyMs: 28,
          stepResults: [{ stepIndex: 1, action: "goto", url: "/", statusCode: 200, latencyMs: 28, passed: true }],
          errorMessage: null,
        })
      );
    });
  });

  await new Promise<void>((resolve) => backupRunner.listen(0, "127.0.0.1", resolve));
  const port = (backupRunner.address() as net.AddressInfo).port;

  try {
    const runners = resolveDistributedRunnerEndpoints(
      JSON.stringify({
        iad: ["http://127.0.0.1:1/run", `http://127.0.0.1:${port}/run`],
      })
    );
    const iadCandidates = runners.get("iad") || [];
    assert.equal(iadCandidates.length, 2);

    const parsed = {
      name: "Smoke",
      baseUrl: "https://example.com",
      steps: [{ action: "goto" as const, target: "/", method: "GET" as const, expectStatus: 200 }],
    };
    const result = await dispatchToDistributedRunner(parsed, "iad", iadCandidates);
    assert.ok(result);
    assert.equal(result.status, "pass");
    assert.equal(result.totalLatencyMs, 28);
    assert.ok(result.runnerEndpoint?.includes(`:${port}/run`));
    assert.equal(hits.length, 1);
  } finally {
    backupRunner.close();
  }
});
