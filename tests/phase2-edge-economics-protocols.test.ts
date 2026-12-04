import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DevPulseLiveRoom, DevPulseRateLimiter } from "../src/cloudflare/durable-objects";
import { handleFastPathPreRouter, handleScheduledCron } from "../src/cloudflare/worker-extensions";
import { aggregateAnalyticsEnginePoints, writeAnalyticsEngineBatch } from "../src/lib/cloudflare/env";
import {
  extractEventPayloadFromNdjson,
  getR2ObjectText,
  gunzipToUtf8,
  gzipCompressUtf8,
  parseCompactedR2Pointer,
  putR2Object,
} from "../src/lib/storage/r2";
import { isValidProjectR2ObjectKey } from "../src/lib/security/ssrf";
import {
  decodeLokiPushProtobuf,
  decompressSnappyBlock,
  LokiBinaryLimitError,
  parseLokiLabelString,
} from "../src/lib/logs/loki-protobuf";
import { parseLokiOrStructuredLogs } from "../src/lib/logs/loki-parser";
import { parseOtlpTracePayload } from "../src/lib/traces/otlp-parser";
import { buildFixSuggestionUrl, buildProjectSbomReport } from "../src/lib/security/sbom";
import { readBoundedRequestBytes } from "../src/lib/validation/event-ingest";

function encodeVarint(n: number | bigint): number[] {
  let v = typeof n === "bigint" ? n : BigInt(n);
  const out: number[] = [];
  const mask7f = BigInt(0x7f);
  const bit80 = BigInt(0x80);
  const seven = BigInt(7);
  while (v > mask7f) {
    out.push(Number((v & mask7f) | bit80));
    v >>= seven;
  }
  out.push(Number(v));
  return out;
}

function encodeBytesField(fieldNo: number, bytes: Uint8Array): Uint8Array {
  const tag = encodeVarint((fieldNo << 3) | 2);
  const len = encodeVarint(bytes.length);
  const out = new Uint8Array(tag.length + len.length + bytes.length);
  out.set(tag, 0);
  out.set(len, tag.length);
  out.set(bytes, tag.length + len.length);
  return out;
}

function encodeSnappyUncompressed(payload: Uint8Array): Uint8Array {
  const lenBytes = encodeVarint(payload.length);
  const out: number[] = [...lenBytes];
  let offset = 0;
  while (offset < payload.length) {
    const chunkLen = Math.min(60, payload.length - offset);
    out.push((chunkLen - 1) << 2);
    for (let i = 0; i < chunkLen; i++) {
      out.push(payload[offset + i]);
    }
    offset += chunkLen;
  }
  return new Uint8Array(out);
}

test("DevPulseLiveRoom registers WebSocket auto-response ping/pong & handles broadcasts", async () => {
  const calls: Array<{ req?: string; res?: string }> = [];
  const sent: string[] = [];
  const prevPair = (globalThis as Record<string, unknown>).WebSocketRequestResponsePair;
  (globalThis as Record<string, unknown>).WebSocketRequestResponsePair = class MockPair {
    constructor(public req: string, public res: string) {}
  };

  try {
    const mockWs = {
      send: (d: string) => sent.push(d),
      close: () => {},
    };
    const room = new DevPulseLiveRoom({
      storage: {
        get: async () => undefined,
        put: async () => {},
        delete: async () => true,
        setAlarm: async () => {},
      },
      acceptWebSocket: () => {},
      getWebSockets: () => [mockWs],
      setWebSocketAutoResponse(pair: unknown) {
        calls.push(pair as { req?: string; res?: string });
      },
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].req, "ping");
    assert.equal(calls[0].res, "pong");

    await room.webSocketMessage(mockWs, "ping");
    assert.equal(sent.length, 1);
    assert.match(sent[0], /"pong"/);

    const broadcastRes = await room.fetch(
      new Request("https://room.internal/broadcast", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: "crash", channel: "crashes", data: { id: "err_1" } }),
      })
    );
    assert.equal(broadcastRes.status, 200);
    const limiter = new DevPulseRateLimiter({
      storage: {
        get: async () => undefined,
        put: async () => {},
        delete: async () => true,
        setAlarm: async () => {},
      },
    });
    const rlRes = await limiter.fetch(
      new Request("https://rl.internal/check", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ limit: 10, windowSeconds: 60 }),
      })
    );
    assert.equal(rlRes.status, 200);
  } finally {
    if (prevPair === undefined) delete (globalThis as Record<string, unknown>).WebSocketRequestResponsePair;
    else (globalThis as Record<string, unknown>).WebSocketRequestResponsePair = prevPair;
  }
});

