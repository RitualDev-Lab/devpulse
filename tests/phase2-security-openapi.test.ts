import test, { afterEach, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { resolveSafeGatewayTargetUrl } from "../src/lib/security/gateway-target";
import { canKeySatisfyCapability, normalizeApiKeyScope } from "../src/lib/security/key-scopes";
import { scrubTelemetryText } from "../src/lib/security/ingest-scrub";
import { DevPulseRateLimiter } from "../src/cloudflare/durable-objects";
import { generateOpenApiDocument } from "../src/lib/openapi/generator";

type RateLimitModule = typeof import("../src/lib/security/rate-limit");
let rateLimitMod: RateLimitModule;

before(async () => {
  process.env.TURSO_DATABASE_URL = process.env.TURSO_DATABASE_URL || "http://127.0.0.1:9";
  process.env.TURSO_AUTH_TOKEN = process.env.TURSO_AUTH_TOKEN || "test-token";
  rateLimitMod = await import("../src/lib/security/rate-limit");
});

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.TURNSTILE_SECRET_KEY;
});

test("resolveSafeGatewayTargetUrl enforces segment encoding and HTTPS registry hosts", () => {
  const safeProject = {
    slug: "ritual-core",
    npmPackage: "@ritualdev-lab/devpulse-js",
    pypiPackage: "devpulse-py",
    rustCrate: "devpulse-rs",
    goModule: "github.com/ritualdev-lab/devpulse-go",
    dockerImage: "ghcr.io/ritualdev-lab",
    githubRepo: "RitualDev-Lab/devpulse",
  };

  assert.equal(
    resolveSafeGatewayTargetUrl(safeProject, "go", "https://devpulse.ritualdev.in"),
    "https://pkg.go.dev/github.com/ritualdev-lab/devpulse-go"
  );
  assert.equal(
    resolveSafeGatewayTargetUrl(safeProject, "docker", "https://devpulse.ritualdev.in"),
    "https://hub.docker.com/r/ghcr.io/ritualdev-lab"
  );
  assert.equal(
    resolveSafeGatewayTargetUrl(safeProject, "github", "https://devpulse.ritualdev.in"),
    "https://github.com/RitualDev-Lab/devpulse"
  );
  assert.equal(
    resolveSafeGatewayTargetUrl(safeProject, "npm", "https://devpulse.ritualdev.in"),
    "https://www.npmjs.com/package/@ritualdev-lab/devpulse-js"
  );

  // Path traversal, credential smuggling, query/fragment injection fall back to safe project portal
  const maliciousProject = {
    slug: "ritual-core",
    goModule: "evil.com/../../redirect?to=https://evil.example",
    dockerImage: "evil.com@attacker.example/foo",
    githubRepo: "owner/repo/../../../evil?foo=1",
    npmPackage: "@scope/../../bad",
  };
  for (const target of ["go", "docker", "github", "npm"]) {
    assert.equal(
      resolveSafeGatewayTargetUrl(maliciousProject, target, "https://devpulse.ritualdev.in"),
      "https://devpulse.ritualdev.in/portal/ritual-core"
    );
  }
});

test("ingestion Bearer keys default to write-only scope and are rejected on read/export/defense", () => {
  assert.equal(normalizeApiKeyScope(null, "dp_live_abc123456"), "ingest_only");
  assert.equal(normalizeApiKeyScope(null, "dp_pub_abc123456"), "ingest_only");
  assert.equal(normalizeApiKeyScope(null, "dp_rw_abc123456"), "read_write");
  assert.equal(normalizeApiKeyScope(null, "dp_def_abc123456"), "defense_write");

  assert.equal(canKeySatisfyCapability("ingest_only", "ingest"), true);
  assert.equal(canKeySatisfyCapability("ingest_only", "read"), false);
  assert.equal(canKeySatisfyCapability("ingest_only", "defense_write"), false);
  assert.equal(canKeySatisfyCapability("ingest_only", "explore"), false);
  assert.equal(canKeySatisfyCapability("ingest_only", "privacy_export"), false);
  assert.equal(canKeySatisfyCapability("read_write", "explore"), false);
  assert.equal(canKeySatisfyCapability("read_write", "privacy_export"), false);
  assert.equal(canKeySatisfyCapability("defense_write", "defense_write"), true);

  for (const rel of [
    "src/app/api/v1/explore/route.ts",
    "src/app/api/v1/defense/route.ts",
    "src/app/api/v1/privacy/export/route.ts",
    "src/app/api/v1/export/route.ts",
  ]) {
    const content = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
    assert.match(content, /extractRequestApiKey|verifyScopedTelemetryApiKey/);
  }
});

