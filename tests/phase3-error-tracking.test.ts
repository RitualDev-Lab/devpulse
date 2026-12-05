import test from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";

import * as schema from "../src/db/schema";
import { initDb } from "../src/db/setup";
import { ensurePhase3Schema } from "../src/db/ensure-phase3-schema";
import { buildCrashUserHash } from "../src/lib/flags/user-hash";
import { recordCrashIssueUser, countNewAffectedUsers } from "../src/lib/crashes/affected-users";
import { parseAlertScope, errorMatchesScope, describeAlertScope } from "../src/lib/alerts/scope";

async function setup() {
  const client = createClient({ url: ":memory:" });
  await initDb(client as never);
  // initDb runs before Phase 3 existed in this table, so add its columns the way production does.
  await ensurePhase3Schema(client as never);
  await client.execute(`INSERT INTO users (id, github_username) VALUES ('u_p3', 'phase3')`);
  await client.execute(
    `INSERT INTO projects (id, user_id, name, slug, telemetry_api_key) VALUES ('prj_p3', 'u_p3', 'P3', 'p3', 'key_p3')`
  );
  // Drizzle's node driver is used here; app code uses the web driver with the same schema.
  const db = drizzle(client, { schema }) as unknown as Parameters<typeof recordCrashIssueUser>[0];
  return { client, db };
}

async function insertIssue(
  client: ReturnType<typeof createClient>,
  fingerprint: string,
  lastRelease: string | null
) {
  await client.execute({
    sql: `INSERT INTO crash_issues (id, project_id, fingerprint, error_name, last_release, first_release)
          VALUES (?, 'prj_p3', ?, 'TypeError', ?, ?)`,
    args: [`iss_prj_p3_${fingerprint}`, fingerprint, lastRelease, lastRelease],
  });
}

test("ensurePhase3Schema adds missing columns on a drifted table and is idempotent", async () => {
  const client = createClient({ url: ":memory:" });
  await client.execute("CREATE TABLE projects (id TEXT PRIMARY KEY)");
  await client.execute("INSERT INTO projects (id) VALUES ('p')");
  await client.execute(
    "CREATE TABLE crash_issues (id TEXT PRIMARY KEY, project_id TEXT, fingerprint TEXT)"
  );
  await client.execute("CREATE TABLE alert_rules (id TEXT PRIMARY KEY, rule_type TEXT)");

  await ensurePhase3Schema(client as never);
  await ensurePhase3Schema(client as never);

  const issueCols = new Set(
    (await client.execute("PRAGMA table_info(crash_issues)")).rows.map((r) => String(r.name))
  );
  for (const col of ["first_release", "last_release", "affected_users"]) {
    assert.ok(issueCols.has(col), `missing crash_issues.${col}`);
  }
  const ruleCols = new Set(
    (await client.execute("PRAGMA table_info(alert_rules)")).rows.map((r) => String(r.name))
  );
  assert.ok(ruleCols.has("scope_type"));
  assert.ok(ruleCols.has("scope_value"));

  // The user table exists and accepts the composite-key insert the write path uses.
  await client.execute(
    "INSERT INTO crash_issue_users (project_id, fingerprint, user_hash) VALUES ('p', 'f', 'h')"
  );
  client.close();
});

test("buildCrashUserHash is null without a usable user and never returns the raw ID", async () => {
  const base = { secret: "s3cret", projectId: "prj_a" };
  assert.equal(await buildCrashUserHash({ ...base, userId: null }), null);
  assert.equal(await buildCrashUserHash({ ...base, userId: "   " }), null);
  assert.equal(await buildCrashUserHash({ ...base, userId: "Anonymous" }), null);
  assert.equal(await buildCrashUserHash({ secret: "", projectId: "prj_a", userId: "alice" }), null);

  const hash = await buildCrashUserHash({ ...base, userId: "alice@example.com" });
  assert.match(hash ?? "", /^[0-9a-f]{32}$/);
  assert.ok(!String(hash).includes("alice"));

  // Stable for the same user; different for another user or another project.
  assert.equal(await buildCrashUserHash({ ...base, userId: "alice@example.com" }), hash);
  assert.notEqual(await buildCrashUserHash({ ...base, userId: "bob" }), hash);
  assert.notEqual(
    await buildCrashUserHash({ secret: "s3cret", projectId: "prj_b", userId: "alice@example.com" }),
    hash
  );
});

