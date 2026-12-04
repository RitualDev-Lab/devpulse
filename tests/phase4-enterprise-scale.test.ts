import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import {
  normalizePaymentWebhookPayload,
  verifyPaymentWebhookSignature,
} from "../src/lib/integrations/payment-webhooks";
import { normalizeCurrencyToUsd } from "../src/lib/integrations/revenue";
import {
  normalizeRegistryProvider,
  REGISTRY_ADAPTERS,
} from "../src/lib/integrations/registry-adapter";
import {
  fetchGroupedRegistryStats,
  isGroupedEcosystem,
} from "../src/lib/integrations/grouped-registries";
import { evaluateMultiWindowSloBurn } from "../src/lib/slo/burn-rate";
import { evaluateReleaseGatePolicy } from "../src/app/api/v1/releases/gate/route";
import {
  extractTraceIdFromHeadersOrBody,
  formatTraceparent,
  parseTraceparent,
} from "../src/lib/traces/traceparent";
import { sanitizeAndVerifyDiffInSandbox } from "../src/lib/ai/sandbox-pr";
import { aggregateMcpMetrics } from "../src/lib/integrations/mcp-analytics";
import { isValidLibsqlDatabaseUrl } from "../src/lib/db/tenant-router";
import { getRuntimeAdapters, resolveRuntimeTarget } from "../src/lib/runtime/adapters";

test("Multi-provider payment webhooks verify HMAC-SHA256 signatures and normalize payloads", async () => {
  const secret = "whsec_phase4_secret_key";
  const body = JSON.stringify({
    id: "evt_1",
    type: "invoice.payment_succeeded",
    data: { object: { amount_paid: 4900, currency: "eur", customer_email: "cto@acme.dev" } },
  });

  // Stripe signature t=...,v1=...
  const ts = "1796370000";
  const stripeSig = crypto.createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex");
  const stripeOk = await verifyPaymentWebhookSignature({
    provider: "stripe",
    rawBody: body,
    headers: new Headers({ "stripe-signature": `t=${ts},v1=${stripeSig}` }),
    secret,
  });
  assert.equal(stripeOk, true);

  // Paddle signature ts=...;h1=...
  const paddleSig = crypto.createHmac("sha256", secret).update(`${ts}:${body}`).digest("hex");
  assert.equal(
    await verifyPaymentWebhookSignature({
      provider: "paddle",
      rawBody: body,
      headers: new Headers({ "paddle-signature": `ts=${ts};h1=${paddleSig}` }),
      secret,
    }),
    true
  );

  // Lemon Squeezy X-Signature
  const lsSig = crypto.createHmac("sha256", secret).update(body).digest("hex");
  assert.equal(
    await verifyPaymentWebhookSignature({
      provider: "lemonsqueezy",
      rawBody: body,
      headers: new Headers({ "x-signature": lsSig }),
      secret,
    }),
    true
  );

  // Razorpay X-Razorpay-Signature fails on tamper
  assert.equal(
    await verifyPaymentWebhookSignature({
      provider: "razorpay",
      rawBody: body,
      headers: new Headers({ "x-razorpay-signature": "0000bad" }),
      secret,
    }),
    false
  );

  const normalized = normalizePaymentWebhookPayload("stripe", JSON.parse(body));
  assert.equal(normalized.amountCents, 4900);
  assert.equal(normalized.currency, "EUR");
  assert.equal(normalized.status, "succeeded");
  assert.ok(normalizeCurrencyToUsd(100, "EUR") > 100);
});

