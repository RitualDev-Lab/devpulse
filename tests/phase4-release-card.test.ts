import test from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@libsql/client";

import { initDb } from "../src/db/setup";
import { ensurePhase4Schema } from "../src/db/ensure-phase4-schema";
import {
  buildCohort,
  buildReleaseCard,
  conversionChangePoints,
  loadReleaseCard,
  parseUtcMs,
  RELEASE_CARD_CAVEATS,
} from "../src/lib/revenue/release-card";

test("conversion change is percentage points after minus before, null without signups", () => {
  const before = buildCohort(4, 2);
  const after = buildCohort(4, 1);
  assert.equal(before.conversionRate, 0.5);
  assert.equal(conversionChangePoints(before, after), -25);
  assert.equal(conversionChangePoints(buildCohort(0, 0), after), null);
  assert.equal(conversionChangePoints(before, buildCohort(3, 1)), -16.67);
});

test("card is provisional and carries caveats while the post-release window is open", () => {
  const base = {
    projectId: "prj_pure",
    version: "1.0.0",
    releasedAt: "2026-01-10T00:00:00.000Z",
    windowDays: 7,
    errors: { newIssues: 0, occurrences: 0, affectedUsers: 0 },
    revenue: { affectedPayingUsers: 0, revenueByCurrency: {} },
    before: { signups: 0, payingUsers: 0 },
    after: { signups: 0, payingUsers: 0 },
  };
  const open = buildReleaseCard({ ...base, postWindowComplete: false });
  const closed = buildReleaseCard({ ...base, postWindowComplete: true });
  assert.equal(open.conversion.postWindowComplete, false);
  assert.equal(open.caveats.length, RELEASE_CARD_CAVEATS.length + 1);
  assert.equal(closed.caveats.length, RELEASE_CARD_CAVEATS.length);
});

test("timestamps: SQLite UTC and ISO strings parse to the same instant", () => {
  assert.equal(parseUtcMs("2026-01-10 00:00:00"), Date.parse("2026-01-10T00:00:00Z"));
  assert.equal(parseUtcMs("2026-01-10T00:00:00"), Date.parse("2026-01-10T00:00:00Z"));
  assert.equal(parseUtcMs("2026-01-10T02:00:00+02:00"), Date.parse("2026-01-10T00:00:00Z"));
});

