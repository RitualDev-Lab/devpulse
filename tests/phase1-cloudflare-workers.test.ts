import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

process.env.TURSO_DATABASE_URL = process.env.TURSO_DATABASE_URL || "http://127.0.0.1:9";
process.env.TURSO_AUTH_TOKEN = process.env.TURSO_AUTH_TOKEN || "test-token";

const root = process.cwd();

test("wrangler.toml configures Cloudflare Workers + Static Assets with zero hardcoded infra secrets", () => {
  const toml = readFileSync(join(root, "wrangler.toml"), "utf8");

  assert.equal(toml.includes("pages_build_output_dir"), false, "Legacy Pages output dir must be removed");
  assert.equal(toml.includes('main = ".open-next/worker-custom.mjs"'), true);
  assert.equal(toml.includes("[assets]"), true);
  assert.equal(toml.includes('crons = ["0 */6 * * *"]'), true);
  assert.equal(toml.includes('binding = "DEVPULSE_R2"'), true);
  assert.equal(toml.includes('binding = "DEVPULSE_INGEST_QUEUE"'), true);
  assert.equal(toml.includes('dead_letter_queue = "devpulse-ingest-dlq"'), true);
  assert.equal(toml.includes('binding = "DEVPULSE_AE"'), true);
  assert.equal(toml.includes('class_name = "DevPulseLiveRoom"'), true);
  assert.equal(toml.includes('class_name = "DevPulseRateLimiter"'), true);
  assert.equal(toml.includes("[env.staging]"), true);
  assert.equal(toml.includes("[env.production]"), true);

  // Zero hardcoded infra URLs, zone IDs, or keys in active config lines
  const nonCommentToml = toml
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith("#"))
    .join("\n");
  assert.equal(nonCommentToml.includes("TURSO_DATABASE_URL"), false);
  assert.equal(nonCommentToml.includes("NEXT_PUBLIC_SUPABASE_URL"), false);
  assert.equal(nonCommentToml.includes("NEXT_PUBLIC_SUPABASE_ANON_KEY"), false);
  assert.equal(nonCommentToml.includes("CLOUDFLARE_ZONE_ID"), false);
  assert.equal(nonCommentToml.includes("GITHUB_CLIENT_ID"), false);

  assert.equal(existsSync(join(root, "scripts/prepare-pages.js")), false);
  assert.equal(existsSync(join(root, "scripts/prepare-worker.js")), true);
  assert.equal(existsSync(join(root, ".github/workflows/deploy-pages.yml")), false);
  assert.equal(existsSync(join(root, ".github/workflows/deploy-workers.yml")), true);
});

test("Cloudflare env helper writes Analytics Engine points and broadcasts to LiveRoom DO", async () => {
  const {
    getCloudflareEnv,
    writeAnalyticsEnginePoint,
    broadcastToLiveRoom,
  } = await import("../src/lib/cloudflare/env");

  const recordedPoints: unknown[] = [];
  const broadcasts: Array<{ url: string; body: string }> = [];
  const cfSym = Symbol.for("__cloudflare-context__");
  const prev = (globalThis as Record<symbol, unknown>)[cfSym];

  (globalThis as Record<symbol, unknown>)[cfSym] = {
    env: {
      DEVPULSE_AE: {
        writeDataPoint(evt: unknown) {
          recordedPoints.push(evt);
        },
      },
      DEVPULSE_LIVE_ROOM: {
        idFromName(name: string) {
          return { toString: () => `do_${name}` };
        },
        get() {
          return {
            async fetch(input: RequestInfo | URL, init?: RequestInit) {
              broadcasts.push({ url: String(input), body: String(init?.body || "") });
              return new Response(JSON.stringify({ ok: true, delivered: 1 }), { status: 200 });
            },
          };
        },
      },
    },
  };

  try {
    assert.ok(getCloudflareEnv());
    const wrote = writeAnalyticsEnginePoint({
      projectId: "prj_123",
      kind: "crash",
      dimension1: "node",
      dimension2: "production",
      dimension3: "US",
      count: 1,
      metric1: 512,
      metric2: 3,
    });
    assert.equal(wrote, true);
    assert.equal(recordedPoints.length, 1);

    const sent = await broadcastToLiveRoom("prj_123", {
      type: "crash",
      channel: "crashes",
      data: { id: "err_1", errorName: "TypeError" },
    });
    assert.equal(sent, true);
    assert.equal(broadcasts.length, 1);
    assert.equal(broadcasts[0].url, "https://live-room.internal/broadcast");
    assert.equal(JSON.parse(broadcasts[0].body).data.id, "err_1");
  } finally {
    if (prev === undefined) {
      delete (globalThis as Record<symbol, unknown>)[cfSym];
    } else {
      (globalThis as Record<symbol, unknown>)[cfSym] = prev;
    }
  }
});

