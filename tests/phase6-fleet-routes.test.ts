import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { startLocalIngestHarness, type LocalIngestHarness } from "./helpers/local-ingest-harness";

let harness: LocalIngestHarness;
let enrollPost: (req: NextRequest) => Promise<Response>;
let devicesGet: (req: NextRequest) => Promise<Response>;
let resolveOrgPiiEnforcement: (orgId: string | null | undefined) => Promise<boolean>;
let isOrgPiiLocked: (orgId: string | null | undefined) => Promise<boolean>;
let syncAutoSyncGithubOrgs: typeof import("../src/lib/fleet/org-auto-sync").syncAutoSyncGithubOrgs;
let hashApiKey: (rawKey: string) => Promise<string>;

function makeDynamicToken(prefix: string): string {
  return `${prefix}${crypto.randomBytes(16).toString("hex")}`;
}

before(async () => {
  process.env.AUDIT_CHAIN_KEY = "k".repeat(40);
  harness = await startLocalIngestHarness();

  const [enrollMod, devicesMod, orgPolicyMod, orgSyncMod, apiKeysMod] = await Promise.all([
    import("../src/app/api/v1/fleet/enroll/route"),
    import("../src/app/api/v1/fleet/devices/route"),
    import("../src/lib/security/org-policy"),
    import("../src/lib/fleet/org-auto-sync"),
    import("../src/lib/security/api-keys"),
  ]);

  enrollPost = enrollMod.POST;
  devicesGet = devicesMod.GET;
  resolveOrgPiiEnforcement = orgPolicyMod.resolveOrgPiiEnforcement;
  isOrgPiiLocked = orgPolicyMod.isOrgPiiLocked;
  syncAutoSyncGithubOrgs = orgSyncMod.syncAutoSyncGithubOrgs;
  hashApiKey = apiKeysMod.hashApiKey;
});

after(async () => {
  if (harness) {
    await harness.close();
  }
});

