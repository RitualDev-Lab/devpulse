import test from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@libsql/client";

import { ensureProjectsColumns, PROJECTS_MIGRATION_COLUMNS } from "../src/db/ensure-projects-columns";

async function columnNames(client: ReturnType<typeof createClient>) {
  const info = await client.execute("PRAGMA table_info(projects)");
  return new Set(info.rows.map((row) => String(row.name)));
}

test("adds projects columns missing from a drifted live table and is idempotent", async () => {
  const client = createClient({ url: ":memory:" });
  // A live table created before ingest_sample_rate_bp and quota_alert_percent existed.
  await client.execute(
    "CREATE TABLE projects (id TEXT PRIMARY KEY, user_id TEXT, github_repo TEXT, name TEXT)"
  );

  await ensureProjectsColumns(client);
  const names = await columnNames(client);
  assert.ok(names.has("ingest_sample_rate_bp"));
  assert.ok(names.has("quota_alert_percent"));
  for (const [name] of PROJECTS_MIGRATION_COLUMNS) {
    assert.ok(names.has(name), `missing projects.${name}`);
  }

  // A second run adds nothing and does not throw "duplicate column".
  await ensureProjectsColumns(client);
  const again = await columnNames(client);
  assert.equal(again.size, names.size);

  // The failing SELECT from the production incident now succeeds.
  await client.execute({
    sql: `SELECT id, ingest_sample_rate_bp, quota_alert_percent FROM projects WHERE user_id = ? AND github_repo = ? LIMIT ?`,
    args: ["u", "r", 1],
  });
  client.close();
});

test("surfaces ALTER failures instead of swallowing them", async () => {
  const client = createClient({ url: ":memory:" });
  await client.execute("CREATE TABLE projects (id TEXT PRIMARY KEY)");
  const realExecute = client.execute.bind(client);
  const failing = Object.create(client) as typeof client;
  failing.execute = (async (stmt: unknown) => {
    const sql = typeof stmt === "string" ? stmt : (stmt as { sql: string }).sql;
    if (sql.startsWith("ALTER TABLE projects")) throw new Error("disk I/O error");
    return realExecute(stmt as never);
  }) as typeof client.execute;

  const originalError = console.error;
  console.error = () => {};
  try {
    await assert.rejects(ensureProjectsColumns(failing), /disk I\/O error/);
  } finally {
    console.error = originalError;
  }
  client.close();
});
