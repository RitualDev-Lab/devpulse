import type { client as DefaultClientType } from "@/db";

/**
 * Columns that `initDb()` adds to `projects` with ALTER statements. `initDb()` only runs at
 * seed and tenant provisioning, so a live database created before a column was added never
 * receives it. Queries that select the full `projects` row then fail. This list is the
 * recovery path: only columns missing from `PRAGMA table_info(projects)` are added.
 */
export const PROJECTS_MIGRATION_COLUMNS: ReadonlyArray<readonly [name: string, ddl: string]> = [
  ["discord_webhook_url", "TEXT"],
  ["slack_webhook_url", "TEXT"],
  ["telegram_bot_token", "TEXT"],
  ["telegram_chat_id", "TEXT"],
  ["stripe_api_key", "TEXT"],
  ["dodo_payments_api_key", "TEXT"],
  ["dodo_payments_environment", "TEXT DEFAULT 'live'"],
  ["github_sponsors_username", "TEXT"],
  ["rust_crate", "TEXT"],
  ["mcp_allowed_tools_json", "TEXT"],
  ["go_module", "TEXT"],
  ["docker_image", "TEXT"],
  ["generic_webhook_url", "TEXT"],
  ["pagerduty_routing_key", "TEXT"],
  ["organization_id", "TEXT"],
  ["notification_email", "TEXT"],
  ["email_provider", "TEXT DEFAULT 'resend'"],
  ["email_api_key_encrypted", "TEXT"],
  ["digest_enabled", "INTEGER DEFAULT 0 NOT NULL"],
  ["last_digest_sent_at", "TEXT"],
  ["stack_preset", "TEXT DEFAULT 'saas' NOT NULL"],
  ["npm_token_encrypted", "TEXT"],
  ["github_token_encrypted", "TEXT"],
  ["workspace_id", "TEXT"],
  ["opsgenie_api_key_encrypted", "TEXT"],
  ["teams_webhook_url", "TEXT"],
  ["public_write_key", "TEXT"],
  ["ingest_sample_rate_bp", "INTEGER DEFAULT 10000 NOT NULL"],
  ["quota_alert_percent", "INTEGER DEFAULT 80 NOT NULL"],
  ["enabled_modules_json", "TEXT"],
];

let ensured = false;
let inflight: Promise<void> | null = null;

/**
 * Adds any `projects` column from PROJECTS_MIGRATION_COLUMNS that the live table lacks.
 * Failures are logged and rethrown so the caller sees them. They are never swallowed.
 * Once it succeeds on the default client, it is a no-op for the rest of the process.
 */
export async function ensureProjectsColumns(targetClient?: typeof DefaultClientType): Promise<void> {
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

async function runEnsure(targetClient?: typeof DefaultClientType): Promise<void> {
  const client = targetClient ?? (await import("@/db")).client;

  const info = await client.execute("PRAGMA table_info(projects)");
  const existing = new Set(info.rows.map((row) => String(row.name)));

  for (const [name, ddl] of PROJECTS_MIGRATION_COLUMNS) {
    if (existing.has(name)) continue;
    try {
      await client.execute(`ALTER TABLE projects ADD COLUMN ${name} ${ddl}`);
      console.warn(`[schema] added missing projects.${name}`);
    } catch (err) {
      console.error(`[schema] failed to add projects.${name}`, err);
      throw err;
    }
  }
}
