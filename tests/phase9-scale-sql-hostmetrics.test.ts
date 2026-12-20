import assert from "node:assert/strict";
import test from "node:test";
import {
  mirrorErrorEventsToClickHouse,
  mirrorOtelSpansToClickHouse,
  queryClickHouseReadOnly,
} from "../src/db/enterprise-adapter";
import {
  readScaleDailyEngagement,
  readScaleLogs,
  readScaleTraces,
  readScaleTraceSpans,
} from "../src/lib/analytics/clickhouse-reads";
import { compileSandboxedCustomSql } from "../src/lib/analytics/nl-explorer";
import {
  buildBehavioralCohortSummary,
  buildDemoRetentionCohortReport,
  buildExplorerSqlTemplates,
  computeRetentionMatrix,
} from "../src/lib/analytics/retention-cohorts";
import {
  aggregateHostMetricsToNodes,
  parseOtlpHostMetricsPayload,
} from "../src/lib/telemetry/otlp-metrics";

test("Phase 9: ClickHouse scale read routing & dual-write enforce readonly=1 and tenant isolation", async () => {
  const requests: Array<{ url: string; body: string }> = [];
  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const body = typeof init?.body === "string" ? init.body : "";
    requests.push({ url, body });

    if (url.includes("INSERT")) {
      return new Response("", { status: 200 });
    }
    if (body.includes("FROM otel_spans") && body.includes("GROUP BY trace_id")) {
      return new Response(
        JSON.stringify({
          data: [
            {
              trace_id: "tr_ch_1",
              service_name: "checkout-api",
              root_span_name: "POST /checkout",
              span_count: 4,
              duration_ms: 192,
              started_at: "2026-12-20T09:00:00.000Z",
              err_count: 1,
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (body.includes("FROM otel_spans") && body.includes("AND trace_id =")) {
      return new Response(
        JSON.stringify({
          data: [
            {
              trace_id: "tr_ch_1",
              span_id: "sp_1",
              parent_span_id: "",
              service_name: "checkout-api",
              operation_name: "POST /checkout",
              status_code: "ERROR",
              duration_ms: 192,
              start_time: "2026-12-20T09:00:00.000Z",
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (body.includes("kind = 'log'")) {
      return new Response(
        JSON.stringify({
          data: [
            {
              event_id: "log_1",
              name: "Database pool timeout",
              route: "billing-svc",
              currency: "error",
              created_at: "2026-12-20T09:01:00.000Z",
            },
          ],
        }),
        { status: 200 },
      );
    }
    return new Response(
      JSON.stringify({
        data: [{ date: "2026-12-20", sessions: 42, events: 180 }],
      }),
      { status: 200 },
    );
  };

  const scaleEnv = {
    DEVPULSE_STORAGE_MODE: "scale",
    POSTGRES_DATABASE_URL: "postgres://u:p@pg:5432/devpulse",
    CLICKHOUSE_URL: "http://ch.internal:8123",
  };

  const errMirror = await mirrorErrorEventsToClickHouse(
    {
      organizationId: "org_scale_1",
      projectId: "prj_1",
      events: [{ id: "e1", errorName: "TypeError", message: "boom", runtime: "node", createdAt: "2026-12-20T09:00:00.000Z" }],
    },
    scaleEnv,
    mockFetch,
  );
  assert.equal(errMirror.inserted, 1);

  const spanMirror = await mirrorOtelSpansToClickHouse(
    {
      organizationId: "org_scale_1",
      projectId: "prj_1",
      spans: [{ traceId: "tr_ch_1", spanId: "sp_1", serviceName: "checkout-api", spanName: "POST /checkout", statusCode: "ERROR", durationMs: 192, startTimeMs: Date.now() }],
    },
    scaleEnv,
    mockFetch,
  );
  assert.equal(spanMirror.inserted, 1);

  const traces = await readScaleTraces({ organizationId: "org_scale_1", projectId: "prj_1" }, scaleEnv, mockFetch);
  assert.ok(traces && traces.length === 1);
  assert.equal(traces[0].status, "error");

  const spans = await readScaleTraceSpans({ organizationId: "org_scale_1", projectId: "prj_1", traceId: "tr_ch_1" }, scaleEnv, mockFetch);
  assert.ok(spans && spans.length === 1);

  const logs = await readScaleLogs({ organizationId: "org_scale_1", projectId: "prj_1" }, scaleEnv, mockFetch);
  assert.ok(logs && logs[0].serviceName === "billing-svc");

  const daily = await readScaleDailyEngagement({ organizationId: "org_scale_1", projectId: "prj_1", cutoffDate: "2026-12-01" }, scaleEnv, mockFetch);
  assert.ok(daily && daily[0].sessions === 42);

  await queryClickHouseReadOnly("http://ch.internal:8123", "SELECT 1 FORMAT JSON", {}, mockFetch);
  const readUrls = requests.filter((r) => !r.url.includes("INSERT")).map((r) => r.url);
  assert.ok(readUrls.every((u) => u.includes("readonly=1")), "All ClickHouse read requests must pass readonly=1");
});

test("Phase 9: Sandboxed custom SQL allows scoped SELECT and rejects writes, cross-tenant, and wildcards", () => {
  const valid = compileSandboxedCustomSql(
    "SELECT visitor_id, COUNT(*) AS hits FROM pageviews WHERE project_id = 'prj_alpha' GROUP BY visitor_id ORDER BY hits DESC LIMIT 25",
    "prj_alpha",
  );
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.table, "pageviews");
    assert.match(valid.parameterizedSql, /WHERE project_id = \?/);
    assert.deepEqual(valid.args, ["prj_alpha"]);
  }

  for (const badSql of [
    "DELETE FROM error_events WHERE project_id = 'prj_alpha'",
    "SELECT * FROM users WHERE project_id = 'prj_alpha' LIMIT 10",
    "SELECT error_name FROM error_events WHERE project_id = 'prj_beta' LIMIT 10",
    "SELECT error_name FROM error_events WHERE project_id = 'prj_alpha' OR 1=1 LIMIT 10",
    "SELECT error_name FROM error_events WHERE project_id = 'prj_alpha' LIMIT 9999",
  ]) {
    const res = compileSandboxedCustomSql(badSql, "prj_alpha", 100);
    assert.equal(res.ok, false, `Expected rejection for: ${badSql}`);
  }
});

test("Phase 9: Retention matrix & behavioral cohorts compute accurate D0..D7 retention and templates", () => {
  const matrix = computeRetentionMatrix([
    { visitorId: "u1", date: "2026-12-10" },
    { visitorId: "u1", date: "2026-12-11" },
    { visitorId: "u1", date: "2026-12-17" },
    { visitorId: "u2", date: "2026-12-10" },
    { visitorId: "u2", date: "2026-12-11" },
    { visitorId: "u3", date: "2026-12-10" },
  ]);

  assert.equal(matrix.length, 1);
  assert.equal(matrix[0].cohortDate, "2026-12-10");
  assert.equal(matrix[0].users, 3);
  const d0 = matrix[0].offsets.find((o) => o.dayOffset === 0);
  const d1 = matrix[0].offsets.find((o) => o.dayOffset === 1);
  const d7 = matrix[0].offsets.find((o) => o.dayOffset === 7);
  assert.equal(d0?.pct, 100);
  assert.equal(d1?.retained, 2);
  assert.equal(d7?.retained, 1);

  const cohorts = buildBehavioralCohortSummary({
    projectId: "prj_alpha",
    pageviews: [
      { visitorId: "u1", path: "/pricing", date: "2026-12-10" },
      { visitorId: "u1", path: "/checkout", date: "2026-12-11" },
      { visitorId: "u1", path: "/docs", date: "2026-12-11" },
      { visitorId: "u1", path: "/docs", date: "2026-12-11" },
      { visitorId: "u1", path: "/dashboard", date: "2026-12-11" },
    ],
    crashAffectedUsers: 1,
  });
  assert.equal(cohorts.find((c) => c.id === "power_users")?.userCount, 1);
  assert.equal(cohorts.find((c) => c.id === "checkout_intent")?.userCount, 1);

  const templates = buildExplorerSqlTemplates("prj_alpha");
  assert.ok(templates.length >= 4);
  assert.ok(buildDemoRetentionCohortReport("demo").retentionMatrix.length > 0);
});

test("Phase 9: OTLP hostmetrics parser aggregates system.cpu/memory and container.* into host nodes", () => {
  const otlpPayload = {
    resourceMetrics: [
      {
        resource: {
          attributes: [
            { key: "host.name", value: { stringValue: "k8s-worker-09" } },
            { key: "os.type", value: { stringValue: "linux" } },
            { key: "container.name", value: { stringValue: "devpulse-api" } },
          ],
        },
        scopeMetrics: [
          {
            metrics: [
              {
                name: "system.cpu.utilization",
                unit: "1",
                gauge: { dataPoints: [{ asDouble: 0.84, timeUnixNano: "1766200000000000000" }] },
              },
              {
                name: "system.memory.usage",
                unit: "By",
                gauge: { dataPoints: [{ asInt: String(8192 * 1024 * 1024), timeUnixNano: "1766200000000000000" }] },
              },
              {
                name: "system.memory.limit",
                unit: "By",
                gauge: { dataPoints: [{ asInt: String(16384 * 1024 * 1024), timeUnixNano: "1766200000000000000" }] },
              },
            ],
          },
        ],
      },
    ],
  };

  const samples = parseOtlpHostMetricsPayload(otlpPayload);
  assert.equal(samples.length, 3);
  const nodes = aggregateHostMetricsToNodes(samples);
  assert.equal(nodes.length, 1);
  assert.equal(nodes[0].hostName, "k8s-worker-09");
  assert.equal(nodes[0].cpuPct, 84);
  assert.equal(nodes[0].memoryUsedMb, 8192);
  assert.equal(nodes[0].memoryPct, 50);
  assert.equal(nodes[0].status, "warning");
  assert.deepEqual(nodes[0].containers, ["devpulse-api"]);
});
