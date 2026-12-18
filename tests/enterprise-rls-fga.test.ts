import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { withTenantTx, assertValidTenantOrgId } from "../src/db/postgres-rls";
import {
  resolveEnterpriseStorageConfig,
  validateEnterpriseStorageConfig,
  EnterpriseDataPlane,
  insertClickHouseJsonEachRow,
} from "../src/db/enterprise-adapter";
import { checkOpenFgaPermission, evaluateRebacPermission } from "../src/lib/security/openfga";

test("withTenantTx sets app.current_org_id cleanly and isolates cross-tenant access", async () => {
  const executedSql: Array<{ sql: string; params?: unknown[] }> = [];
  let activeTenant: string | null = null;
  const rows = [
    { id: "p1", organization_id: "org_alpha", name: "Alpha Core" },
    { id: "p2", organization_id: "org_beta", name: "Beta Secret" },
  ];

  const mockPg = {
    async query(sql: string, params?: unknown[]) {
      executedSql.push({ sql, params });
      if (sql.includes("set_config('app.current_org_id'")) {
        activeTenant = String(params?.[0] || "");
      }
      if (sql === "COMMIT" || sql === "ROLLBACK") {
        activeTenant = null;
      }
      if (sql.includes("FROM projects")) {
        return { rows: rows.filter((r) => r.organization_id === activeTenant) };
      }
      return { rows: [] };
    },
  };

  // Negative isolation check: querying inside org_alpha must NEVER see org_beta rows
  const alphaRows = await withTenantTx(mockPg, "org_alpha", async (tx) => {
    const res = await tx.query("SELECT * FROM projects");
    return res.rows;
  });

  assert.equal(alphaRows.length, 1);
  assert.equal(alphaRows[0].organization_id, "org_alpha");
  assert.equal(
    executedSql.some((e) => e.sql.includes("set_config('app.current_org_id', $1, true)")),
    true
  );

  // Reject SQL injection / malformed org identifiers
  assert.throws(() => assertValidTenantOrgId("org_a'; DROP TABLE projects;--"));
});

test("enterprise storage adapter validates lean and scale VPC modes", () => {
  const badScale = resolveEnterpriseStorageConfig({
    DEVPULSE_STORAGE_MODE: "scale",
    POSTGRES_DATABASE_URL: "postgres://internal/devpulse",
  });
  assert.equal(validateEnterpriseStorageConfig(badScale).valid, false);

  const validScale = resolveEnterpriseStorageConfig({
    DEVPULSE_STORAGE_MODE: "scale",
    POSTGRES_DATABASE_URL: "postgres://internal/devpulse",
    CLICKHOUSE_URL: "http://clickhouse.internal:8123",
  });
  assert.equal(validateEnterpriseStorageConfig(validScale).valid, true);
});

test("OpenFGA ReBAC enforces inheritance and blocks viewer secret access", () => {
  const tuples = [
    { user: "user:alice", relation: "owner" as const, object: "organization:org_1" },
    { user: "user:bob", relation: "viewer" as const, object: "project:proj_1" },
  ];

  assert.equal(
    evaluateRebacPermission({
      tuples,
      userId: "alice",
      object: "project:proj_1",
      parentOrgObject: "organization:org_1",
      requiredRelation: "can_read_secrets",
    }),
    true
  );
  assert.equal(
    evaluateRebacPermission({
      tuples,
      userId: "bob",
      object: "project:proj_1",
      requiredRelation: "can_read",
    }),
    true
  );
  assert.equal(
    evaluateRebacPermission({
      tuples,
      userId: "bob",
      object: "project:proj_1",
      requiredRelation: "can_read_secrets",
    }),
    false
  );
});