test("POST /api/v1/fleet/enroll route handler mints machine key, writes audit log, and blocks revoked laptops", async () => {
  const now = new Date().toISOString();
  const orgId = "org_route_e2e";
  const projId = harness.projectId;
  const rawEnroll = makeDynamicToken("dp_enroll_");
  const enrollHash = await hashApiKey(rawEnroll);

  await harness.dbClient.execute({
    sql: `INSERT INTO organizations (id, name, slug, owner_user_id, created_at) VALUES (?, ?, ?, ?, ?)`,
    args: [orgId, "Route E2E Org", "route-e2e-org", "usr_phase3_e2e", now],
  });
  await harness.dbClient.execute({
    sql: `UPDATE projects SET organization_id = ? WHERE id = ?`,
    args: [orgId, projId],
  });
  await harness.dbClient.execute({
    sql: `INSERT INTO org_policies (organization_id, enforce_pii_scrubbing, approved_preset, approved_modules_json, auto_sync_github_org, github_org_login, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    args: [orgId, 1, "mcp", JSON.stringify(["overview", "mcp", "security"]), 1, "RitualDev-TestOrg", now],
  });
  await harness.dbClient.execute({
    sql: `INSERT INTO fleet_enrollment_tokens (id, organization_id, project_id, created_by_user_id, label, token_prefix, token_hash, max_devices, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      "fen_route_1",
      orgId,
      projId,
      "usr_phase3_e2e",
      "Route Test Fleet",
      rawEnroll.slice(0, 14) + "...",
      enrollHash,
      50,
      "active",
      now,
    ],
  });

  // 1. Verify route handler rejects invalid tokens
  const badRes = await enrollPost(
    new NextRequest("http://127.0.0.1/api/v1/fleet/enroll", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgEnrollmentToken: "invalid_token", hostname: "bad-host" }),
    })
  );
  assert.equal(badRes.status, 401);

  // 2. Verify valid machine enrollment creates device + telemetry_key + audit log
  const okRes = await enrollPost(
    new NextRequest("http://127.0.0.1/api/v1/fleet/enroll", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orgEnrollmentToken: rawEnroll,
        hostname: "dev-laptop-09.internal",
        osPlatform: "linux",
        osVersion: "6.8.0",
        arch: "x64",
        cliVersion: "1.0.2",
        username: "k.patel",
      }),
    })
  );
  assert.equal(okRes.status, 200);
  const okJson = await okRes.json();
  assert.equal(okJson.enrolled, true);
  assert.equal(okJson.organizationId, orgId);
  assert.equal(typeof okJson.machineApiKey, "string");
  assert.ok(okJson.machineApiKey.startsWith("dp_live_"));
  assert.equal(okJson.policy.enforcePiiScrubbing, true);
  assert.equal(okJson.policy.approvedPreset, "mcp");

  // 3. Verify GET /api/v1/fleet/devices requires authenticated user (fail closed 401)
  const unauthDevicesRes = await devicesGet(
    new NextRequest(`http://127.0.0.1/api/v1/fleet/devices?organizationId=${orgId}`, { method: "GET" })
  );
  assert.equal(unauthDevicesRes.status, 401);

  // 4. Mark device revoked and confirm subsequent enroll attempt gets 403 + audit_logs denied record
  await harness.dbClient.execute({
    sql: `UPDATE fleet_devices SET status = 'revoked', revoked_at = ? WHERE id = ?`,
    args: [now, okJson.deviceId],
  });
  const deniedRes = await enrollPost(
    new NextRequest("http://127.0.0.1/api/v1/fleet/enroll", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orgEnrollmentToken: rawEnroll,
        hostname: "dev-laptop-09.internal",
        osPlatform: "linux",
      }),
    })
  );
  assert.equal(deniedRes.status, 403);

  const auditRs = await harness.dbClient.execute({
    sql: `SELECT action, status FROM audit_logs WHERE organization_id = ? ORDER BY seq ASC`,
    args: [orgId],
  });
  const actions = auditRs.rows.map((r) => `${String(r.action)}:${String(r.status)}`);
  assert.ok(actions.includes("fleet.device_enrolled:success"));
  assert.ok(actions.includes("fleet.device_enroll_denied:denied"));
});

test("org_policies PII scrubbing scrubs Sentry envelope events at ingest and locks PII unmasking", async () => {
  const orgId = "org_route_e2e";
  assert.equal(await resolveOrgPiiEnforcement(orgId), true);
  assert.equal(await isOrgPiiLocked(orgId), true);

  const eventId = crypto.randomUUID().replace(/-/g, "");
  const headerJson = JSON.stringify({ event_id: eventId, sent_at: new Date().toISOString() });
  const itemHeaderJson = JSON.stringify({ type: "event" });
  const payloadJson = JSON.stringify({
    event_id: eventId,
    level: "error",
    platform: "javascript",
    exception: {
      values: [
        {
          type: "AuthFailure",
          value: "Token rejected for alice@secret-corp.example authorization=secret123token",
        },
      ],
    },
  });
  const envelopeBody = `${headerJson}\n${itemHeaderJson}\n${payloadJson}\n`;

  const res = await fetch(`${harness.baseUrl}/api/v1/sentry/${harness.projectId}/envelope`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-sentry-envelope",
      "X-Sentry-Auth": `Sentry sentry_version=7, sentry_key=${harness.apiKey}`,
    },
    body: envelopeBody,
  });
  assert.equal(res.status, 200);
  const resJson = await res.json();
  assert.equal(resJson.ingested, 1);

  const stored = await harness.dbClient.execute({
    sql: `SELECT message FROM error_events WHERE id = ?`,
    args: [`sen_${eventId.slice(0, 20)}`],
  });
  assert.equal(stored.rows.length, 1);
  const storedMsg = String(stored.rows[0].message);
  assert.ok(!storedMsg.includes("alice@secret-corp.example"));
  assert.ok(!storedMsg.includes("secret123token"));
  assert.ok(storedMsg.includes("[REDACTED_EMAIL]"));
});

