/**
 * Live Scale Storage Smoke Test (Postgres 16 FORCE ROW LEVEL SECURITY + ClickHouse 24)
 *
 * Usage (requires running Postgres 16 + ClickHouse 24, e.g. via `docker compose --profile scale up -d`):
 *   DEVPULSE_STORAGE_MODE=scale POSTGRES_DATABASE_URL=postgres://devpulse:devpulse@127.0.0.1:5432/devpulse \
 *   CLICKHOUSE_URL=http://127.0.0.1:8123 npx tsx scripts/verify-scale-postgres-clickhouse.ts
 */

import assert from "node:assert/strict";
import {
  ensurePostgresEnterpriseSchema,
  createPostgresLibsqlClient,
  runWithTenantOrgContext,
} from "../src/db/postgres-oltp";
import { getPostgresPool } from "../src/db/postgres-rls";
import {
  checkEnterpriseStorageHealth,
  mirrorErrorEventsToClickHouse,
  mirrorOtelSpansToClickHouse,
  mirrorUnifiedEventsToClickHouse,
  queryClickHouseReadOnly,
} from "../src/db/enterprise-adapter";
import {
  readScaleDailyEngagement,
  readScaleLogs,
  readScaleTraces,
  readScaleTraceSpans,
} from "../src/lib/analytics/clickhouse-reads";
import { compileSandboxedCustomSql } from "../src/lib/analytics/nl-explorer";