test("EnterpriseDataPlane routes scale analytics to ClickHouse and tenant queries via PG RLS", async () => {
  const pgCalls: string[] = [];
  const mockPool = {
    async connect() {
      return {
        async query(sql: string) {
          pgCalls.push(sql);
          return { rows: [{ id: "row_pg_1" }] };
        },
        release() {},
      };
    },
    async query() {
      return { rows: [] };
    },
  };

  let requestedChUrl = "";
  const mockFetch = (async (input: string | URL | Request) => {
    requestedChUrl = String(input);
    return new Response(JSON.stringify({ data: [{ total: 42 }] }), { status: 200 });
  }) as typeof fetch;

  const plane = new EnterpriseDataPlane(
    {
      DEVPULSE_STORAGE_MODE: "scale",
      POSTGRES_DATABASE_URL: "postgres://db.internal/devpulse",
      CLICKHOUSE_URL: "http://ch.internal:8123",
    },
    mockPool,
    mockFetch,
  );

  const chRes = await plane.queryAnalytics("org_1", "SELECT count() AS total FROM events");
  assert.equal(chRes.rows[0].total, 42);
  assert.ok(requestedChUrl.includes("param_org_id=org_1"));

  const pgRes = await plane.queryTenantPostgres("org_1", "SELECT * FROM projects");
  assert.equal(pgRes.rows[0].id, "row_pg_1");
  assert.ok(pgCalls.some((s) => s.includes("set_config('app.current_org_id'")));
});

test("checkOpenFgaPermission calls HTTP OpenFGA /stores/{id}/check when enabled", async () => {
  let calledUrl = "";
  let sentBody: Record<string, unknown> = {};
  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calledUrl = String(input);
    sentBody = JSON.parse(String(init?.body || "{}"));
    return new Response(JSON.stringify({ allowed: true }), { status: 200 });
  }) as typeof fetch;

  const allowed = await checkOpenFgaPermission({
    userId: "alice",
    object: "project:proj_99",
    parentOrgObject: "organization:org_99",
    requiredRelation: "can_read_secrets",
    config: {
      enabled: true,
      apiUrl: "http://openfga.internal:8080",
      storeId: "store_123",
      apiToken: "fga_tok",
    },
    fetchFn: mockFetch,
  });

  assert.equal(allowed, true);
  assert.equal(calledUrl, "http://openfga.internal:8080/stores/store_123/check");
  assert.deepEqual(sentBody.tuple_key, {
    user: "user:alice",
    relation: "can_read_secrets",
    object: "project:proj_99",
  });
});

test("insertClickHouseJsonEachRow formats NDJSON rows and pg-rls migration covers fleet + OTel tables", async () => {
  let reqUrl = "";
  let reqBody = "";
  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    reqUrl = String(input);
    reqBody = String(init?.body || "");
    return new Response("", { status: 200 });
  }) as typeof fetch;

  const res = await insertClickHouseJsonEachRow(
    "http://ch.internal:8123",
    "unified_events",
    [
      { organization_id: "org_1", project_id: "prj_1", kind: "pageview", name: "/" },
      { organization_id: "org_1", project_id: "prj_1", kind: "download", name: "devpulse-cli" },
    ],
    mockFetch
  );
  assert.equal(res.inserted, 2);
  assert.ok(reqUrl.includes("INSERT+INTO+unified_events+FORMAT+JSONEachRow"));
  assert.equal(reqBody.trim().split("\n").length, 2);

  const root = path.resolve(process.cwd());
  const rlsSql = fs.readFileSync(path.join(root, "drizzle", "pg-rls-migration.sql"), "utf8");
  for (const tbl of ["fleet_devices", "fleet_enrollment_tokens", "org_policies", "telemetry_keys", "otel_traces"]) {
    assert.ok(rlsSql.includes(tbl), `Expected ${tbl} to be protected in pg-rls-migration.sql`);
  }
  const chSql = fs.readFileSync(path.join(root, "deploy", "clickhouse", "schema.sql"), "utf8");
  assert.ok(chSql.includes("CREATE TABLE IF NOT EXISTS unified_events"));
  assert.ok(chSql.includes("CREATE TABLE IF NOT EXISTS otel_spans"));
});