test("recordCrashIssueUser counts each distinct user once per issue", async () => {
  const { client, db } = await setup();
  await insertIssue(client, "fp1", "1.0.0");

  assert.equal(await recordCrashIssueUser(db, "prj_p3", "fp1", "hash_a"), true);
  assert.equal(await recordCrashIssueUser(db, "prj_p3", "fp1", "hash_a"), false);
  assert.equal(await recordCrashIssueUser(db, "prj_p3", "fp1", "hash_b"), true);

  const issue = await client.execute(
    "SELECT affected_users FROM crash_issues WHERE id = 'iss_prj_p3_fp1'"
  );
  assert.equal(Number(issue.rows[0].affected_users), 2);
  const rows = await client.execute(
    "SELECT COUNT(*) AS n FROM crash_issue_users WHERE fingerprint = 'fp1'"
  );
  assert.equal(Number(rows.rows[0].n), 2);
  client.close();
});

test("countNewAffectedUsers dedupes a user across issues and respects scope and window", async () => {
  const { client } = await setup();
  await insertIssue(client, "fpA", "2.0.0");
  await insertIssue(client, "fpB", "1.0.0");

  const recent = new Date().toISOString();
  const old = "2020-01-01T00:00:00.000Z";
  const windowStart = new Date(Date.now() - 60_000).toISOString();
  const insert = (fp: string, user: string, at: string) =>
    client.execute({
      sql: `INSERT INTO crash_issue_users (project_id, fingerprint, user_hash, first_seen_at)
            VALUES ('prj_p3', ?, ?, ?)`,
      args: [fp, user, at],
    });
  // u1 hits both issues: must count once project-wide. u2 is old and falls outside the window.
  await insert("fpA", "u1", recent);
  await insert("fpB", "u1", recent);
  await insert("fpA", "u2", old);
  await insert("fpB", "u3", recent);

  const project = { scopeType: null, scopeValue: null };
  assert.equal(await countNewAffectedUsers(client as never, "prj_p3", windowStart, project), 2);

  const issueA = { scopeType: "issue" as const, scopeValue: "fpA" };
  assert.equal(await countNewAffectedUsers(client as never, "prj_p3", windowStart, issueA), 1);

  // Release scope counts users on issues whose last release is 2.0.0 (only fpA).
  const release2 = { scopeType: "release" as const, scopeValue: "2.0.0" };
  assert.equal(await countNewAffectedUsers(client as never, "prj_p3", windowStart, release2), 1);

  const release1 = { scopeType: "release" as const, scopeValue: "1.0.0" };
  assert.equal(await countNewAffectedUsers(client as never, "prj_p3", windowStart, release1), 2);
  client.close();
});

test("parseAlertScope validates input and errorMatchesScope filters events", () => {
  assert.deepEqual(parseAlertScope({}), { ok: true, scope: { scopeType: null, scopeValue: null } });
  assert.deepEqual(parseAlertScope({ scopeType: "release", scopeValue: " 1.2.3 " }), {
    ok: true,
    scope: { scopeType: "release", scopeValue: "1.2.3" },
  });
  assert.equal(parseAlertScope({ scopeType: "tag", scopeValue: "x" }).ok, false);
  assert.equal(parseAlertScope({ scopeType: "issue" }).ok, false);
  assert.equal(parseAlertScope({ scopeValue: "x" }).ok, false);

  const release = { scopeType: "release" as const, scopeValue: "1.2.3" };
  assert.equal(errorMatchesScope({ version: "1.2.3", fingerprint: "f" }, release), true);
  assert.equal(errorMatchesScope({ version: "1.2.4", fingerprint: "f" }, release), false);
  const issue = { scopeType: "issue" as const, scopeValue: "f" };
  assert.equal(errorMatchesScope({ version: null, fingerprint: "f" }, issue), true);
  assert.equal(errorMatchesScope({ version: null, fingerprint: "g" }, issue), false);
  assert.equal(errorMatchesScope({ version: null, fingerprint: null }, { scopeType: null, scopeValue: null }), true);

  assert.equal(describeAlertScope(release), "release 1.2.3");
  assert.equal(describeAlertScope({ scopeType: null, scopeValue: null }), "whole project");
});