async function main() {
  const pgUrl =
    process.env.POSTGRES_DATABASE_URL?.trim() ||
    "postgres://devpulse:devpulse@127.0.0.1:5432/devpulse";
  const clickhouseUrl =
    process.env.CLICKHOUSE_URL?.trim() || "http://127.0.0.1:8123";

  const env: Record<string, string | undefined> = {
    ...process.env,
    DEVPULSE_STORAGE_MODE: "scale",
    POSTGRES_DATABASE_URL: pgUrl,
    CLICKHOUSE_URL: clickhouseUrl,
  };

  console.log("[scale-smoke] 1/4 Ensuring Postgres 16 DDL + FORCE ROW LEVEL SECURITY...");
  const schemaRes = await ensurePostgresEnterpriseSchema({
    connectionString: pgUrl,
    force: true,
  });
  assert.ok(schemaRes.applied > 0, "Expected Postgres schema statements to be applied");

  const adminPool = await getPostgresPool(pgUrl);
  const rlsCheck = await adminPool.query(
    `SELECT relname, relrowsecurity, relforcerowsecurity
     FROM pg_class
     WHERE relname IN ('projects', 'error_events', 'unified_events', 'audit_logs')
     ORDER BY relname`
  );
  assert.equal(rlsCheck.rows.length, 4, "Expected all 4 core tables in pg_class");
  for (const row of rlsCheck.rows) {
    assert.equal(row.relrowsecurity, true, `${String(row.relname)} must enable RLS`);
    assert.equal(row.relforcerowsecurity, true, `${String(row.relname)} must FORCE RLS`);
  }

  console.log("[scale-smoke] 2/4 Creating non-superuser app role & testing FORCE RLS tenant isolation...");
  await adminPool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'devpulse_rls_app') THEN
        CREATE ROLE devpulse_rls_app LOGIN PASSWORD 'devpulse_rls_app' NOSUPERUSER NOBYPASSRLS;
      END IF;
    END $$;
  `);
  await adminPool.query("GRANT USAGE ON SCHEMA public TO devpulse_rls_app");
  await adminPool.query("GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO devpulse_rls_app");

  await adminPool.query(
    `INSERT INTO users (id, github_username, name)
     VALUES ('usr_scale_smoke', 'scale-smoke', 'Scale Smoke')
     ON CONFLICT (id) DO NOTHING`
  );

  const parsedAppUrl = new URL(pgUrl);
  parsedAppUrl.username = "devpulse_rls_app";
  parsedAppUrl.password = "devpulse_rls_app";
  const rlsClient = createPostgresLibsqlClient({
    connectionString: parsedAppUrl.toString(),
    autoEnsureSchema: false,
  });

  const orgAlpha = "org_alpha_smoke";
  const orgBeta = "org_beta_smoke";

  await runWithTenantOrgContext(orgAlpha, async () => {
    await rlsClient.execute({
      sql: `INSERT INTO projects (id, user_id, organization_id, name, slug, telemetry_api_key)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT (id) DO NOTHING`,
      args: ["prj_alpha_smoke", "usr_scale_smoke", orgAlpha, "Alpha Smoke", "alpha-smoke", "dp_alpha_smoke"],
    });
    await rlsClient.execute({
      sql: `INSERT INTO error_events (id, project_id, error_name, message, runtime)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT (id) DO NOTHING`,
      args: ["err_alpha_1", "prj_alpha_smoke", "TypeError", "Alpha isolation check", "node"],
    });
  });

  await runWithTenantOrgContext(orgBeta, async () => {
    await rlsClient.execute({
      sql: `INSERT INTO projects (id, user_id, organization_id, name, slug, telemetry_api_key)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT (id) DO NOTHING`,
      args: ["prj_beta_smoke", "usr_scale_smoke", orgBeta, "Beta Smoke", "beta-smoke", "dp_beta_smoke"],
    });
    await rlsClient.execute({
      sql: `INSERT INTO error_events (id, project_id, error_name, message, runtime)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT (id) DO NOTHING`,
      args: ["err_beta_1", "prj_beta_smoke", "RangeError", "Beta isolation check", "node"],
    });
  });

  await runWithTenantOrgContext(orgAlpha, async () => {
    const projs = await rlsClient.execute("SELECT id, organization_id FROM projects ORDER BY id");
    const ids = projs.rows.map((r) => String(r.id));
    assert.equal(ids.includes("prj_alpha_smoke"), true, "Alpha should see its own project");
    assert.equal(ids.includes("prj_beta_smoke"), false, "Alpha must NOT see Beta project via RLS");

    const errs = await rlsClient.execute("SELECT id FROM error_events ORDER BY id");
    const errIds = errs.rows.map((r) => String(r.id));
    assert.equal(errIds.includes("err_alpha_1"), true, "Alpha should see its own error_events");
    assert.equal(errIds.includes("err_beta_1"), false, "Alpha must NOT see Beta error_events via RLS");

    let crossTenantRejected = false;
    try {
      await rlsClient.execute({
        sql: `INSERT INTO projects (id, user_id, organization_id, name, slug, telemetry_api_key)
              VALUES (?, ?, ?, ?, ?, ?)`,
        args: ["prj_spoof_beta", "usr_scale_smoke", orgBeta, "Spoof", "spoof-beta", "dp_spoof"],
      });
    } catch {
      crossTenantRejected = true;
    }
    assert.equal(crossTenantRejected, true, "Cross-tenant INSERT under RLS must fail closed");
  });

  await runWithTenantOrgContext(orgBeta, async () => {
    const projs = await rlsClient.execute("SELECT id FROM projects ORDER BY id");
    const ids = projs.rows.map((r) => String(r.id));
    assert.equal(ids.includes("prj_beta_smoke"), true, "Beta should see its own project");
    assert.equal(ids.includes("prj_alpha_smoke"), false, "Beta must NOT see Alpha project via RLS");
  });

  console.log("[scale-smoke] 3/4 Mirroring telemetry into ClickHouse 24...");
  const health = await checkEnterpriseStorageHealth(env);
  assert.equal(health.clickhouseHealthy, true, "ClickHouse must be healthy in scale mode");

  const nowIso = new Date().toISOString();
  const todayStr = nowIso.slice(0, 10);

  const unifiedRes = await mirrorUnifiedEventsToClickHouse(
    {
      organizationId: orgAlpha,
      projectId: "prj_alpha_smoke",
      events: [
        {
          id: "ue_pv_1",
          kind: "pageview",
          name: "/pricing",
          path: "sess_alpha_1",
          occurredAt: nowIso,
        },
        {
          id: "ue_log_1",
          kind: "log",
          name: "Scale log smoke check",
          path: "edge-api",
          currency: "info",
          occurredAt: nowIso,
        },
      ],
    },
    env
  );
  assert.equal(unifiedRes.inserted, 2);

  const errMirrorRes = await mirrorErrorEventsToClickHouse(
    {
      organizationId: orgAlpha,
      projectId: "prj_alpha_smoke",
      events: [
        {
          id: "err_alpha_1",
          errorName: "TypeError",
          message: "Alpha scale mirror",
          runtime: "node",
          createdAt: nowIso,
        },
      ],
    },
    env
  );
  assert.equal(errMirrorRes.inserted, 1);

  const traceId = `tr_scale_${Date.now()}`;
  const spanMirrorRes = await mirrorOtelSpansToClickHouse(
    {
      organizationId: orgAlpha,
      projectId: "prj_alpha_smoke",
      spans: [
        {
          traceId,
          spanId: "sp_root_1",
          serviceName: "checkout-api",
          spanName: "POST /checkout",
          statusCode: "OK",
          durationMs: 42.5,
          startTimeMs: Date.now(),
        },
      ],
    },
    env
  );
  assert.equal(spanMirrorRes.inserted, 1);

  console.log("[scale-smoke] 4/4 Verifying ClickHouse 24 reads & readonly=1 enforcement...");
  const traces = await readScaleTraces({ organizationId: orgAlpha, projectId: "prj_alpha_smoke" }, env);
  assert.ok(traces && traces.some((t) => t.traceId === traceId), "readScaleTraces should return mirrored trace");

  const spans = await readScaleTraceSpans(
    { organizationId: orgAlpha, projectId: "prj_alpha_smoke", traceId },
    env
  );
  assert.ok(spans && spans.some((s) => s.spanId === "sp_root_1"), "readScaleTraceSpans should return mirrored span");

  const logs = await readScaleLogs({ organizationId: orgAlpha, projectId: "prj_alpha_smoke" }, env);
  assert.ok(logs && logs.some((l) => l.id === "ue_log_1"), "readScaleLogs should return mirrored log");

  const daily = await readScaleDailyEngagement(
    { organizationId: orgAlpha, projectId: "prj_alpha_smoke", cutoffDate: todayStr },
    env
  );
  assert.ok(daily && daily.some((d) => d.date === todayStr && d.events >= 1), "readScaleDailyEngagement should count pageview");

  const compiled = compileSandboxedCustomSql(
    "SELECT event_id, kind, name FROM unified_events WHERE project_id = 'prj_alpha_smoke' AND kind = 'log' LIMIT 5",
    "prj_alpha_smoke"
  );
  if (!compiled.ok) {
    throw new Error(`Sandboxed SQL failed: ${compiled.error}`);
  }
  const roResult = await queryClickHouseReadOnly(
    clickhouseUrl,
    `${compiled.sql} FORMAT JSON`,
    {}
  );
  assert.ok(roResult.data.length >= 1, "readonly=1 SELECT query should return rows from ClickHouse 24");

  let writeRejected = false;
  try {
    await queryClickHouseReadOnly(
      clickhouseUrl,
      "INSERT INTO unified_events (organization_id, project_id, event_id, kind, name, created_at) VALUES ('x','y','z','k','n', now())"
    );
  } catch {
    writeRejected = true;
  }
  assert.equal(writeRejected, true, "ClickHouse readonly=1 must reject INSERT statements");

  await adminPool.end?.();
  console.log("[scale-smoke] PASS: Postgres 16 FORCE RLS + ClickHouse 24 scale smoke test verified.");
}

main().catch((err) => {
  console.error("[scale-smoke] FAIL:", err);
  process.exit(1);
});
