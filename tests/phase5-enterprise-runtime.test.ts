import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { eq } from "drizzle-orm";
import { createDatabaseHandle } from "../src/db/runtime-factory";
import {
  checkEnterpriseStorageHealth,
  EnterpriseDataPlane,
  mirrorUnifiedEventsToClickHouse,
} from "../src/db/enterprise-adapter";
import {
  adaptSqliteStatementToPg,
  buildPostgresEnterpriseSchemaSql,
  createPostgresLibsqlClient,
  runWithTenantOrgContext,
} from "../src/db/postgres-oltp";
import type { PgPoolLike, PgSqlClientLike } from "../src/db/postgres-rls";
import { projects } from "../src/db/schema";

const ROOT = path.resolve(__dirname, "..");

interface RecordedQuery {
  sql: string;
  params: unknown[];
}

function createFakePgPool(
  responder: (sql: string, params: unknown[]) => {
    rows: Array<Record<string, unknown>>;
    fields?: Array<{ name: string; dataTypeID?: number }>;
    rowCount?: number;
  } = () => ({ rows: [], rowCount: 0 }),
): { pool: PgPoolLike; queries: RecordedQuery[] } {
  const queries: RecordedQuery[] = [];
  const exec: PgSqlClientLike["query"] = async (sqlText, params = []) => {
    queries.push({ sql: sqlText, params });
    return responder(sqlText, params);
  };
  const pool: PgPoolLike = {
    async connect() {
      return {
        query: exec,
        release() {},
      };
    },
    query: exec,
    async end() {},
  };
  return { pool, queries };
}