test("syncAutoSyncGithubOrgs discovers new repositories under enabled org policies and imports them with org preset", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith("https://api.github.com/orgs/RitualDev-TestOrg/repos")) {
      return new Response(
        JSON.stringify([{ full_name: "RitualDev-TestOrg/edge-service", archived: false }]),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.startsWith("https://api.github.com/repos/RitualDev-TestOrg/edge-service/contents/")) {
      return new Response("Not found", { status: 404 });
    }
    if (url.startsWith("https://api.github.com/repos/RitualDev-TestOrg/edge-service")) {
      return new Response(
        JSON.stringify({
          name: "edge-service",
          full_name: "RitualDev-TestOrg/edge-service",
          description: "Auto-synced edge service",
          default_branch: "main",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  try {
    const summary = await syncAutoSyncGithubOrgs({ limitPerOrg: 5 });
    assert.equal(summary.orgsChecked, 1);
    assert.equal(summary.projectsImported, 1);
    assert.deepEqual(summary.importedRepos, ["RitualDev-TestOrg/edge-service"]);

    const imported = await harness.dbClient.execute({
      sql: `SELECT organization_id, stack_preset, github_repo FROM projects WHERE github_repo = ?`,
      args: ["RitualDev-TestOrg/edge-service"],
    });
    assert.equal(imported.rows.length, 1);
    assert.equal(imported.rows[0].organization_id, "org_route_e2e");
    assert.equal(imported.rows[0].stack_preset, "mcp");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("executeReadOnlyTenantSql routes postgres_rls tenants through SET LOCAL app.current_org_id", async () => {
  const { translateQMarksToPgParams, executeReadOnlyTenantSql, clearTenantDatabaseCache } = await import(
    "../src/lib/db/tenant-router"
  );
  assert.equal(
    translateQMarksToPgParams("SELECT id FROM error_events WHERE project_id = ? AND status = ? AND note = '?' LIMIT 10"),
    "SELECT id FROM error_events WHERE project_id = $1 AND status = $2 AND note = '?' LIMIT 10"
  );

  const now = new Date().toISOString();
  const orgId = "org_route_e2e";
  await harness.dbClient.execute({
    sql: `INSERT INTO tenant_databases (id, organization_id, isolation_mode, status, created_at, updated_at)
          VALUES (?, ?, 'postgres_rls', 'active', ?, ?)
          ON CONFLICT(organization_id) DO UPDATE SET isolation_mode = 'postgres_rls'`,
    args: [`tdb_${orgId}`, orgId, now, now],
  });
  clearTenantDatabaseCache(orgId);

  const executed: Array<{ sql: string; params?: unknown[] }> = [];
  const mockPool = {
    async connect() {
      return {
        async query(sql: string, params?: unknown[]) {
          executed.push({ sql, params });
          if (sql.includes("FROM error_events")) {
            return { rows: [{ id: "err_pg_rls_1", project_id: harness.projectId }] };
          }
          return { rows: [] };
        },
        release() {},
      };
    },
    async query() {
      return { rows: [] };
    },
  };

  const result = await executeReadOnlyTenantSql({
    organizationId: orgId,
    projectId: harness.projectId,
    parameterizedSql: "SELECT id, project_id FROM error_events WHERE project_id = ? LIMIT 10",
    args: [harness.projectId],
    pgPoolOverride: mockPool,
  });

  assert.equal(result.isolationMode, "postgres_rls");
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].id, "err_pg_rls_1");
  assert.ok(executed.some((e) => e.sql.includes("set_config('app.current_org_id', $1, true)") && e.params?.[0] === orgId));
  assert.ok(executed.some((e) => e.sql.includes("WHERE project_id = $1")));
});
