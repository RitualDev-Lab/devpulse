import type { client as DefaultClientType } from "@/db";

/**
 * Phase 3 (error tracking) additions. `initDb()` never runs against live databases created
 * earlier, so each column is added only when `PRAGMA table_info` shows it missing. Every
 * statement is additive: no existing column is changed or dropped.
 */
const CRASH_ISSUE_COLUMNS: ReadonlyArray<readonly [name: string, ddl: string]> = [
  ["first_release", "TEXT"],
  ["last_release", "TEXT"],
  ["affected_users", "INTEGER DEFAULT 0 NOT NULL"],
];

const ALERT_RULE_COLUMNS: ReadonlyArray<readonly [name: string, ddl: string]> = [
  ["scope_type", "TEXT"],
  ["scope_value", "TEXT"],
];

const CRASH_ISSUE_USERS_TABLE = `CREATE TABLE IF NOT EXISTS crash_issue_users (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    fingerprint TEXT NOT NULL,
    user_hash TEXT NOT NULL,
    first_seen_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
    PRIMARY KEY (project_id, fingerprint, user_hash)
  )`;

let ensured = false;
let inflight: Promise<void> | null = null;

/**
 * Adds Phase 3 columns and the `crash_issue_users` table when they are missing.
 * Failures are logged and rethrown. Once it succeeds on the default client, it is a no-op.
 */
export async function ensurePhase3Schema(targetClient?: typeof DefaultClientType): Promise<void> {
  const isDefaultClient = !targetClient;
  if (isDefaultClient && ensured) return;
  if (isDefaultClient && inflight) return inflight;
  const run = runEnsure(targetClient).then(() => {
    if (isDefaultClient) ensured = true;
  });
  if (isDefaultClient) {
    inflight = run.finally(() => {
      inflight = null;
    });
    return inflight;
  }
  return run;
}

async function addMissingColumns(
  client: typeof DefaultClientType,
  table: string,
  columns: ReadonlyArray<readonly [name: string, ddl: string]>,
): Promise<void> {
  const info = await client.execute(`PRAGMA table_info(${table})`);
  const existing = new Set(info.rows.map((row) => String(row.name)));
  for (const [name, ddl] of columns) {
    if (existing.has(name)) continue;
    try {
      await client.execute(`ALTER TABLE ${table} ADD COLUMN ${name} ${ddl}`);
      console.warn(`[schema] added missing ${table}.${name}`);
    } catch (err) {
      console.error(`[schema] failed to add ${table}.${name}`, err);
      throw err;
    }
  }
}

async function runEnsure(targetClient?: typeof DefaultClientType): Promise<void> {
  const client = targetClient ?? (await import("@/db")).client;
  await addMissingColumns(client, "crash_issues", CRASH_ISSUE_COLUMNS);
  await addMissingColumns(client, "alert_rules", ALERT_RULE_COLUMNS);
  await client.execute(CRASH_ISSUE_USERS_TABLE);
}