test("Grouped OCI, OS, Build, and AI registry adapters normalize and fetch stats", async () => {
  const expected = [
    "cocoapods",
    "carthage",
    "clojars",
    "opam",
    "bazel",
    "gradle",
    "ghcr",
    "ecr",
    "gar",
    "quay",
    "apt",
    "rpm",
    "aur",
    "apk",
    "winget",
    "nix",
    "huggingface",
    "bioconductor",
  ];
  for (const id of expected) {
    assert.equal(isGroupedEcosystem(id), true);
    assert.ok(REGISTRY_ADAPTERS[id as keyof typeof REGISTRY_ADAPTERS]);
  }
  assert.equal(normalizeRegistryProvider("ghcr.io"), "ghcr");
  assert.equal(normalizeRegistryProvider("hf"), "huggingface");
  assert.equal(normalizeRegistryProvider("debian"), "apt");

  const prevFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({ id: "ritualdev/guard-7b", downloads: 84200, likes: 310 }),
      { status: 200, headers: { "content-type": "application/json" } }
    )) as typeof fetch;
  try {
    const snap = await fetchGroupedRegistryStats("huggingface", "ritualdev/guard-7b");
    assert.ok(snap);
    assert.equal(snap.metricValue, 84200);
    assert.equal(snap.latestVersion, "310 likes");
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test("SRE multi-window burn-rate alerts & CI release gate evaluate thresholds accurately", () => {
  const burning = evaluateMultiWindowSloBurn({
    targetPercent: 99.9, // 0.001 error budget
    counts: {
      "5m": { total: 100, failed: 3 }, // 0.03 = 30x burn
      "30m": { total: 500, failed: 10 }, // 0.02 = 20x burn
      "1h": { total: 1000, failed: 20 }, // 0.02 = 20x burn
      "6h": { total: 3000, failed: 25 }, // 0.0083 = 8.33x burn
      "3d": { total: 10000, failed: 15 }, // 0.0015 = 1.5x burn
    },
  });
  assert.equal(burning.overallStatus, "burning");
  assert.equal(burning.alerts[0].firing, true);
  assert.equal(burning.alerts[1].firing, true);
  assert.equal(burning.alerts[2].firing, true);

  const blockedGate = evaluateReleaseGatePolicy({
    projectId: "prj_1",
    version: "v1.4.0",
    totalSessions: 1000,
    crashCount: 20, // 98% < 99.5%
    minCrashFreePercent: 99.5,
    burnRate1h: 20,
    maxBurnRate: 14.4,
  });
  assert.equal(blockedGate.passed, false);
  assert.equal(blockedGate.reasons.length, 2);

  const okGate = evaluateReleaseGatePolicy({
    projectId: "prj_1",
    version: "v1.4.1",
    totalSessions: 5000,
    crashCount: 2, // 99.96% >= 99.5%
    minCrashFreePercent: 99.5,
    burnRate1h: 0.4,
    maxBurnRate: 14.4,
  });
  assert.equal(okGate.passed, true);
});

test("W3C traceparent parser, tracker.js <2KB brotli budget, AgentShield diff sandbox & MCP revenue ROI", () => {
  const tp = formatTraceparent("4bf92f3577b34da6a3ce929d0e0e4736", "00f067aa0ba902b7", true);
  assert.equal(tp, "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01");
  const parsed = parseTraceparent(tp);
  assert.ok(parsed);
  assert.equal(parsed.traceId, "4bf92f3577b34da6a3ce929d0e0e4736");
  assert.equal(parsed.sampled, true);
  assert.equal(
    extractTraceIdFromHeadersOrBody(new Headers({ traceparent: tp }), null),
    "4bf92f3577b34da6a3ce929d0e0e4736"
  );

  // Verify tracker.js stays < 2 KB brotli WITH W3C traceparent
  const trackerRaw = fs.readFileSync(path.join(process.cwd(), "public/tracker.js"));
  assert.match(trackerRaw.toString("utf8"), /traceparent/);
  const br = zlib.brotliCompressSync(trackerRaw);
  assert.ok(br.length < 2048, `tracker.js brotli (${br.length}) exceeded 2048 bytes`);

  // AgentShield sandbox diff redacts secrets & blocks exfiltration
  const cleanScan = sanitizeAndVerifyDiffInSandbox(
    "+ const token = \"Bearer ghp_superSecretToken123456\";"
  );
  assert.equal(cleanScan.sandboxStatus, "redacted");
  assert.ok(cleanScan.redactionsCount >= 1);

  const blockedScan = sanitizeAndVerifyDiffInSandbox("+ cat /proc/self/environ");
  assert.equal(blockedScan.sandboxStatus, "blocked");

  // MCP Metrics include attributed revenue & correlated traceIds
  const mcp = aggregateMcpMetrics([
    {
      toolName: "inspect_crashes",
      outcome: "allowed",
      durationMs: 120,
      createdAt: "2026-12-04T10:00:00Z",
      traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
      inputTokens: 1200,
      outputTokens: 800,
      costMicroUsd: 2500,
      attributedRevenueUsd: 450,
    },
  ]);
  assert.equal(mcp.totalTokens, 2000);
  assert.equal(mcp.attributedRevenueUsd, 450);
  assert.deepEqual(mcp.linkedTraceIds, ["4bf92f3577b34da6a3ce929d0e0e4736"]);
});

test("B2B tenant DB validator and B2E DEVPULSE_RUNTIME=cloudflare|kubernetes adapters", () => {
  assert.equal(isValidLibsqlDatabaseUrl("libsql://org-acme.turso.io"), true);
  assert.equal(isValidLibsqlDatabaseUrl("javascript:alert(1)"), false);

  assert.equal(resolveRuntimeTarget("cloudflare"), "cloudflare");
  assert.equal(resolveRuntimeTarget("kubernetes"), "kubernetes");

  const cf = getRuntimeAdapters("cloudflare");
  assert.equal(cf.storage.backend, "cloudflare_r2");
  assert.equal(cf.queue.backend, "cloudflare_queues");
  assert.equal(cf.analytics.backend, "cloudflare_wae");

  const k8s = getRuntimeAdapters("kubernetes");
  assert.equal(k8s.storage.backend, "k8s_s3");
  assert.equal(k8s.queue.backend, "k8s_redis_inline");
  assert.equal(k8s.analytics.backend, "k8s_clickhouse");
});
