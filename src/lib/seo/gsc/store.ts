import type { Client } from "@libsql/client";

export type SearchConsoleConnection = {
  projectId: string;
  userId: string;
  googleEmail: string | null;
  siteUrl: string | null;
  scopes: string | null;
  createdAt: string | null;
  lastSyncedAt: string | null;
};

export type SearchConsoleSaveInput = {
  projectId: string;
  userId: string;
  googleEmail: string | null;
  refreshTokenEnc: string;
  scopes: string | null;
};

const schemaByClient = new WeakMap<Client, Promise<void>>();

/** Creates `search_console_connections` if missing. Same DDL as the production table; idempotent. */
export function ensureSearchConsoleSchema(client: Client): Promise<void> {
  let pending = schemaByClient.get(client);
  if (!pending) {
    pending = (async () => {
      await client.execute(`CREATE TABLE IF NOT EXISTS search_console_connections (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL,
        google_email TEXT,
        site_url TEXT NOT NULL,
        refresh_token_enc TEXT NOT NULL,
        scopes TEXT,
        created_at TEXT DEFAULT (CURRENT_TIMESTAMP),
        last_synced_at TEXT,
        UNIQUE(project_id)
      )`);
    })();
    schemaByClient.set(client, pending);
    pending.catch(() => schemaByClient.delete(client));
  }
  return pending;
}

function toConnection(row: Record<string, unknown>): SearchConsoleConnection {
  const site = typeof row.site_url === "string" && row.site_url.length > 0 ? row.site_url : null;
  return {
    projectId: String(row.project_id),
    userId: String(row.user_id),
    googleEmail: typeof row.google_email === "string" ? row.google_email : null,
    siteUrl: site,
    scopes: typeof row.scopes === "string" ? row.scopes : null,
    createdAt: typeof row.created_at === "string" ? row.created_at : null,
    lastSyncedAt: typeof row.last_synced_at === "string" ? row.last_synced_at : null,
  };
}

export async function loadSearchConsoleConnection(
  client: Client,
  projectId: string
): Promise<SearchConsoleConnection | null> {
  await ensureSearchConsoleSchema(client);
  const result = await client.execute({
    sql: `SELECT project_id, user_id, google_email, site_url, scopes, created_at, last_synced_at
          FROM search_console_connections WHERE project_id = ?`,
    args: [projectId],
  });
  const row = result.rows[0];
  return row ? toConnection(row as unknown as Record<string, unknown>) : null;
}

/** Returns the sealed refresh token. Only server routes that call Google should read it. */
export async function loadSearchConsoleRefreshToken(client: Client, projectId: string): Promise<string | null> {
  await ensureSearchConsoleSchema(client);
  const result = await client.execute({
    sql: `SELECT refresh_token_enc FROM search_console_connections WHERE project_id = ?`,
    args: [projectId],
  });
  const value = result.rows[0]?.refresh_token_enc;
  return typeof value === "string" ? value : null;
}

/** Inserts or replaces the project's connection. A reconnect clears the chosen site. */
export async function saveSearchConsoleConnection(client: Client, input: SearchConsoleSaveInput): Promise<void> {
  await ensureSearchConsoleSchema(client);
  await client.execute({
    sql: `INSERT INTO search_console_connections
            (id, project_id, user_id, google_email, site_url, refresh_token_enc, scopes, created_at, last_synced_at)
          VALUES (?, ?, ?, ?, '', ?, ?, CURRENT_TIMESTAMP, NULL)
          ON CONFLICT(project_id) DO UPDATE SET
            user_id = excluded.user_id,
            google_email = excluded.google_email,
            site_url = '',
            refresh_token_enc = excluded.refresh_token_enc,
            scopes = excluded.scopes,
            last_synced_at = NULL`,
    args: [
      `gsc_${crypto.randomUUID()}`,
      input.projectId,
      input.userId,
      input.googleEmail,
      input.refreshTokenEnc,
      input.scopes,
    ],
  });
}

/** Sets the Search Console property. Returns false when the project has no connection. */
export async function selectSearchConsoleSite(client: Client, projectId: string, siteUrl: string): Promise<boolean> {
  await ensureSearchConsoleSchema(client);
  const result = await client.execute({
    sql: `UPDATE search_console_connections SET site_url = ? WHERE project_id = ?`,
    args: [siteUrl, projectId],
  });
  return result.rowsAffected > 0;
}

export async function deleteSearchConsoleConnection(client: Client, projectId: string): Promise<void> {
  await ensureSearchConsoleSchema(client);
  await client.execute({
    sql: `DELETE FROM search_console_connections WHERE project_id = ?`,
    args: [projectId],
  });
}

export async function loadBacklinkSnapshot(client: Client, projectId: string): Promise<unknown | null> {
  const result = await client.execute({
    sql: `SELECT payload_json FROM project_snapshots WHERE project_id = ? AND snapshot_key = 'gsc_backlinks' LIMIT 1`,
    args: [projectId],
  });
  const raw = result.rows[0]?.payload_json;
  if (typeof raw !== "string") return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function saveBacklinkSnapshot(client: Client, projectId: string, payload: unknown): Promise<void> {
  await client.execute({
    sql: `INSERT INTO project_snapshots (id, project_id, snapshot_key, payload_json, updated_at)
          VALUES (?, ?, 'gsc_backlinks', ?, CURRENT_TIMESTAMP)
          ON CONFLICT(project_id, snapshot_key) DO UPDATE SET
            payload_json = excluded.payload_json,
            updated_at = CURRENT_TIMESTAMP`,
    args: [`gscb_${crypto.randomUUID()}`, projectId, JSON.stringify(payload)],
  });
}
