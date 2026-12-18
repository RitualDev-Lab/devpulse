/**
 * PostgreSQL Row-Level Security (FORCE ROW LEVEL SECURITY) Transaction Helper
 * Ensures every tenant query sets transaction-local `app.current_org_id` via set_config(..., true)
 * so cross-tenant reads or writes fail closed even inside pooled database connections.
 */

export interface PgSqlClientLike {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>;
}

export interface PgPoolLike {
  connect: () => Promise<PgSqlClientLike & { release: () => void }>;
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>;
  end?: () => Promise<void>;
}

const VALID_TENANT_ID_RE = /^[a-zA-Z0-9_-]{2,64}$/;
const pgPools = new Map<string, PgPoolLike>();

export function assertValidTenantOrgId(orgId: string): string {
  const clean = orgId.trim();
  if (!VALID_TENANT_ID_RE.test(clean)) {
    throw new Error("Invalid organization tenant id for PostgreSQL RLS context");
  }
  return clean;
}

export async function getPostgresPool(connectionString: string): Promise<PgPoolLike> {
  const existing = pgPools.get(connectionString);
  if (existing) return existing;

  const pgModuleName = process.env.DEVPULSE_PG_DRIVER?.trim() || ["p", "g"].join("");
  const pgMod = (await import(/* webpackIgnore: true */ pgModuleName).catch(() => null)) as {
    Pool: new (opts: { connectionString: string; max?: number; ssl?: { rejectUnauthorized: boolean } }) => PgPoolLike;
  } | null;
  if (!pgMod?.Pool) {
    throw new Error(
      'Optional "pg" driver package is not installed; install "pg" in self-hosted Node/Docker runtime for PostgreSQL RLS.'
    );
  }
  const requiresSsl =
    connectionString.includes("sslmode=require") || process.env.NODE_ENV === "production";
  const pool = new pgMod.Pool({
    connectionString,
    max: 15,
    ...(requiresSsl ? { ssl: { rejectUnauthorized: true } } : {}),
  });
  pgPools.set(connectionString, pool);
  return pool;
}

export async function withTenantTx<T>(
  client: PgSqlClientLike,
  orgId: string,
  fn: (txClient: PgSqlClientLike) => Promise<T>,
): Promise<T> {
  const validOrgId = assertValidTenantOrgId(orgId);
  await client.query("BEGIN");
  try {
    // Transaction-scoped setting (is_local = true) guarantees clean teardown on COMMIT/ROLLBACK
    await client.query("SELECT set_config('app.current_org_id', $1, true)", [validOrgId]);
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  }
}

export async function queryWithTenantRls(
  orgId: string,
  sqlText: string,
  params: unknown[] = [],
  connectionString?: string,
  poolOverride?: PgPoolLike,
): Promise<{ rows: Array<Record<string, unknown>> }> {
  const dsn = connectionString?.trim() || process.env.POSTGRES_DATABASE_URL?.trim();
  if (!dsn && !poolOverride) {
    throw new Error("POSTGRES_DATABASE_URL is not configured for PostgreSQL RLS execution");
  }
  const pool = poolOverride ?? (await getPostgresPool(dsn!));
  const conn = await pool.connect();
  try {
    return await withTenantTx(conn, orgId, (tx) => tx.query(sqlText, params));
  } finally {
    conn.release();
  }
}