test("R2 compacted NDJSON.gz chunks round-trip single event payloads and satisfy R2 object key guard", async () => {
  const payload1 = "Error: Database pool exhausted\n" + "at query (db.ts:44)\n".repeat(200);
  const payload2 = "TypeError: Cannot read properties of undefined\n" + "at handler (api.ts:91)\n".repeat(150);

  const ndjson = [
    JSON.stringify({ eventId: "err_batch_1", payload: payload1 }),
    JSON.stringify({ eventId: "err_batch_2", payload: payload2 }),
  ].join("\n");

  const { bytes, gzipped } = await gzipCompressUtf8(ndjson);
  assert.equal(gzipped, true);
  assert.ok(bytes.byteLength < Buffer.byteLength(ndjson, "utf8"));

  const decoded = await gunzipToUtf8(bytes);
  assert.equal(extractEventPayloadFromNdjson(decoded, "err_batch_1"), payload1);
  assert.equal(extractEventPayloadFromNdjson(decoded, "err_batch_2"), payload2);
  assert.equal(extractEventPayloadFromNdjson(decoded, "missing_id"), null);

  const compactedPointer = "free/usr_abc/prj_xyz/crashes/batch_123456.ndjson.gz/ev/err_batch_2";
  assert.equal(isValidProjectR2ObjectKey(compactedPointer, "prj_xyz", "usr_abc"), true);
  assert.deepEqual(parseCompactedR2Pointer(compactedPointer), {
    baseKey: "free/usr_abc/prj_xyz/crashes/batch_123456.ndjson.gz",
    isGzip: true,
    eventId: "err_batch_2",
  });

  // Exercise putR2Object + getR2ObjectText against native R2 binding with compacted .ndjson.gz chunk
  const bucketStore = new Map<string, Uint8Array | string>();
  const mockCreds = {
    endpoint: "https://account.r2.cloudflarestorage.com",
    bucketName: "devpulse-storage",
    accessKeyId: "",
    secretAccessKey: "",
    useNativeBinding: true,
    nativeBucket: {
      async put(key: string, val: string | ArrayBuffer | ArrayBufferView | ReadableStream | null) {
        bucketStore.set(key, val as Uint8Array | string);
        return { etag: "etag_1" };
      },
      async get(key: string) {
        const stored = bucketStore.get(key);
        if (!stored) return null;
        return {
          text: async () =>
            typeof stored === "string" ? stored : new TextDecoder().decode(stored),
          arrayBuffer: async () => {
            if (typeof stored === "string") return new TextEncoder().encode(stored).buffer;
            return new Uint8Array(stored).buffer;
          },
        };
      },
      async head() {
        return null;
      },
      async delete() {},
    },
  };

  const chunkKey = "free/usr_abc/prj_xyz/crashes/batch_123456.ndjson.gz";
  const putRes = await putR2Object(mockCreds, chunkKey, bytes, "application/x-ndjson");
  assert.equal(putRes.ok, true);
  assert.equal(await getR2ObjectText(mockCreds, compactedPointer), payload2);
  assert.equal(await getR2ObjectText(mockCreds, "free/usr_abc/prj_xyz/crashes/missing.log"), null);
});

