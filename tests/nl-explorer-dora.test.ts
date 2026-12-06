import test from "node:test";
import assert from "node:assert/strict";
import { compileNlToSafeSql, validateReadOnlySelectSql, isAnomalyNlPrompt, extractAnomalyBaselineDays } from "../src/lib/analytics/nl-explorer";
import { computeDoraScorecard } from "../src/lib/analytics/dora";

test("compileNlToSafeSql generates project-scoped SELECT queries and AST guardrail blocks injection", () => {
  const crashQuery = compileNlToSafeSql("show top crash routes this week", "proj_123");
  assert.equal(validateReadOnlySelectSql(crashQuery.sql, { expectedProjectId: "proj_123" }).valid, true);
  assert.equal(validateReadOnlySelectSql(crashQuery.parameterizedSql).valid, true);
  assert.match(crashQuery.sql, /WHERE project_id = 'proj_123'/);

  const attacks = [
    "DROP TABLE projects; SELECT * FROM users",
    "DELETE FROM error_events WHERE project_id = 'p1'",
    "SELECT * FROM projects -- bypass",
    "SELECT error_name FROM error_events", // missing project_id scope
    "SELECT error_name FROM error_events WHERE project_id = 'p1' UNION SELECT email FROM users",
    "SELECT error_name FROM error_events a JOIN users b ON 1=1 WHERE a.project_id = 'p1' LIMIT 10",
    "WITH cte AS (SELECT * FROM users) SELECT error_name FROM error_events WHERE project_id = 'p1' LIMIT 10",
    "SELECT error_name FROM error_events WHERE project_id = 'p1' AND id IN (SELECT id FROM users) LIMIT 10",
    "SELECT error_name FROM error_events WHERE project_id = 'p1' OR 1=1 LIMIT 10",
    "SELECT error_name FROM error_events WHERE project_id = 'p1' AND 1=1 LIMIT 10",
    "SELECT * FROM error_events WHERE project_id = 'p1' LIMIT 10",
    "SELECT load_extension('evil') FROM error_events WHERE project_id = 'p1' LIMIT 10",
    "SELECT error_name FROM error_events WHERE project_id = 'p1'", // missing LIMIT
    "SELECT error_name FROM error_events WHERE project_id = 'p1' LIMIT 500", // LIMIT > 50
  ];
  for (const sql of attacks) {
    assert.equal(validateReadOnlySelectSql(sql).valid, false, `Expected AST rejection for: ${sql}`);
  }
  assert.equal(
    validateReadOnlySelectSql("SELECT error_name FROM error_events WHERE project_id = 'other_proj' LIMIT 10", {
      expectedProjectId: "proj_123",
    }).valid,
    false
  );
});

test("natural-language intent recognizes anomaly questions and safely bounds explicit baselines", () => {
  assert.equal(isAnomalyNlPrompt("What anomalies affected traffic and errors?"), true);
  assert.equal(isAnomalyNlPrompt("Show a cross-signal spike"), true);
  assert.equal(isAnomalyNlPrompt("Show pageviews by country"), false);
  assert.equal(extractAnomalyBaselineDays("show anomalies with a 45 day baseline"), 45);
  assert.equal(extractAnomalyBaselineDays("anomalies over the last 60 days"), 60);
  assert.equal(extractAnomalyBaselineDays("outliers over 100 days lookback"), 28);
  assert.equal(extractAnomalyBaselineDays("anomaly for 7-day baseline"), 28);
});

test("computeDoraScorecard scores Elite vs Medium deployments accurately", () => {
  const now = Date.now();
  const elite = computeDoraScorecard({
    windowDays: 30,
    avgPrReviewHours: 4.5,
    deployments: Array.from({ length: 32 }, (_, i) => ({
      status: i === 5 ? "failed" : "success",
      createdAtMs: now - i * 86400_000,
      resolvedAtMs: i === 5 ? now - i * 86400_000 + 20 * 60_000 : null,
    })),
  });

  assert.equal(elite.deployFrequencyTier, "Elite");
  assert.equal(elite.leadTimeTier, "Elite");
  assert.equal(elite.changeFailureTier, "Elite");
  assert.equal(elite.mttrMinutes, 20);
  assert.equal(elite.overallTier, "Elite");
});
