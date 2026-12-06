import test from "node:test";
import assert from "node:assert/strict";
import type { Client } from "@libsql/client";
import { detectSeriesAnomaly, loadProjectAnomalies } from "../src/lib/intelligence/anomalies";
import { buildWeeklyDigestEmailHtml } from "../src/lib/alerts/email";

const baselineDays = 28;

function series(values: number[], direction: "increase" | "both" = "increase") {
  return detectSeriesAnomaly({ key: "test", kind: "errors", label: "test", direction, values, baselineDays, minimumCurrentValue: 3 });
}

test("anomaly detector finds guarded 2.5 sigma increases and classifies severity", () => {
  assert.equal(series([...Array(28).fill(1), 0]), null);
  const warning = series([...Array.from({ length: 28 }, (_, index) => index % 2), 4]);
  assert.equal(warning?.direction, "increase");
  assert.equal(warning?.severity, "warning");
  const critical = series([...Array(28).fill(1), 20]);
  assert.equal(critical?.severity, "critical");
});

test("anomaly detector handles two-sided decreases, low volume and invalid series", () => {
  const drop = series([...Array(28).fill(100), 0], "both");
  assert.equal(drop?.direction, "decrease");
  assert.equal(series([...Array(28).fill(2), 0], "both"), null);
  assert.equal(series([...Array(28).fill(1), Number.NaN]), null);
  assert.equal(series([1, 2]), null);
});

test("project anomaly report groups revenue by currency and suppresses incomplete download snapshots", async () => {
  const calls: string[] = [];
  const fakeClient = {
    execute: async ({ sql }: { sql: string }) => {
      calls.push(sql);
      if (sql.includes("FROM error_events")) return { rows: [{ day: "2025-07-02", value: 8 }] };
      if (sql.includes("FROM pageviews")) return { rows: [{ day: "2025-07-02", value: 40 }] };
      if (sql.includes("FROM billing_events")) return { rows: [{ day: "2025-07-02", currency: "USD", value: 50_000 }, { day: "2025-07-02", currency: "JPY", value: 5_000 }] };
      if (sql.includes("FROM package_version_snapshots")) return { rows: [{ day: "2025-07-01", source: "npm", value: 100 }] };
      return { rows: [] };
    },
  } as unknown as Client;

  const report = await loadProjectAnomalies(fakeClient, "prj_test", baselineDays, Date.parse("2025-07-03T12:00:00.000Z"));
  assert.equal(report.currentDate, "2025-07-02");
  assert.equal(report.anomalies.find((item) => item.key === "errors")?.direction, "increase");
  assert.equal(report.anomalies.find((item) => item.key === "traffic")?.direction, "increase");
  assert.equal(report.anomalies.find((item) => item.key === "revenue:USD")?.direction, "increase");
  assert.equal(report.anomalies.find((item) => item.key === "revenue:JPY")?.currentValue, 5_000);
  assert.equal(report.anomalies.some((item) => item.kind === "downloads"), false);
  assert.deepEqual(report.sources, { errors: true, traffic: true, downloads: true, revenue: true });
  assert.ok(calls.every((sql) => sql.includes("project_id = ?")));
});

test("weekly digest renders anomaly signals and a no-signal baseline note", () => {
  const base = { projectName: "Example", maintainerUsername: "dev", stars: 1, downloads: 2, mrrUsd: 0, unresolvedIssues: 0, uptimePercent: "100.00", p95LatencyMs: 12, anomalyCurrentDate: "2025-07-02", anomalyBaselineDays: 28, anomalySources: { errors: true, traffic: true, downloads: false, revenue: true } };
  const withSignal = buildWeeklyDigestEmailHtml({ ...base, anomalies: [{ label: "Runtime errors", direction: "increase", currentValue: 8, baselineMean: 1, severity: "critical" }] });
  assert.match(withSignal, /Cross-signal anomaly watch/);
  assert.match(withSignal, /Runtime errors: increase to 8/);
  assert.match(withSignal, /Indicators, not forecasts/);
  const withoutSignal = buildWeeklyDigestEmailHtml({ ...base, anomalies: [] });
  assert.match(withoutSignal, /No cross-signal anomaly exceeded its threshold/);
});

test("anomaly report validates requested baseline bounds before database reads", async () => {
  let called = false;
  const fakeClient = { execute: async () => { called = true; return { rows: [] }; } } as unknown as Client;
  await assert.rejects(() => loadProjectAnomalies(fakeClient, "prj_test", 7), RangeError);
  assert.equal(called, false);
});