test("Loki Snappy Protobuf decoder preserves 19-digit BigInt nanoseconds and rejects bombs", () => {
  // Construct Timestamp { seconds: 1796370000, nanos: 123456789 } -> 1796370000123456789ns
  const secTag = encodeVarint((1 << 3) | 0);
  const secVal = encodeVarint(BigInt(1796370000));
  const nanoTag = encodeVarint((2 << 3) | 0);
  const nanoVal = encodeVarint(BigInt(123456789));
  const tsBytes = new Uint8Array([...secTag, ...secVal, ...nanoTag, ...nanoVal]);

  const entryTs = encodeBytesField(1, tsBytes);
  const entryLine = encodeBytesField(2, new TextEncoder().encode("panic: worker pool closed"));
  const entryBytes = new Uint8Array([...entryTs, ...entryLine]);

  const streamLabels = encodeBytesField(1, new TextEncoder().encode('{service="checkout", level="fatal"}'));
  const streamEntry = encodeBytesField(2, entryBytes);
  const streamBytes = new Uint8Array([...streamLabels, ...streamEntry]);
  const pushReqBytes = encodeBytesField(1, streamBytes);

  const snappyPayload = encodeSnappyUncompressed(pushReqBytes);
  const decoded = decodeLokiPushProtobuf(snappyPayload, { snappy: true });

  assert.equal(decoded.streams.length, 1);
  assert.equal(decoded.streams[0].stream.service, "checkout");
  assert.equal(decoded.streams[0].values[0][0], "1796370000123456789");
  assert.equal(decoded.streams[0].values[0][1], "panic: worker pool closed");

  const entries = parseLokiOrStructuredLogs(decoded);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].level, "fatal");
  assert.equal(entries[0].timestampNs, "1796370000123456789");
  assert.equal(entries[0].timestampMs, 1796370000123);

  // Oversized uncompressed header bomb check (> maxDecompressedBytes)
  const fakeHugeHeader = new Uint8Array(encodeVarint(10 * 1024 * 1024));
  assert.throws(
    () => decodeLokiPushProtobuf(fakeHugeHeader, { snappy: true, maxDecompressedBytes: 1024 * 1024 }),
    (err: unknown) => err instanceof LokiBinaryLimitError
  );
});

test("Analytics Engine batch aggregation folds duplicates & caps below 250 datapoints/invocation", () => {
  const pts = Array.from({ length: 420 }, (_, i) => ({
    projectId: i % 2 === 0 ? "prj_a" : "prj_b",
    kind: "loki_log" as const,
    dimension1: `svc_${i % 260}`,
    dimension2: "info",
    dimension3: "",
    count: 1,
    metric1: 1,
  }));

  const rolled = aggregateAnalyticsEnginePoints(pts, 200);
  assert.ok(rolled.length <= 200, `Expected <= 200 points, got ${rolled.length}`);
  const totalCount = rolled.reduce((acc, p) => acc + (p.count || 0), 0);
  assert.equal(totalCount, 420);

  let emitted = 0;
  const written = writeAnalyticsEngineBatch(
    pts,
    {
      DEVPULSE_AE: {
        writeDataPoint: () => {
          emitted++;
        },
      },
    },
    200
  );
  assert.equal(written, emitted);
  assert.ok(written <= 200);
});