test("end to end: errors, affected revenue, and conversion around the release", async () => {
  const client = createClient({ url: ":memory:" });
  await initDb(client as never);
  await ensurePhase4Schema(client as never);
  await client.execute(`INSERT INTO users (id, github_username) VALUES ('u_rc', 'rc')`);
  await client.execute(
    `INSERT INTO projects (id, user_id, name, slug, telemetry_api_key) VALUES ('prj_rc', 'u_rc', 'RC', 'rc', 'key_rc')`
  );
  const other = "prj_other";
  await client.execute(
    `INSERT INTO projects (id, user_id, name, slug, telemetry_api_key) VALUES ('${other}', 'u_rc', 'O', 'o', 'key_o')`
  );

  await client.execute({
    sql: `INSERT INTO project_releases (id, project_id, version, released_at) VALUES ('rel_1', 'prj_rc', '1.2.0', '2026-01-10 00:00:00')`,
    args: [],
  });
  await client.execute({
    sql: `INSERT INTO project_releases (id, project_id, version, released_at) VALUES ('rel_0', 'prj_rc', '1.1.0', '2025-12-01 00:00:00')`,
    args: [],
  });

  // Issue introduced in 1.2.0 (7 occurrences, 2 users). Older issue must not count.
  await client.execute(
    `INSERT INTO crash_issues (id, project_id, fingerprint, error_name, occurrence_count, first_release, last_release, first_seen_at)
     VALUES ('iss_1', 'prj_rc', 'fp1', 'TypeError', 7, '1.2.0', '1.2.0', '2026-01-10 01:00:00'),
            ('iss_0', 'prj_rc', 'fp0', 'RangeError', 50, '1.1.0', '1.1.0', '2025-12-02 00:00:00'),
            ('iss_x', '${other}', 'fp1', 'TypeError', 99, '1.2.0', '1.2.0', '2026-01-10 01:00:00')`
  );
  await client.execute(
    `INSERT INTO crash_issue_users (project_id, fingerprint, user_hash) VALUES
      ('prj_rc', 'fp1', 'h_u3'), ('prj_rc', 'fp1', 'h_u9'), ('prj_rc', 'fp0', 'h_u1'), ('${other}', 'fp1', 'h_u3')`
  );

  // Signups: 2 before the release (1 pays), 4 after (1 pays). u3 is affected and pays after release.
  const acq = [
    ["ua_1", "h_u1", "2026-01-05 12:00:00"],
    ["ua_2", "h_u2", "2026-01-06 12:00:00"],
    ["ua_3", "h_u3", "2026-01-12 12:00:00"],
    ["ua_4", "h_u4", "2026-01-12 13:00:00"],
    ["ua_5", "h_u5", "2026-01-13 12:00:00"],
    ["ua_6", "h_u6", "2026-01-13 13:00:00"],
  ];
  for (const [id, hash, at] of acq) {
    await client.execute({
      sql: `INSERT INTO user_acquisitions (id, project_id, user_hash, created_at) VALUES (?, 'prj_rc', ?, ?)`,
      args: [id, hash, at],
    });
  }

  const billing = (
    id: string,
    customer: string | null,
    app: string | null,
    kind: string,
    status: string,
    cents: number,
    currency: string
  ) =>
    client.execute({
      sql: `INSERT INTO billing_events (id, user_id, project_id, provider, external_event_id, event_type, amount_cents,
              currency, status, event_kind, customer_user_hash, app_user_hash, created_at)
            VALUES (?, 'u_rc', 'prj_rc', 'stripe', ?, 'invoice.paid', ?, ?, ?, ?, ?, ?, '2026-01-12 12:00:00')`,
      args: [id, `evt_${id}`, cents, currency, status, kind, customer, app],
    });
  await billing("b1", "h_u1", null, "subscription_payment", "succeeded", 1900, "USD");
  await billing("b2", "h_u3", "h_u3", "subscription_payment", "succeeded", 4900, "USD");
  await billing("b3", "h_u3", "h_u3", "refund", "succeeded", 4900, "USD"); // refund event: not revenue
  await billing("b4", "h_u9", "h_u9", "one_time_payment", "succeeded", 1000, "EUR");
  await billing("b5", "h_u9", "h_u9", "subscription_payment", "failed", 2000, "EUR"); // failed: excluded
  await billing("b6", "h_u6", "h_u6", "subscription_payment", "succeeded", 900, "USD"); // not affected

  const midWindow = Date.parse("2026-01-14T00:00:00Z");
  const open = await loadReleaseCard(client as never, "prj_rc", "1.2.0", 7, midWindow);
  assert.ok(open);
  assert.equal(open.releasedAt, "2026-01-10T00:00:00.000Z");
  assert.deepEqual(open.errors, { newIssues: 1, occurrences: 7, affectedUsers: 2 });
  assert.deepEqual(open.revenue.revenueByCurrency, { USD: 4900, EUR: 1000 });
  assert.equal(open.revenue.affectedPayingUsers, 2);
  assert.deepEqual(open.conversion.before, { signups: 2, payingUsers: 1, conversionRate: 0.5 });
  assert.deepEqual(open.conversion.after, { signups: 4, payingUsers: 2, conversionRate: 0.5 });
  assert.equal(open.conversion.changePoints, 0);
  assert.equal(open.conversion.postWindowComplete, false);
  assert.equal(open.caveats.length, RELEASE_CARD_CAVEATS.length + 1);

  const later = await loadReleaseCard(client as never, "prj_rc", "1.2.0", 7, Date.parse("2026-02-01T00:00:00Z"));
  assert.ok(later);
  assert.equal(later.conversion.postWindowComplete, true);
  assert.equal(later.conversion.after.signups, 4);

  const latest = await loadReleaseCard(client as never, "prj_rc", null, 7, Date.parse("2026-02-01T00:00:00Z"));
  assert.equal(latest?.version, "1.2.0");

  assert.equal(await loadReleaseCard(client as never, "prj_rc", "9.9.9", 7), null);
  const older = await loadReleaseCard(client as never, "prj_rc", "1.1.0", 7, Date.parse("2026-02-01T00:00:00Z"));
  assert.equal(older?.errors.newIssues, 1);
  assert.equal(older?.errors.affectedUsers, 1);
  assert.equal(older && older.revenue.affectedPayingUsers, 0);
});