test("Native R2 binding reads, writes, heads, and deletes without AWS SigV4 credentials", async () => {
  const {
    getHostedR2Credentials,
    putR2Object,
    getR2ObjectText,
    headR2Bucket,
    deleteR2Object,
  } = await import("../src/lib/storage/r2");

  const store = new Map<string, string>();
  const cfSym = Symbol.for("__cloudflare-context__");
  const prev = (globalThis as Record<symbol, unknown>)[cfSym];

  (globalThis as Record<symbol, unknown>)[cfSym] = {
    env: {
      DEVPULSE_R2: {
        async put(key: string, val: string) {
          store.set(key, val);
          return { etag: "etag_1" };
        },
        async get(key: string) {
          const v = store.get(key);
          return v === undefined ? null : { text: async () => v, arrayBuffer: async () => new ArrayBuffer(0) };
        },
        async head(key: string) {
          return store.has(key) ? { size: store.get(key)!.length } : null;
        },
        async delete(keys: string | string[]) {
          for (const k of Array.isArray(keys) ? keys : [keys]) store.delete(k);
        },
      },
    },
  };

  try {
    const creds = getHostedR2Credentials();
    assert.ok(creds);
    assert.equal(creds.useNativeBinding, true);
    assert.equal(await headR2Bucket(creds), true);

    const put = await putR2Object(creds, "/free/u1/p1/crashes/err_1.log", "stacktrace-body");
    assert.equal(put.ok, true);
    assert.equal(put.etag, "etag_1");

    const text = await getR2ObjectText(creds, "free/u1/p1/crashes/err_1.log");
    assert.equal(text, "stacktrace-body");

    assert.equal(await deleteR2Object(creds, "free/u1/p1/crashes/err_1.log"), true);
    assert.equal(await getR2ObjectText(creds, "free/u1/p1/crashes/err_1.log"), null);
  } finally {
    if (prev === undefined) {
      delete (globalThis as Record<symbol, unknown>)[cfSym];
    } else {
      (globalThis as Record<symbol, unknown>)[cfSym] = prev;
    }
  }
});

test("DevPulseRateLimiter Durable Object enforces window limits and cleans expired state on alarm", async () => {
  const { DevPulseRateLimiter } = await import("../src/cloudflare/durable-objects");
  const storageMap = new Map<string, unknown>();
  let alarmAt: number | null = null;

  const limiter = new DevPulseRateLimiter({
    storage: {
      async get<T>(key: string) {
        return storageMap.get(key) as T | undefined;
      },
      async put<T>(key: string, val: T) {
        storageMap.set(key, val);
      },
      async delete(key: string | string[]) {
        for (const k of Array.isArray(key) ? key : [key]) storageMap.delete(k);
        return true;
      },
      async setAlarm(ts: number) {
        alarmAt = ts;
      },
    },
  });

  const makeReq = () =>
    new Request("https://rate-limiter.internal/check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ limit: 2, windowSeconds: 60 }),
    });

  const r1 = (await (await limiter.fetch(makeReq())).json()) as { allowed: boolean; remaining: number };
  const r2 = (await (await limiter.fetch(makeReq())).json()) as { allowed: boolean; remaining: number };
  const r3 = (await (await limiter.fetch(makeReq())).json()) as { allowed: boolean; remaining: number };

  assert.equal(r1.allowed, true);
  assert.equal(r1.remaining, 1);
  assert.equal(r2.allowed, true);
  assert.equal(r2.remaining, 0);
  assert.equal(r3.allowed, false);
  assert.equal(r3.remaining, 0);
  assert.ok(alarmAt && alarmAt > Date.now());
});

test("DevPulseLiveRoom Durable Object broadcasts channel-scoped frames to WebSockets", async () => {
  const { DevPulseLiveRoom } = await import("../src/cloudflare/durable-objects");
  const sentCrashes: string[] = [];
  const sentAll: string[] = [];

  const room = new DevPulseLiveRoom({
    storage: {
      async get() {
        return undefined;
      },
      async put() {},
      async delete() {
        return true;
      },
      async setAlarm() {},
    },
    getWebSockets(tag?: string) {
      if (tag === "crashes") {
        return [{ send: (d: string) => sentCrashes.push(d), close: () => {} }];
      }
      if (tag === "all") {
        return [{ send: (d: string) => sentAll.push(d), close: () => {} }];
      }
      return [];
    },
  });

  const res = await room.fetch(
    new Request("https://live-room.internal/broadcast", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "crash",
        channel: "crashes",
        data: { id: "err_ws_1", errorName: "RangeError" },
      }),
    })
  );
  const body = (await res.json()) as { ok: boolean; delivered: number };
  assert.equal(body.ok, true);
  assert.equal(body.delivered, 2);
  assert.equal(sentCrashes.length, 1);
  assert.equal(sentAll.length, 1);
  assert.equal(JSON.parse(sentCrashes[0]).data.id, "err_ws_1");
});