test("resolveShardedRateLimitKey shards hot ingest keys and preserves single global quotas", () => {
  const hot = rateLimitMod.resolveShardedRateLimitKey({
    key: "event:abc123",
    limit: 800,
    shardSeed: "203.0.113.10",
  });
  assert.equal(hot.shardCount, 8);
  assert.equal(hot.shardLimit, 100);
  assert.match(hot.shardKey, /^event:abc123#s[0-7]$/);

  const exactDaily = rateLimitMod.resolveShardedRateLimitKey({
    key: "report_daily:ritual-core",
    limit: 250,
    shards: 1,
  });
  assert.equal(exactDaily.shardCount, 1);
  assert.equal(exactDaily.shardLimit, 250);
  assert.equal(exactDaily.shardKey, "report_daily:ritual-core");
});

test("DevPulseRateLimiter isolates counters by key and limits setAlarm writes per window", async () => {
  const store = new Map<string, unknown>();
  let alarmCalls = 0;
  const limiter = new DevPulseRateLimiter({
    storage: {
      get: async <T>(k: string) => store.get(k) as T | undefined,
      put: async (k: string, v: unknown) => {
        store.set(k, v);
      },
      delete: async (k: string | string[]) => {
        if (Array.isArray(k)) return k.filter((key) => store.delete(key)).length;
        return store.delete(k);
      },
      setAlarm: async () => {
        alarmCalls++;
      },
    },
  });

  for (let i = 0; i < 3; i++) {
    const res = await limiter.fetch(
      new Request("https://rl.internal/check", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: "event:abc#s2", limit: 2, windowSeconds: 60 }),
      })
    );
    const data = (await res.json()) as { allowed: boolean };
    assert.equal(data.allowed, i < 2);
  }
  assert.equal(alarmCalls, 1);
});

test("Turnstile verification binds remoteip and strict mode rejects missing IP", async () => {
  process.env.TURNSTILE_SECRET_KEY = "secret";
  let capturedBody = "";
  globalThis.fetch = (async (_url, init) => {
    capturedBody = String(init?.body || "");
    return new Response(JSON.stringify({ success: true }), {
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;

  const ok = await rateLimitMod.verifyTurnstileToken("tok_valid", "198.51.100.42", {
    requireRemoteIp: true,
  });
  assert.equal(ok.ok, true);
  assert.match(capturedBody, /remoteip=198\.51\.100\.42/);

  const missingIp = await rateLimitMod.verifyTurnstileToken("tok_valid", "unknown", {
    requireRemoteIp: true,
  });
  assert.equal(missingIp.ok, false);
});

test("scrubTelemetryText redacts PEM keys, URL credentials, and DevPulse scoped keys in linear time", () => {
  const sample =
    "https://admin:s3cretPass@db.internal/x Bearer dp_live_abc123456789 dp_rw_xyz123456789 -----BEGIN PRIVATE KEY-----\nMIIE...\n-----END PRIVATE KEY-----";
  const cleaned = scrubTelemetryText(sample);
  assert.equal(cleaned.includes("s3cretPass"), false);
  assert.equal(cleaned.includes("dp_live_abc123456789"), false);
  assert.equal(cleaned.includes("dp_rw_xyz123456789"), false);
  assert.equal(cleaned.includes("MIIE"), false);

  const adversarialPem = "-----BEGIN PRIVATE KEY-----".repeat(5000);
  const start = Date.now();
  const res = scrubTelemetryText(adversarialPem);
  assert.equal(res, adversarialPem);
  assert.ok(Date.now() - start < 200);
});

test("generated OpenAPI 3.1.0 contract matches public/openapi.json with all routes & securitySchemes", () => {
  const repoRoot = process.cwd();
  const doc = generateOpenApiDocument(repoRoot);
  const disk = JSON.parse(
    fs.readFileSync(path.join(repoRoot, "public/openapi.json"), "utf8")
  ) as typeof doc;

  assert.equal(doc.openapi, "3.1.0");
  assert.deepEqual(disk, doc);

  assert.ok(doc.components.securitySchemes.BearerWriteOnlyKey);
  assert.ok(doc.components.securitySchemes.SessionCookie);
  assert.ok(doc.components.securitySchemes.AdminApiKey);

  const requiredPaths = [
    "/api/v1/ingest/otlp/traces",
    "/api/v1/loki/api/v1/push",
    "/api/v1/mcp",
    "/api/v1/flags",
    "/api/v1/flags/evaluate",
    "/api/v1/slo",
    "/api/v1/releases/gate",
    "/api/v1/traces/{traceId}",
    "/api/v1/explore",
    "/api/v1/gateway/{slug}",
    "/api/v1/defense",
    "/api/v1/privacy/export",
    "/api/v1/report",
    "/api/healthz",
    "/api/readyz",
    "/api/metrics",
    "/api/badge/{type}/{slug}",
    "/api/badge/{type}/{slug}.svg",
    "/api/v1/badge/{type}/{slug}.svg",
  ];
  for (const p of requiredPaths) {
    assert.ok(doc.paths[p], `Missing required OpenAPI path: ${p}`);
  }
});