test("handleFastPathPreRouter, handleScheduledCron, readBoundedRequestBytes & labels work end-to-end", async () => {
  const preflight = await handleFastPathPreRouter(
    new Request("https://devpulse.ritualdev.in/api/v1/event", { method: "OPTIONS" }),
    {}
  );
  assert.ok(preflight);
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("Access-Control-Allow-Origin"), "*");

  const limited = await handleFastPathPreRouter(
    new Request("https://devpulse.ritualdev.in/api/v1/event", {
      method: "POST",
      headers: { "cf-connecting-ip": "203.0.113.9" },
      body: "{}",
    }),
    {
      CF_INGEST_RATE_LIMIT: {
        limit: async () => ({ success: false }),
      },
    }
  );
  assert.ok(limited);
  assert.equal(limited.status, 429);

  let cronUrl = "";
  await handleScheduledCron(
    { cron: "0 */6 * * *" },
    { CRON_SECRET: "cron_sec", NEXT_PUBLIC_APP_URL: "https://devpulse.ritualdev.in" },
    {},
    async (req) => {
      cronUrl = req.url;
      return new Response("ok", { status: 200 });
    }
  );
  assert.equal(cronUrl, "https://devpulse.ritualdev.in/api/cron/sync");

  const okBytes = await readBoundedRequestBytes(
    new Request("https://devpulse.ritualdev.in/api/v1/loki/api/v1/push", {
      method: "POST",
      body: new Uint8Array([1, 2, 3, 4]),
    }),
    1024
  );
  assert.equal(okBytes.ok, true);

  const tooBigBytes = await readBoundedRequestBytes(
    new Request("https://devpulse.ritualdev.in/api/v1/loki/api/v1/push", {
      method: "POST",
      body: new Uint8Array(64),
    }),
    16
  );
  assert.equal(tooBigBytes.ok, false);

  assert.deepEqual(parseLokiLabelString('{app="api", env="prod"}'), {
    app: "api",
    env: "prod",
  });

  // Exercise Snappy literal + copy-1 backreference ("abcd" repeated -> "abcdabcd")
  // uncompressedLen=8, literal(4)="abcd" [(3<<2)=12], copy-1 len=4 ((0<<2)|1=1), offset=4 (byte=4)
  const snappyCopy1 = new Uint8Array([8, 12, 97, 98, 99, 100, 1, 4]);
  assert.equal(new TextDecoder().decode(decompressSnappyBlock(snappyCopy1)), "abcdabcd");

  // Exercise Snappy copy-2 backreference ("abcd" repeated -> "abcdabcd")
  // copy-2 len=4 (((3)<<2)|2 = 14), offset=4 LE [4, 0]
  const snappyCopy2 = new Uint8Array([8, 12, 97, 98, 99, 100, 14, 4, 0]);
  assert.equal(new TextDecoder().decode(decompressSnappyBlock(snappyCopy2)), "abcdabcd");

  // Exercise badge edge-cache fallback + store via mock caches.default
  const cfSym = Symbol.for("__cloudflare-context__");
  const prevCaches = (globalThis as Record<string, unknown>).caches;
  const cacheMap = new Map<string, Response>();
  (globalThis as Record<string, unknown>).caches = {
    default: {
      async match(req: Request) {
        return cacheMap.get(req.url)?.clone();
      },
      async put(req: Request, res: Response) {
        cacheMap.set(req.url, res);
      },
    },
  };
  try {
    const badgeUrl = "https://devpulse.ritualdev.in/api/badge/health/demo";
    const r1 = await handleFastPathPreRouter(
      new Request(badgeUrl, { method: "GET" }),
      {},
      undefined,
      async () => new Response("<svg/>", { status: 200, headers: { "content-type": "image/svg+xml" } })
    );
    assert.equal(r1?.status, 200);
    const r2 = await handleFastPathPreRouter(new Request(badgeUrl, { method: "GET" }), {});
    assert.equal(r2?.status, 200);
    assert.equal(await r2?.text(), "<svg/>");
  } finally {
    if (prevCaches === undefined) delete (globalThis as Record<string, unknown>).caches;
    else (globalThis as Record<string, unknown>).caches = prevCaches;
    void cfSym;
  }
});

test("OpenNext R2 cache, Wrangler ratelimits/self-service, and pre-router config exist", () => {
  const root = process.cwd();
  const openNextCfg = fs.readFileSync(path.join(root, "open-next.config.ts"), "utf8");
  assert.match(openNextCfg, /r2IncrementalCache/);

  const wranglerToml = fs.readFileSync(path.join(root, "wrangler.toml"), "utf8");
  assert.match(wranglerToml, /NEXT_INC_CACHE_R2_BUCKET/);
  assert.match(wranglerToml, /WORKER_SELF_REFERENCE/);
  assert.match(wranglerToml, /CF_INGEST_RATE_LIMIT/);
  assert.match(wranglerToml, /\[\[ratelimits\]\]/);

  const prepWorker = fs.readFileSync(path.join(root, "scripts/prepare-worker.js"), "utf8");
  assert.match(prepWorker, /handleFastPathPreRouter/);
});