test("Phase 5: lean & scale modes boot natively on Postgres without TURSO_DATABASE_URL", async () => {
  const { pool, queries } = createFakePgPool((sql) => {
    if (sql.trim() === "SELECT 1") return { rows: [{ "?column?": 1 }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });

  const leanHandle = createDatabaseHandle(
    {
      DEVPULSE_STORAGE_MODE: "lean",
      POSTGRES_DATABASE_URL: "postgres://devpulse:secret@db.internal:5432/devpulse",
    },
    { pgPoolOverride: pool, autoEnsurePgSchema: false },
  );

  assert.equal(leanHandle.backend, "postgres");
  assert.equal(leanHandle.storageMode, "lean");
  assert.equal(leanHandle.rlsEnforced, true);

  const ping = await leanHandle.client.execute("SELECT 1");
  assert.equal(ping.rows.length, 1);
  assert.equal(queries[0].sql, "SELECT 1");

  const scaleHandle = createDatabaseHandle(
    {
      DEVPULSE_STORAGE_MODE: "scale",
      POSTGRES_DATABASE_URL: "postgres://devpulse:secret@db.internal:5432/devpulse",
      CLICKHOUSE_URL: "http://clickhouse.internal:8123",
    },
    { pgPoolOverride: pool, autoEnsurePgSchema: false },
  );
  assert.equal(scaleHandle.backend, "postgres");
  assert.equal(scaleHandle.storageMode, "scale");
  assert.equal(scaleHandle.rlsEnforced, true);

  assert.throws(
    () => createDatabaseHandle({ DEVPULSE_STORAGE_MODE: "edge" }),
    /TURSO_DATABASE_URL environment variable is required/,
  );
});

test("Phase 5: runWithTenantOrgContext enforces BEGIN + set_config(app.current_org_id) + Drizzle query mapping", async () => {
  const { pool, queries } = createFakePgPool((sqlText) => {
    if (/FROM\s+"projects"/i.test(sqlText)) {
      return {
        rows: [
          {
            id: "prj_1",
            name: "Zero Trust API",
            organization_id: "org_enterprise_42",
          },
        ],
        fields: [
          { name: "id", dataTypeID: 25 },
          { name: "name", dataTypeID: 25 },
          { name: "organization_id", dataTypeID: 25 },
        ],
        rowCount: 1,
      };
    }
    return { rows: [], rowCount: 0 };
  });

  const handle = createDatabaseHandle(
    {
      DEVPULSE_STORAGE_MODE: "lean",
      POSTGRES_DATABASE_URL: "postgres://devpulse:secret@localhost:5432/devpulse",
    },
    { pgPoolOverride: pool, autoEnsurePgSchema: false },
  );

  const selected = await runWithTenantOrgContext("org_enterprise_42", async () => {
    return handle.db
      .select({
        id: projects.id,
        name: projects.name,
        organizationId: projects.organizationId,
      })
      .from(projects)
      .where(eq(projects.id, "prj_1"));
  });

  assert.equal(selected.length, 1);
  assert.equal(selected[0].id, "prj_1");
  assert.equal(selected[0].name, "Zero Trust API");
  assert.equal(selected[0].organizationId, "org_enterprise_42");

  assert.equal(queries[0].sql, "BEGIN");
  assert.equal(queries[1].sql, "SELECT set_config('app.current_org_id', $1, true)");
  assert.deepEqual(queries[1].params, ["org_enterprise_42"]);
  assert.match(queries[2].sql, /WHERE "projects"\."id" = \$1/i);
  assert.deepEqual(queries[2].params, ["prj_1"]);
  assert.equal(queries[3].sql, "COMMIT");
});

test("Phase 5: Postgres OLTP batch + transaction reuse tenant RLS session context", async () => {
  const { pool, queries } = createFakePgPool();
  const pgClient = createPostgresLibsqlClient({
    connectionString: "postgres://devpulse:secret@localhost:5432/devpulse",
    poolOverride: pool,
    autoEnsureSchema: false,
  });

  await runWithTenantOrgContext("org_batch_9", async () => {
    await pgClient.batch(
      [
        {
          sql: "INSERT OR IGNORE INTO unified_events (id, project_id) VALUES (?, ?)",
          args: ["evt_1", "prj_1"],
        },
        {
          sql: "INSERT OR IGNORE INTO unified_events (id, project_id) VALUES (?, ?)",
          args: ["evt_2", "prj_1"],
        },
      ],
      "write",
    );
  });

  assert.equal(queries[0].sql, "BEGIN");
  assert.deepEqual(queries[1].params, ["org_batch_9"]);
  assert.match(queries[2].sql, /INSERT INTO unified_events .* VALUES \(\$1, \$2\) ON CONFLICT DO NOTHING/);
  assert.deepEqual(queries[2].params, ["evt_1", "prj_1"]);
  assert.equal(queries[4].sql, "COMMIT");
});

test("Phase 5: SQLite dialect adapter rewrites PRAGMA, INSERT OR IGNORE, and preserves quoted question marks", () => {
  const pragma = adaptSqliteStatementToPg('PRAGMA table_info("audit_logs")');
  assert.match(pragma.sql, /information_schema\.columns/);
  assert.deepEqual(pragma.params, ["audit_logs"]);

  const quoted = adaptSqliteStatementToPg(
    "SELECT 'is this ok?' AS msg FROM projects WHERE id = ?",
    ["prj_99"],
  );
  assert.equal(quoted.sql, "SELECT 'is this ok?' AS msg FROM projects WHERE id = $1");
  assert.deepEqual(quoted.params, ["prj_99"]);

  const insertIgnore = adaptSqliteStatementToPg(
    "INSERT OR IGNORE INTO ingest_idempotency (idempotency_key, project_id) VALUES (?, ?)",
    ["k1", "prj_1"],
  );
  assert.match(insertIgnore.sql, /^INSERT INTO ingest_idempotency .* VALUES \(\$1, \$2\) ON CONFLICT DO NOTHING$/);
});

test("Phase 5: Postgres DDL & Helm RLS manifests enforce FORCE ROW LEVEL SECURITY with app.current_org_id", () => {
  const { ddlStatements, rlsStatements } = buildPostgresEnterpriseSchemaSql();
  const joinedDdl = ddlStatements.join("\n");
  const joinedRls = rlsStatements.join("\n");

  for (const tableName of ["projects", "audit_logs", "fleet_devices", "unified_events", "project_dependency_nodes"]) {
    assert.ok(joinedDdl.includes(`CREATE TABLE IF NOT EXISTS "${tableName}"`), `Missing DDL for ${tableName}`);
    assert.ok(joinedRls.includes(`ALTER TABLE IF EXISTS "${tableName}" FORCE ROW LEVEL SECURITY`), `Missing FORCE RLS for ${tableName}`);
  }
  assert.ok(joinedRls.includes("current_setting('app.current_org_id', true)"));

  const helmRls = fs.readFileSync(
    path.join(ROOT, "deploy/helm/devpulse/templates/postgres-rls.yaml"),
    "utf8",
  );
  assert.ok(helmRls.includes("FORCE ROW LEVEL SECURITY"));
  assert.ok(helmRls.includes("app.current_org_id"));
  assert.equal(helmRls.includes("app.current_tenant_id"), false);

  const helmDeployment = fs.readFileSync(
    path.join(ROOT, "deploy/helm/devpulse/templates/deployment.yaml"),
    "utf8",
  );
  assert.ok(helmDeployment.includes("POSTGRES_DATABASE_URL"));
});

test("Phase 5: scale mode mirrors unified events to ClickHouse OLAP and reports readyz health", async () => {
  const captured: Array<{ url: string; body: string }> = [];
  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const body = typeof init?.body === "string" ? init.body : "";
    captured.push({ url, body });
    if (body.includes("SELECT 1")) {
      return new Response(JSON.stringify({ data: [{ ok: 1 }] }), { status: 200 });
    }
    if (body.includes("SELECT count()")) {
      return new Response(JSON.stringify({ data: [{ total: 42 }] }), { status: 200 });
    }
    return new Response("", { status: 200 });
  };

  const leanSkipped = await mirrorUnifiedEventsToClickHouse(
    {
      organizationId: "org_1",
      projectId: "prj_1",
      events: [{ id: "e1", kind: "pageview", name: "/", occurredAt: "2026-12-20T00:00:00.000Z" }],
    },
    { DEVPULSE_STORAGE_MODE: "lean", CLICKHOUSE_URL: "http://ch.internal:8123" },
    mockFetch,
  );
  assert.equal(leanSkipped.inserted, 0);
  assert.equal(captured.length, 0);

  const scaleResult = await mirrorUnifiedEventsToClickHouse(
    {
      organizationId: "org_1",
      projectId: "prj_1",
      events: [
        {
          id: "e1",
          kind: "revenue",
          name: "pro_checkout",
          path: "/pricing",
          amountMinor: 4900,
          currency: "USD",
          occurredAt: "2026-12-20T00:00:00.000Z",
        },
      ],
    },
    {
      DEVPULSE_STORAGE_MODE: "scale",
      POSTGRES_DATABASE_URL: "postgres://u:p@pg:5432/devpulse",
      CLICKHOUSE_URL: "http://ch.internal:8123",
    },
    mockFetch,
  );
  assert.equal(scaleResult.inserted, 1);
  assert.match(captured[0].url, /INSERT\+INTO\+unified_events\+FORMAT\+JSONEachRow|INSERT%20INTO%20unified_events/);
  assert.match(captured[0].body, /"organization_id":"org_1"/);
  assert.match(captured[0].body, /"amount_minor":4900/);

  const health = await checkEnterpriseStorageHealth(
    {
      DEVPULSE_STORAGE_MODE: "scale",
      POSTGRES_DATABASE_URL: "postgres://u:p@pg:5432/devpulse",
      CLICKHOUSE_URL: "http://ch.internal:8123",
    },
    mockFetch,
  );
  assert.equal(health.clickhouseConfigured, true);
  assert.equal(health.clickhouseHealthy, true);

  const dp = new EnterpriseDataPlane(
    {
      DEVPULSE_STORAGE_MODE: "scale",
      POSTGRES_DATABASE_URL: "postgres://u:p@pg:5432/devpulse",
      CLICKHOUSE_URL: "http://ch.internal:8123",
    },
    undefined,
    mockFetch,
  );
  const analytics = await dp.queryAnalytics("org_1", "SELECT count() AS total FROM unified_events FORMAT JSON");
  assert.equal(analytics.rows[0].total, 42);
});

test("Phase 5: release & SDK workflows include signed macOS .pkg, Windows .msi, and crates.io publish hooks", () => {
  const slsa = fs.readFileSync(path.join(ROOT, ".github/workflows/slsa-release.yml"), "utf8");
  assert.ok(slsa.includes("macos-pkg-installer"));
  assert.ok(slsa.includes("productsign"));
  assert.ok(slsa.includes("windows-signed-installer"));
  assert.ok(slsa.includes("DevPulseCLI-$ver.msi"));
  assert.ok(slsa.includes("Set-AuthenticodeSignature"));

  const publishSdks = fs.readFileSync(path.join(ROOT, ".github/workflows/publish-sdks.yml"), "utf8");
  assert.ok(publishSdks.includes("CARGO_REGISTRY_TOKEN"));
  assert.ok(publishSdks.includes("cargo publish"));

  const cargoToml = fs.readFileSync(path.join(ROOT, "packages/devpulse-rs/Cargo.toml"), "utf8");
  assert.ok(cargoToml.includes('name = "devpulse-sdk"'));
});
