import { createClient, type Client } from "@libsql/client/web";
import { drizzle } from "drizzle-orm/libsql/web";
import { eq } from "drizzle-orm";
import * as schema from "@/db/schema";
import type { client as SharedClientType, db as SharedDbType } from "@/db";
import { tenantDatabases } from "@/db/schema";
import { initDb } from "@/db/setup";
import { ensurePhase4Schema } from "@/db/ensure-phase4-schema";
import { decryptSecret, encryptSecret } from "@/lib/security/crypto";
import {
  isClickHouseScaleReadEnabled,
  queryClickHouseReadOnly,
  resolveClickHouseEndpointUrl,
} from "@/db/enterprise-adapter";
import { getPostgresPool, type PgPoolLike, withTenantTx } from "@/db/postgres-rls";
import {
  DEFAULT_EXPLORE_MAX_LIMIT,
  DEFAULT_EXPLORE_TIMEOUT_MS,
  validateReadOnlySelectSql,
} from "@/lib/analytics/nl-explorer";

async function getSharedDbAndClient(): Promise<{
  db: typeof SharedDbType;
  client: typeof SharedClientType;
}> {
  const mod = await import("@/db");
  return { db: mod.db, client: mod.client };
}

async function getSharedDb(): Promise<typeof SharedDbType> {
  return (await getSharedDbAndClient()).db;
}

export type TenantIsolationMode = "shared" | "dedicated_turso" | "postgres_rls";

export interface TenantDatabaseDescriptor {
  organizationId: string;
  isolationMode: TenantIsolationMode;
  tursoDatabaseName: string | null;
  tursoDatabaseUrl: string | null;
  tursoRegion: string | null;
  status: string;
}

const tenantDbCache = new Map<
  string,
  { db: typeof SharedDbType; rawClient?: Client; mode: TenantIsolationMode; expiresAt: number }
>();

const CACHE_TTL_MS = 5 * 60 * 1000;

export function clearTenantDatabaseCache(organizationId?: string): void {
  if (organizationId) tenantDbCache.delete(organizationId);
  else tenantDbCache.clear();
}

export async function getTenantDatabaseDescriptor(
  organizationId: string
): Promise<TenantDatabaseDescriptor> {
  const sharedDb = await getSharedDb();
  const [row] = await sharedDb
    .select()
    .from(tenantDatabases)
    .where(eq(tenantDatabases.organizationId, organizationId))
    .limit(1);

  if (!row) {
    return {
      organizationId,
      isolationMode: "shared",
      tursoDatabaseName: null,
      tursoDatabaseUrl: null,
      tursoRegion: null,
      status: "active",
    };
  }

  return {
    organizationId: row.organizationId,
    isolationMode: row.isolationMode,
    tursoDatabaseName: row.tursoDatabaseName,
    tursoDatabaseUrl: row.tursoDatabaseUrl,
    tursoRegion: row.tursoRegion,
    status: row.status,
  };
}

/**
 * Resolves a Drizzle database client scoped to a B2B organization:
 * returns the dedicated Turso libSQL database when provisioned & active, or shared `db` otherwise.
 */
export async function getDbForOrganization(
  organizationId?: string | null
): Promise<{ db: typeof SharedDbType; rawClient?: Client; isolationMode: TenantIsolationMode }> {
  const shared = await getSharedDbAndClient();
  if (!organizationId) {
    return { db: shared.db, rawClient: shared.client, isolationMode: "shared" };
  }

  const cached = tenantDbCache.get(organizationId);
  if (cached && cached.expiresAt > Date.now()) {
    return {
      db: cached.db,
      rawClient: cached.rawClient || shared.client,
      isolationMode: cached.mode,
    };
  }

  const [row] = await shared.db
    .select()
    .from(tenantDatabases)
    .where(eq(tenantDatabases.organizationId, organizationId))
    .limit(1);

  if (!row || row.isolationMode !== "dedicated_turso" || row.status !== "active" || !row.tursoDatabaseUrl) {
    const mode = row?.isolationMode || "shared";
    tenantDbCache.set(organizationId, {
      db: shared.db,
      rawClient: shared.client,
      mode,
      expiresAt: Date.now() + CACHE_TTL_MS,
    });
    return { db: shared.db, rawClient: shared.client, isolationMode: mode };
  }

  const token = await decryptSecret(row.tursoAuthTokenEncrypted).catch(() => null);
  if (!token) {
    return { db: shared.db, rawClient: shared.client, isolationMode: "shared" };
  }

  const isolatedClient = createClient({
    url: row.tursoDatabaseUrl,
    authToken: token,
  });
  const isolatedDb = drizzle(isolatedClient, { schema }) as unknown as typeof SharedDbType;

  tenantDbCache.set(organizationId, {
    db: isolatedDb,
    rawClient: isolatedClient,
    mode: "dedicated_turso",
    expiresAt: Date.now() + CACHE_TTL_MS,
  });

  return { db: isolatedDb, rawClient: isolatedClient, isolationMode: "dedicated_turso" };
}

