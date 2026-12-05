import test, { before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ingestWorker from "../workers/ingest/src/index";
import { partitionSourceMapsByEdgeBudget } from "../src/lib/telemetry/symbolicator";
import { resolveRetentionDaysForTier } from "../src/lib/retention/policy";
import type { DevPulseIngestQueueMessage } from "../src/lib/ingest/types";

type ClaimCheckModule = typeof import("../src/lib/ingest/claim-check");
type AeRollupModule = typeof import("../src/lib/retention/ae-rollup");
type ProcessorsModule = typeof import("../src/lib/ingest/processors");
let claimCheckMod: ClaimCheckModule;
let aeRollupMod: AeRollupModule;
let processorsMod: ProcessorsModule;

before(async () => {
  process.env.TURSO_DATABASE_URL = process.env.TURSO_DATABASE_URL || "http://127.0.0.1:9";
  process.env.TURSO_AUTH_TOKEN = process.env.TURSO_AUTH_TOKEN || "test-token";
  claimCheckMod = await import("../src/lib/ingest/claim-check");
  aeRollupMod = await import("../src/lib/retention/ae-rollup");
  processorsMod = await import("../src/lib/ingest/processors");
});

test("devpulse-ingest worker handles /healthz, OPTIONS preflight, PoP 429, auth 401, and >60KB R2 claim-check before waking OpenNext", async () => {
  let webCalls = 0;
  let capturedHeaders: Headers | null = null;
  const r2Objects = new Map<string, ArrayBuffer | string>();

  const mockEnv = {
    DEVPULSE_R2: {
      put: async (key: string, val: string | ArrayBuffer | ArrayBufferView | ReadableStream | null) => {
        r2Objects.set(key, val as ArrayBuffer | string);
        return { etag: "claim_1" };
      },
      get: async () => null,
      head: async () => null,
      delete: async (k: string | string[]) => {
        if (Array.isArray(k)) k.forEach((x) => r2Objects.delete(x));
        else r2Objects.delete(k);
      },
    },
    DEVPULSE_WEB: {
      fetch: async (req: Request) => {
        webCalls++;
        capturedHeaders = req.headers;
        return new Response(JSON.stringify({ forwarded: true }), { status: 202 });
      },
    },
    CF_INGEST_RATE_LIMIT: {
      limit: async ({ key }: { key: string }) => ({ success: !key.includes("198.51.100.99") }),
    },
  };

  const healthRes = await ingestWorker.fetch(new Request("https://ingest.ritualdev.in/healthz"), mockEnv, {});
  assert.equal(healthRes.status, 200);
  assert.equal(webCalls, 0);

  const preflight = await ingestWorker.fetch(
    new Request("https://ingest.ritualdev.in/api/v1/event", { method: "OPTIONS" }),
    mockEnv,
    {}
  );
  assert.equal(preflight.status, 204);
  assert.equal(webCalls, 0);

  const limited = await ingestWorker.fetch(
    new Request("https://ingest.ritualdev.in/api/v1/event", {
      method: "POST",
      headers: { "cf-connecting-ip": "198.51.100.99", authorization: "Bearer dp_live_abc123" },
      body: "{}",
    }),
    mockEnv,
    {}
  );
  assert.equal(limited.status, 429);
  assert.equal(webCalls, 0);

  const missingKey = await ingestWorker.fetch(
    new Request("https://ingest.ritualdev.in/api/v1/event", {
      method: "POST",
      headers: { "cf-connecting-ip": "203.0.113.5" },
      body: "{}",
    }),
    mockEnv,
    {}
  );
  assert.equal(missingKey.status, 401);
  assert.equal(webCalls, 0);

  const largePayload = "x".repeat(65 * 1024);
  const okRes = await ingestWorker.fetch(
    new Request("https://ingest.ritualdev.in/api/v1/event", {
      method: "POST",
      headers: {
        "cf-connecting-ip": "203.0.113.5",
        authorization: "Bearer dp_live_abc123",
        "content-length": String(largePayload.length),
      },
      body: largePayload,
    }),
    mockEnv,
    {}
  );
  assert.equal(okRes.status, 202);
  assert.equal(webCalls, 1);
  assert.equal(capturedHeaders!.get("x-devpulse-from-ingest"), "1");
  assert.ok(capturedHeaders!.get("x-devpulse-idempotency-key"));
  assert.match(capturedHeaders!.get("x-devpulse-edge-claim-key") || "", /^ingest-claim\//);
  assert.equal(r2Objects.size, 1);
});

test("Queue claim-check offloads >60KB payloads to R2, sends <1KB pointer, and unwraps/cleans cleanly", async () => {
  const sentMessages: unknown[] = [];
  const r2Store = new Map<string, string>();
  const mockEnv = {
    DEVPULSE_R2: {
      put: async (key: string, val: string | ArrayBuffer | ArrayBufferView | ReadableStream | null) => {
        r2Store.set(key, String(val));
        return { etag: "etag_claim" };
      },
      get: async (key: string) => {
        const v = r2Store.get(key);
        return v ? { text: async () => v, arrayBuffer: async () => new TextEncoder().encode(v).buffer } : null;
      },
      head: async () => null,
      delete: async (k: string | string[]) => {
        if (Array.isArray(k)) k.forEach((x) => r2Store.delete(x));
        else r2Store.delete(k);
      },
    },
  };
  const mockQueue = {
    send: async (msg: unknown) => {
      sentMessages.push(msg);
    },
  };

  const hugeLogsMsg: DevPulseIngestQueueMessage = {
    kind: "loki_logs",
    projectId: "prj_alpha",
    idempotencyKey: "trace_req_001",
    receivedAt: new Date().toISOString(),
    entries: [
      {
        serviceName: "api",
        level: "error",
        message: "stack line\n".repeat(7000),
        labels: { env: "prod" },
        traceId: "tr_1",
        timestampMs: Date.now(),
        timestampIso: new Date().toISOString(),
      },
    ],
  };

  const res = await claimCheckMod.sendQueueMessageWithClaimCheck({
    queue: mockQueue,
    message: hugeLogsMsg,
    cfEnv: mockEnv,
  });
  assert.equal(res.claimChecked, true);
  assert.ok(res.bytes > 60 * 1024);
  assert.equal(sentMessages.length, 1);

  const pointer = sentMessages[0] as DevPulseIngestQueueMessage;
  assert.equal(pointer.kind, "r2_claim_check");
  assert.ok(Buffer.byteLength(JSON.stringify(pointer), "utf8") < 1024);

  const unwrapped = await claimCheckMod.resolveQueueMessageClaimCheck(pointer, mockEnv);
  assert.equal(unwrapped.message.kind, "loki_logs");
  assert.ok(unwrapped.cleanupKey);

  await claimCheckMod.cleanupClaimCheckObject(unwrapped.cleanupKey, mockEnv);
  assert.equal(r2Store.size, 0);
});

test("partitionSourceMapsByEdgeBudget isolates >5 MiB maps and raw native binaries out of 128 MB isolates", () => {
  const { inlineMaps, offloadMaps } = partitionSourceMapsByEdgeBudget([
    { filePath: "app/main.js.map", sizeBytes: 420 * 1024 },
    { filePath: "native/engine.symcache.json", sizeBytes: 850 * 1024 },
    { filePath: "vendor/giant.js.map", sizeBytes: 6 * 1024 * 1024 },
    { filePath: "native/Debug.dSYM", sizeBytes: 1024 * 1024 },
    { filePath: "target/release/app.dwarf", sizeBytes: 900 * 1024 },
  ]);

  assert.deepEqual(
    inlineMaps.map((m) => m.filePath),
    ["app/main.js.map", "native/engine.symcache.json"]
  );
  assert.deepEqual(
    offloadMaps.map((m) => m.filePath),
    ["vendor/giant.js.map", "native/Debug.dSYM", "target/release/app.dwarf"]
  );
});

test("wrangler observability sampling (0.01), DLQ consumer wiring, and 365-day rollup configuration hold", () => {
  const root = process.cwd();
  const wranglerToml = fs.readFileSync(path.join(root, "wrangler.toml"), "utf8");
  const cronSyncTs = fs.readFileSync(path.join(root, "src/app/api/cron/sync/route.ts"), "utf8");

  assert.match(wranglerToml, /\[observability\.traces\][\s\S]*head_sampling_rate\s*=\s*0\.01/);
  assert.match(wranglerToml, /\[env\.production\.observability\.traces\][\s\S]*head_sampling_rate\s*=\s*0\.01/);
  assert.match(wranglerToml, /queue\s*=\s*"devpulse-ingest-dlq"/);
  assert.match(cronSyncTs, /rollupAnalyticsEngineToLongTermStorage/);

  assert.equal(resolveRetentionDaysForTier("team"), 365);
  assert.equal(resolveRetentionDaysForTier("enterprise"), 365);
  assert.equal(resolveRetentionDaysForTier("pro"), 90);
  assert.equal(resolveRetentionDaysForTier("free"), 7);

  const ndjson = aeRollupMod.buildLongTermRollupArchiveNdjson([
    {
      projectId: "prj_team_1",
      day: "2026-12-05",
      crashes: 4,
      pageviews: 1800,
      traces: 620,
      logs: 4100,
      archivedAt: "2026-12-05T03:00:00Z",
    },
  ]);
  const parsed = JSON.parse(ndjson);
  assert.equal(parsed.projectId, "prj_team_1");
  assert.equal(parsed.logs, 4100);
});

test("processDeadLetterQueueBatch archives exhausted payloads to R2 and acks cleanly", async () => {
  const archivedKeys: string[] = [];
  let ackCount = 0;
  let retryCount = 0;

  const res = await processorsMod.processDeadLetterQueueBatch(
    "devpulse-ingest-dlq",
    [
      {
        id: "msg_dlq_1",
        body: {
          kind: "otlp_traces",
          projectId: "prj_demo",
          traces: [],
          receivedAt: "2026-12-05T00:00:00Z",
        },
        ack: () => {
          ackCount++;
        },
        retry: () => {
          retryCount++;
        },
      },
    ],
    {
      DEVPULSE_R2: {
        put: async (key: string) => {
          archivedKeys.push(key);
          return { etag: "dlq_etag" };
        },
        get: async () => null,
        head: async () => null,
        delete: async () => {},
      },
    }
  );

  assert.equal(res.archived, 1);
  assert.equal(ackCount, 1);
  assert.equal(retryCount, 0);
  assert.equal(archivedKeys.length, 1);
  assert.match(archivedKeys[0], /^dlq\/\d{4}-\d{2}-\d{2}\/devpulse-ingest-dlq\/msg_dlq_1\.json$/);
});