test("parseOtlpTracePayload normalizes both OTLP ExportTraceServiceRequest and simplified span batches", () => {
  const otlpTraces = parseOtlpTracePayload({
    resourceSpans: [
      {
        resource: {
          attributes: [
            { key: "service.name", value: { stringValue: "billing-api" } },
            { key: "tags", value: { arrayValue: { values: [{ stringValue: "prod" }, { intValue: 1 }] } } },
          ],
        },
        scopeSpans: [
          {
            spans: [
              {
                traceId: "tr-100",
                spanId: "sp-root",
                name: "POST /v1/checkout",
                kind: 2,
                startTimeUnixNano: "1796370000000000000",
                endTimeUnixNano: "1796370000250000000",
                status: { code: 2, message: "gateway timeout" },
                attributes: [
                  { key: "http.request.method", value: { stringValue: "POST" } },
                  { key: "http.route", value: { stringValue: "/v1/checkout" } },
                  { key: "http.response.status_code", value: { intValue: 504 } },
                  { key: "retryable", value: { boolValue: false } },
                  { key: "latency.ratio", value: { doubleValue: 1.5 } },
                ],
                events: [
                  {
                    name: "exception",
                    timeUnixNano: "1796370000100000000",
                    attributes: [{ key: "error.kind", value: { stringValue: "Timeout" } }],
                  },
                ],
              },
              {
                traceId: "tr-100",
                spanId: "sp-db",
                parentSpanId: "sp-root",
                name: "SELECT invoices",
                kind: 3,
                startTimeMs: 1796370000010,
                endTimeMs: 1796370000080,
                status: { code: 1 },
              },
              {
                traceId: "tr-100",
                spanId: "sp-mq",
                parentSpanId: "sp-root",
                name: "PUBLISH receipt",
                kind: 4,
                startTimeUnixNano: 1796370000090000000,
                endTimeUnixNano: 1796370000120000000,
                status: { code: 0 },
              },
            ],
          },
        ],
      },
    ],
  });

  assert.equal(otlpTraces.length, 1);
  assert.equal(otlpTraces[0].serviceName, "billing-api");
  assert.equal(otlpTraces[0].status, "error");
  assert.equal(otlpTraces[0].spanCount, 3);
  assert.equal(otlpTraces[0].httpMethod, "POST");
  assert.equal(otlpTraces[0].httpRoute, "/v1/checkout");
  assert.equal(otlpTraces[0].httpStatusCode, 504);

  const simpleTraces = parseOtlpTracePayload({
    traceId: "tr-200",
    serviceName: "worker-ingest",
    spans: [
      {
        spanId: "s-1",
        name: "consume-batch",
        kind: 5,
        durationMs: 42,
        status: { code: 1 },
        attributes: { "queue.size": 25 },
      },
      {
        spanId: "s-2",
        parentSpanId: "s-1",
        name: "internal-parse",
        kind: 1,
        durationMs: 5,
      },
    ],
  });

  assert.equal(simpleTraces.length, 1);
  assert.equal(simpleTraces[0].traceId, "tr-200");
  assert.equal(simpleTraces[0].status, "ok");
  assert.equal(simpleTraces[0].spanCount, 2);
});

test("buildProjectSbomReport caches OSV.dev advisory lookups across invocations", async () => {
  const prevFetch = globalThis.fetch;
  let fetchCalls = 0;

  globalThis.fetch = (async () => {
    fetchCalls++;
    return new Response(
      JSON.stringify({
        results: [
          {
            vulns: [
              {
                id: "GHSA-phase2-test-1",
                summary: "Prototype pollution in demo pkg",
                database_specific: { severity: "HIGH" },
                affected: [
                  {
                    ranges: [{ events: [{ introduced: "0" }, { fixed: "1.2.4" }] }],
                  },
                ],
              },
            ],
          },
          { vulns: [] },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  }) as typeof fetch;

  try {
    const input = {
      project: {
        npmPackage: "phase2-cached-pkg",
        pypiPackage: "phase2-clean-py",
      },
      npmStats: { latestVersion: "1.2.3", license: "MIT" },
      pypiStats: { latestVersion: "2.0.0", license: "Apache-2.0" },
    };

    const first = await buildProjectSbomReport(input);
    assert.equal(fetchCalls, 1);
    assert.equal(first.totalPackages, 2);
    assert.equal(first.totalVulnerabilities, 1);
    assert.equal(first.severityCounts.HIGH, 1);
    assert.equal(first.packages[0].vulnerabilities[0].fixedVersion, "1.2.4");

    // Second lookup within TTL hits withEdgeCache and makes zero OSV HTTP calls
    const second = await buildProjectSbomReport(input);
    assert.equal(fetchCalls, 1);
    assert.equal(second.totalVulnerabilities, 1);

    const fixUrl = buildFixSuggestionUrl({
      githubRepo: "https://github.com/RitualDev-Lab/devpulse.git",
      packageName: "phase2-cached-pkg",
      ecosystem: "npm",
      fixedVersion: "1.2.4",
      advisoryId: "GHSA-phase2-test-1",
    });
    assert.ok(fixUrl && fixUrl.includes("GHSA-phase2-test-1"));
    assert.equal(
      buildFixSuggestionUrl({ githubRepo: null, packageName: "x", ecosystem: "npm", advisoryId: "A" }),
      null
    );
  } finally {
    globalThis.fetch = prevFetch;
  }
});