export function translateQMarksToPgParams(sqlText: string): string {
  let idx = 0;
  let inSingleQuote = false;
  let out = "";
  for (let i = 0; i < sqlText.length; i++) {
    const ch = sqlText[i];
    if (ch === "'" && sqlText[i - 1] !== "\\") {
      inSingleQuote = !inSingleQuote;
      out += ch;
    } else if (!inSingleQuote && ch === "?") {
      idx += 1;
      out += `$${idx}`;
    } else {
      out += ch;
    }
  }
  return out;
}

function translateQMarksToClickHouseParams(
  sqlText: string,
  args: string[],
): { sql: string; params: Record<string, string> } {
  let idx = 0;
  const params: Record<string, string> = {};
  const translated = sqlText.replace(/\?/g, () => {
    const key = `p${idx}`;
    params[key] = args[idx] ?? "";
    idx++;
    return `{${key}:String}`;
  });
  return { sql: `${translated.replace(/;+$/, "")} FORMAT JSON`, params };
}

/**
 * Executes an AST-validated, project-scoped read-only SQL query against ClickHouse (`readonly=1`),
 * PostgreSQL (`SET LOCAL TRANSACTION READ ONLY` + RLS), or tenant libSQL.
 */
export async function executeReadOnlyTenantSql(params: {
  organizationId?: string | null;
  projectId: string;
  parameterizedSql: string;
  args: string[];
  maxLimit?: number;
  timeoutMs?: number;
  pgPoolOverride?: PgPoolLike;
  fetchFn?: typeof fetch;
}): Promise<{
  columns: string[];
  rows: Array<Record<string, unknown>>;
  isolationMode: TenantIsolationMode;
  executionEngine?: "clickhouse_readonly" | "postgres_readonly" | "libsql_readonly";
}> {
  const maxLimit = params.maxLimit ?? DEFAULT_EXPLORE_MAX_LIMIT;
  const timeoutMs = params.timeoutMs ?? DEFAULT_EXPLORE_TIMEOUT_MS;

  const check = validateReadOnlySelectSql(params.parameterizedSql, { maxLimit });
  if (!check.valid) {
    throw new Error(check.reason || "SQL rejected by AST guardrail");
  }
  if (params.args.length === 0 || params.args[0] !== params.projectId) {
    throw new Error("Tenant query argument must bind the authenticated projectId");
  }

  if (
    isClickHouseScaleReadEnabled() &&
    (check.table === "unified_events" || check.table === "otel_spans" || check.table === "error_events")
  ) {
    const chUrl = resolveClickHouseEndpointUrl();
    if (chUrl) {
      const chQuery = translateQMarksToClickHouseParams(params.parameterizedSql, params.args);
      const chRes = await queryClickHouseReadOnly(
        chUrl,
        chQuery.sql,
        chQuery.params,
        params.fetchFn ?? fetch,
      ).catch(() => null);
      if (chRes) {
        const rows = (chRes.data || []).slice(0, maxLimit);
        return {
          columns: rows[0] ? Object.keys(rows[0]) : [],
          rows,
          isolationMode: "postgres_rls",
          executionEngine: "clickhouse_readonly",
        };
      }
    }
  }

  const resolved = await getDbForOrganization(params.organizationId);
  if (
    resolved.isolationMode === "postgres_rls" &&
    params.organizationId &&
    (process.env.POSTGRES_DATABASE_URL?.trim() || params.pgPoolOverride)
  ) {
    const pgSql = translateQMarksToPgParams(params.parameterizedSql);
    const pool =
      params.pgPoolOverride ??
      (await getPostgresPool(process.env.POSTGRES_DATABASE_URL!.trim()));
    const conn = await pool.connect();
    let pgRes: { rows: Array<Record<string, unknown>> };
    try {
      pgRes = await withTenantTx(conn, params.organizationId, async (tx) => {
        await tx.query("SET LOCAL TRANSACTION READ ONLY");
        return tx.query(pgSql, params.args);
      });
    } finally {
      conn.release();
    }
    const firstRow = pgRes.rows[0];
    return {
      columns: firstRow ? Object.keys(firstRow) : [],
      rows: pgRes.rows.slice(0, maxLimit),
      isolationMode: "postgres_rls",
      executionEngine: "postgres_readonly",
    };
  }

  const targetClient = resolved.rawClient || (await getSharedDbAndClient()).client;

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      targetClient.execute({
        sql: params.parameterizedSql,
        args: params.args,
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Explorer query exceeded ${timeoutMs}ms timeout`)),
          timeoutMs
        );
      }),
    ]);

    return {
      columns: [...(result.columns || [])],
      rows: (result.rows || []).slice(0, maxLimit) as unknown as Array<Record<string, unknown>>,
      isolationMode: resolved.isolationMode,
      executionEngine: "libsql_readonly",
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function isValidLibsqlDatabaseUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return u.protocol === "libsql:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Provisions or registers a dedicated B2B Turso libSQL database (or configures Postgres RLS isolation).
 */
export async function provisionTenantDatabase(params: {
  organizationId: string;
  orgSlug: string;
  isolationMode: TenantIsolationMode;
  tursoDatabaseUrl?: string | null;
  tursoAuthToken?: string | null;
  tursoRegion?: string | null;
  initializeSchema?: boolean;
  strictSchemaInit?: boolean;
}): Promise<TenantDatabaseDescriptor & { schemaInitialized?: boolean }> {
  let finalUrl = params.tursoDatabaseUrl?.trim() || null;
  let finalToken = params.tursoAuthToken?.trim() || null;
  let dbName: string | null = null;
  const region = (params.tursoRegion || "iad").trim();

  if (params.isolationMode === "dedicated_turso" && (!finalUrl || !finalToken)) {
    const apiToken = process.env.TURSO_API_TOKEN?.trim();
    const tursoOrg = process.env.TURSO_PLATFORM_ORG?.trim();
    if (!apiToken || !tursoOrg) {
      throw new Error(
        "Provide explicit tursoDatabaseUrl + tursoAuthToken, or configure TURSO_API_TOKEN & TURSO_PLATFORM_ORG"
      );
    }

    const cleanSlug = params.orgSlug.toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 24);
    dbName = `devpulse-org-${cleanSlug}-${params.organizationId.slice(-6).toLowerCase()}`;
    const createRes = await fetch(
      `https://api.turso.tech/v1/organizations/${encodeURIComponent(tursoOrg)}/databases`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${apiToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          name: dbName,
          group: process.env.TURSO_DB_GROUP || "default",
        }),
      }
    );
    if (!createRes.ok) {
      throw new Error(`Turso database provisioning failed (${createRes.status})`);
    }
    const created = (await createRes.json()) as { database?: { Hostname?: string } };
    const hostname = created.database?.Hostname;
    if (!hostname) throw new Error("Turso provisioning response missing database Hostname");
    finalUrl = `libsql://${hostname}`;

    const tokRes = await fetch(
      `https://api.turso.tech/v1/organizations/${encodeURIComponent(tursoOrg)}/databases/${encodeURIComponent(dbName)}/auth/tokens`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${apiToken}` },
      }
    );
    if (!tokRes.ok) {
      throw new Error(`Turso auth token issuance failed (${tokRes.status})`);
    }
    const tokJson = (await tokRes.json()) as { jwt?: string };
    if (!tokJson.jwt) throw new Error("Turso token response missing jwt");
    finalToken = tokJson.jwt;
  }

  if (params.isolationMode === "dedicated_turso") {
    if (!finalUrl || !isValidLibsqlDatabaseUrl(finalUrl) || !finalToken) {
      throw new Error("Dedicated Turso mode requires valid libsql:// or https:// URL and token");
    }
  }

  let schemaInitialized = false;
  if (params.isolationMode === "dedicated_turso" && finalUrl && finalToken && params.initializeSchema !== false) {
    try {
      const tenantClient = createClient({ url: finalUrl, authToken: finalToken });
      await ensureTenantDatabaseSchema(tenantClient);
      schemaInitialized = true;
    } catch (err) {
      if (params.strictSchemaInit) throw err;
      console.warn("provisionTenantDatabase schema initialization warning:", err);
    }
  }

  const encryptedToken = finalToken ? await encryptSecret(finalToken) : null;
  const nowIso = new Date().toISOString();
  const id = `tdb_${params.organizationId}`;

  const sharedDb = await getSharedDb();
  await sharedDb
    .insert(tenantDatabases)
    .values({
      id,
      organizationId: params.organizationId,
      isolationMode: params.isolationMode,
      tursoDatabaseName: dbName,
      tursoDatabaseUrl: finalUrl,
      tursoAuthTokenEncrypted: encryptedToken,
      tursoRegion: region,
      status: "active",
      createdAt: nowIso,
      updatedAt: nowIso,
    })
    .onConflictDoUpdate({
      target: tenantDatabases.organizationId,
      set: {
        isolationMode: params.isolationMode,
        tursoDatabaseName: dbName,
        tursoDatabaseUrl: finalUrl,
        ...(encryptedToken ? { tursoAuthTokenEncrypted: encryptedToken } : {}),
        tursoRegion: region,
        status: "active",
        updatedAt: nowIso,
      },
    });

  clearTenantDatabaseCache(params.organizationId);
  return {
    organizationId: params.organizationId,
    isolationMode: params.isolationMode,
    tursoDatabaseName: dbName,
    tursoDatabaseUrl: finalUrl,
    tursoRegion: region,
    status: "active",
    schemaInitialized,
  };
}

/**
 * Ensures full DevPulse SQLite/libSQL tables and Phase 4+ migration columns exist
 * on a provisioned per-workspace Turso database instance.
 */
export async function ensureTenantDatabaseSchema(targetClient: Client): Promise<void> {
  await initDb(targetClient as unknown as typeof SharedClientType);
  await ensurePhase4Schema(targetClient as unknown as typeof SharedClientType);
}
