import { AsyncLocalStorage } from "node:async_hooks";
import { is, SQL } from "drizzle-orm";
import { getTableConfig, SQLiteTable } from "drizzle-orm/sqlite-core";
import type { Client, InArgs, InStatement, InValue, ResultSet, Row, Transaction, TransactionMode } from "@libsql/client";
import * as schema from "./schema";
import {
  assertValidTenantOrgId,
  getPostgresPool,
  withTenantTx,
  type PgPoolLike,
  type PgSqlClientLike,
} from "./postgres-rls";

const tenantOrgStorage = new AsyncLocalStorage<string>();

/**
 * Runs a server-side request or job with an organization tenant context bound to AsyncLocalStorage.
 * Every Postgres OLTP query executed inside `fn` runs inside `withTenantTx` with
 * `SELECT set_config('app.current_org_id', $1, true)` so FORCE ROW LEVEL SECURITY isolates tenants.
 */
export function runWithTenantOrgContext<T>(orgId: string, fn: () => Promise<T>): Promise<T> {
  const validOrgId = assertValidTenantOrgId(orgId);
  return tenantOrgStorage.run(validOrgId, fn);
}

/**
 * Returns the active tenant organization id from AsyncLocalStorage (or explicit default env).
 */
export function getActiveTenantOrgId(fallbackOrgId?: string): string | undefined {
  const scoped = tenantOrgStorage.getStore();
  if (scoped) return scoped;
  const fallback = fallbackOrgId?.trim() || process.env.DEVPULSE_DEFAULT_PG_ORG_ID?.trim();
  return fallback || undefined;
}

interface PgQueryFieldMeta {
  name: string;
  dataTypeID?: number;
}

interface PgQueryResultLike {
  rows: Array<Record<string, unknown>>;
  fields?: PgQueryFieldMeta[];
  rowCount?: number | null;
}

export interface PostgresOltpOptions {
  connectionString?: string;
  poolOverride?: PgPoolLike;
  defaultOrgId?: string;
  autoEnsureSchema?: boolean;
}

function normalizeStatement(stmt: InStatement): { sql: string; args: InValue[] } {
  if (typeof stmt === "string") {
    return { sql: stmt, args: [] };
  }
  const rawArgs = stmt.args;
  if (!rawArgs) {
    return { sql: stmt.sql, args: [] };
  }
  if (Array.isArray(rawArgs)) {
    return { sql: stmt.sql, args: rawArgs };
  }
  // Convert named parameters (:name, @name, $name) deterministically if passed as record
  const record = rawArgs as Record<string, InValue>;
  const ordered: InValue[] = [];
  const rewrittenSql = stmt.sql.replace(/[:@$]([a-zA-Z_][a-zA-Z0-9_]*)/g, (full, key: string) => {
    if (Object.prototype.hasOwnProperty.call(record, key)) {
      ordered.push(record[key]);
      return "?";
    }
    return full;
  });
  return { sql: rewrittenSql, args: ordered };
}

function coercePgArg(arg: InValue): unknown {
  if (arg === undefined) return null;
  if (typeof arg === "bigint") {
    return Number.isSafeInteger(Number(arg)) ? Number(arg) : arg.toString();
  }
  if (typeof arg === "boolean") {
    return arg ? 1 : 0;
  }
  if (arg instanceof Date) {
    return Math.floor(arg.getTime() / 1000);
  }
  if (arg instanceof Uint8Array || arg instanceof ArrayBuffer) {
    return Buffer.from(arg instanceof ArrayBuffer ? new Uint8Array(arg) : arg);
  }
  return arg;
}

/**
 * Replaces positional `?` parameters with `$1, $2, ...` without altering `?` inside string literals or quoted identifiers.
 */
export function translateSqlitePlaceholdersToPg(sqlText: string): string {
  let out = "";
  let idx = 1;
  let inSingle = false;
  let inDouble = false;

  for (let i = 0; i < sqlText.length; i += 1) {
    const ch = sqlText[i];
    if (ch === "'" && !inDouble) {
      out += ch;
      if (inSingle && sqlText[i + 1] === "'") {
        out += "'";
        i += 1;
      } else {
        inSingle = !inSingle;
      }
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      out += ch;
      continue;
    }
    if (ch === "?" && !inSingle && !inDouble) {
      out += `$${idx++}`;
      continue;
    }
    out += ch;
  }
  return out;
}

/**
 * Translates SQLite/libSQL queries and inspection pragmas into PostgreSQL-compatible SQL + args.
 */
export function adaptSqliteStatementToPg(
  rawSql: string,
  rawArgs: InValue[] = [],
): { sql: string; params: unknown[] } {
  const trimmed = rawSql.trim();

  // PRAGMA table_info(table) -> PostgreSQL information_schema.columns
  const pragmaMatch = /^PRAGMA\s+table_info\(\s*["'`]?([a-zA-Z_][a-zA-Z0-9_]*)["'`]?\s*\)\s*;?$/i.exec(trimmed);
  if (pragmaMatch) {
    return {
      sql: `SELECT column_name AS name, data_type AS type, CASE WHEN is_nullable = 'NO' THEN 1 ELSE 0 END AS "notnull", column_default AS dflt_value, 0 AS pk FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position`,
      params: [pragmaMatch[1]],
    };
  }

  // sqlite_master -> information_schema.tables
  if (/\bsqlite_master\b/i.test(trimmed)) {
    const tblMatch = /name\s*=\s*'([^']+)'/i.exec(trimmed);
    if (tblMatch) {
      return {
        sql: `SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public' AND table_name = $1`,
        params: [tblMatch[1]],
      };
    }
    return {
      sql: `SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public'`,
      params: [],
    };
  }

  if (/^SELECT\s+changes\(\)\s*;?$/i.test(trimmed) || /^SELECT\s+last_insert_rowid\(\)\s*;?$/i.test(trimmed)) {
    return { sql: "SELECT 0 AS value", params: [] };
  }

  let sqlText = rawSql;

  // Handle SQLite DDL idioms when bootstrap scripts pass through
  if (/^\s*CREATE\s+TABLE\b/i.test(sqlText)) {
    sqlText = sqlText
      .replace(/\bINTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT\b/gi, "BIGSERIAL PRIMARY KEY")
      .replace(/\bAUTOINCREMENT\b/gi, "")
      .replace(/\bDATETIME\s*\(\s*'now'\s*\)/gi, "NOW()")
      .replace(/\bBLOB\b/gi, "BYTEA")
      .replace(/\bREAL\b/gi, "DOUBLE PRECISION");
  }

  // INSERT OR IGNORE -> INSERT ... ON CONFLICT DO NOTHING
  const hasInsertOrIgnore = /^\s*INSERT\s+OR\s+IGNORE\s+INTO\b/i.test(sqlText);
  if (hasInsertOrIgnore) {
    sqlText = sqlText.replace(/^\s*INSERT\s+OR\s+IGNORE\s+INTO\b/i, "INSERT INTO");
    if (!/\bON\s+CONFLICT\b/i.test(sqlText)) {
      sqlText = sqlText.replace(/;\s*$/, "") + " ON CONFLICT DO NOTHING";
    }
  }

  // SQLite datetime('now') expressions in queries/updates
  sqlText = sqlText.replace(/\bdatetime\(\s*'now'\s*\)/gi, "NOW()");

  return {
    sql: translateSqlitePlaceholdersToPg(sqlText),
    params: rawArgs.map(coercePgArg),
  };
}

function coercePgCellValue(value: unknown, dataTypeID?: number): InValue {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    return Math.floor(value.getTime() / 1000);
  }
  if (typeof value === "boolean") {
    return value ? 1 : 0;
  }
  if (Buffer.isBuffer(value)) {
    return new Uint8Array(value);
  }
  // PG OIDs: 20=int8, 21=int2, 23=int4, 700=float4, 701=float8, 1700=numeric
  if (
    typeof value === "string" &&
    dataTypeID !== undefined &&
    (dataTypeID === 20 || dataTypeID === 21 || dataTypeID === 23 || dataTypeID === 700 || dataTypeID === 701 || dataTypeID === 1700)
  ) {
    const num = Number(value);
    if (Number.isFinite(num)) return num;
  }
  if (typeof value === "object") {
    return JSON.stringify(value);
  }
  return value as InValue;
}

/**
 * Converts a node-postgres query result into a `@libsql/client`-compatible `ResultSet`.
 * Each returned `Row` carries enumerable named fields plus non-enumerable numeric indexes
 * and `.length`, matching `drizzle-orm/libsql/session.js` (`Array.prototype.slice.call(row)`).
 */
export function toLibsqlResultSet(res: PgQueryResultLike): ResultSet {
  const firstRow = res.rows[0];
  const columns =
    res.fields && res.fields.length > 0
      ? res.fields.map((f) => f.name)
      : firstRow
        ? Object.keys(firstRow)
        : [];
  const columnTypes = columns.map(() => "");
  const fieldTypeByName = new Map<string, number>();
  for (const field of res.fields ?? []) {
    if (field.dataTypeID !== undefined) {
      fieldTypeByName.set(field.name, field.dataTypeID);
    }
  }

  const rows: Row[] = res.rows.map((pgRow) => {
    const record: Record<string, unknown> = {};
    columns.forEach((col, index) => {
      const coerced = coercePgCellValue(pgRow[col], fieldTypeByName.get(col));
      record[col] = coerced;
      Object.defineProperty(record, String(index), {
        value: coerced,
        enumerable: false,
        configurable: true,
        writable: true,
      });
    });
    Object.defineProperty(record, "length", {
      value: columns.length,
      enumerable: false,
      configurable: true,
      writable: false,
    });
    return record as Row;
  });

  const rowsAffected = typeof res.rowCount === "number" ? res.rowCount : rows.length;
  const resultSet: ResultSet = {
    columns,
    columnTypes,
    rows,
    rowsAffected,
    lastInsertRowid: undefined,
    toJSON() {
      return {
        columns,
        columnTypes,
        rows: rows.map((r) => ({ ...r })),
        rowsAffected,
        lastInsertRowid: null,
      };
    },
  };
  return resultSet;
}

/**
 * Splits multi-statement SQL scripts cleanly (handling single-quoted literals and $$ dollar-quoted DO blocks).
 */
export function splitSqlStatements(sqlScript: string): string[] {
  const statements: string[] = [];
  let current = "";
  let inSingle = false;
  let inDouble = false;
  let dollarTag: string | null = null;

  for (let i = 0; i < sqlScript.length; i += 1) {
    const ch = sqlScript[i];
    if (!inSingle && !inDouble && ch === "$") {
      const match = /^\$[a-zA-Z0-9_]*\$/.exec(sqlScript.slice(i));
      if (match) {
        const tag = match[0];
        if (dollarTag === null) {
          dollarTag = tag;
        } else if (dollarTag === tag) {
          dollarTag = null;
        }
        current += tag;
        i += tag.length - 1;
        continue;
      }
    }
    if (dollarTag === null) {
      if (ch === "'" && !inDouble) {
        current += ch;
        if (inSingle && sqlScript[i + 1] === "'") {
          current += "'";
          i += 1;
        } else {
          inSingle = !inSingle;
        }
        continue;
      }
      if (ch === '"' && !inSingle) {
        inDouble = !inDouble;
        current += ch;
        continue;
      }
      if (ch === ";" && !inSingle && !inDouble) {
        const trimmed = current.trim();
        if (trimmed) statements.push(trimmed);
        current = "";
        continue;
      }
    }
    current += ch;
  }
  const tail = current.trim();
  if (tail) statements.push(tail);
  return statements;
}

const DIRECT_ORG_RLS_TABLES = [
  "projects",
  "workspaces",
  "organization_members",
  "audit_logs",
  "saml_config",
  "scim_tokens",
  "saml_sessions",
  "tenant_databases",
  "fleet_enrollment_tokens",
  "fleet_devices",
  "org_policies",
] as const;

const CHILD_PROJECT_RLS_TABLES = [
  "dashboard_widgets",
  "daily_metrics",
  "metrics_hourly",
  "error_events",
  "crash_issues",
  "crash_issue_users",
  "pageviews",
  "unified_events",
  "user_acquisitions",
  "package_version_snapshots",
  "telemetry_keys",
  "project_releases",
  "source_maps",
  "uptime_monitors",
  "project_connectors",
  "uptime_incidents",
  "escalation_policies",
  "alert_rules",
  "alert_incidents",
  "webhook_deliveries",
  "otel_traces",
  "otel_spans",
  "deployments",
  "synthetic_tests",
  "feature_flags",
  "flag_exposures",
  "structured_logs",
  "project_snapshots",
  "status_subscribers",
  "feature_requests",
  "mcp_tool_calls",
  "ai_autofix_drafts",
  "ingest_idempotency",
  "ingest_dead_letters",
  "project_dependency_nodes",
  "project_dependency_edges",
] as const;

function mapDrizzleColumnToPgType(col: {
  columnType: string;
  dataType: string;
  primary: boolean;
  autoIncrement?: boolean;
}): string {
  if (col.primary && col.autoIncrement) {
    return "BIGSERIAL PRIMARY KEY";
  }
  switch (col.columnType) {
    case "SQLiteReal":
      return "DOUBLE PRECISION";
    case "SQLiteBlob":
      return "BYTEA";
    case "SQLiteInteger":
    case "SQLiteBoolean":
    case "SQLiteTimestamp":
      return "BIGINT";
    default:
      return col.dataType === "number" ? "BIGINT" : "TEXT";
  }
}

function serializePgDefault(value: unknown, pgType = "TEXT"): string | null {
  if (value === undefined) return null;
  if (value === null) return "NULL";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : null;
  if (typeof value === "boolean") return value ? "1" : "0";
  if (typeof value === "string") return `'${value.replace(/'/g, "''")}'`;
  if (is(value, SQL)) {
    const rawSql = value.queryChunks
      .map((chunk) => {
        if (typeof chunk === "string") return chunk;
        if (chunk && typeof chunk === "object" && "value" in chunk && Array.isArray((chunk as { value: unknown }).value)) {
          return (chunk as { value: string[] }).value.join("");
        }
        return "";
      })
      .join("")
      .toUpperCase();
    if (rawSql.includes("CURRENT_TIMESTAMP")) {
      return pgType === "BIGINT"
        ? "EXTRACT(EPOCH FROM NOW())::BIGINT"
        : "to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')";
    }
    if (rawSql.includes("UNIXEPOCH")) {
      return pgType === "BIGINT"
        ? "EXTRACT(EPOCH FROM NOW())::BIGINT"
        : "to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')";
    }
  }
  return null;
}

/**
 * Generates idempotent PostgreSQL DDL + `ENABLE/FORCE ROW LEVEL SECURITY` policies
 * directly from `src/db/schema.ts` so self-hosted Postgres (`lean` / `scale`) boots cleanly
 * with strict multi-tenant isolation via `current_setting('app.current_org_id', true)`.
 */
export function buildPostgresEnterpriseSchemaSql(): {
  ddlStatements: string[];
  rlsStatements: string[];
  allStatements: string[];
} {
  const ddlStatements: string[] = [];

  for (const exported of Object.values(schema)) {
    if (!is(exported, SQLiteTable)) continue;
    const cfg = getTableConfig(exported);
    const hasCompositePk = cfg.primaryKeys.length > 0;
    const colDefs: string[] = [];

    for (const col of cfg.columns) {
      const autoIncrement = Boolean((col as unknown as { autoIncrement?: boolean }).autoIncrement);
      const pgType = mapDrizzleColumnToPgType({
        columnType: col.columnType,
        dataType: col.dataType,
        primary: col.primary,
        autoIncrement,
      });

      const parts = [`"${col.name}"`, pgType];
      if (col.primary && !autoIncrement && !hasCompositePk) {
        parts.push("PRIMARY KEY");
      } else if (col.notNull && !pgType.includes("PRIMARY KEY")) {
        parts.push("NOT NULL");
      }

      if (col.hasDefault && col.default !== undefined && !autoIncrement) {
        const serialized = serializePgDefault(col.default, pgType);
        if (serialized !== null) {
          parts.push(`DEFAULT ${serialized}`);
        }
      }
      colDefs.push(parts.join(" "));
    }

    for (const pk of cfg.primaryKeys) {
      const pkCols = pk.columns.map((c) => `"${c.name}"`).join(", ");
      colDefs.push(`PRIMARY KEY (${pkCols})`);
    }

    ddlStatements.push(`CREATE TABLE IF NOT EXISTS "${cfg.name}" (\n  ${colDefs.join(",\n  ")}\n)`);

    for (const idx of cfg.indexes) {
      const idxCfg = idx.config;
      const idxCols = idxCfg.columns
        .map((c) => ("name" in c && typeof c.name === "string" ? `"${c.name}"` : null))
        .filter((v): v is string => Boolean(v));
      if (idxCols.length === 0) continue;
      const uniqueSql = idxCfg.unique ? "UNIQUE " : "";
      ddlStatements.push(
        `CREATE ${uniqueSql}INDEX IF NOT EXISTS "${idxCfg.name}" ON "${cfg.name}" (${idxCols.join(", ")})`
      );
    }
  }

  const rlsStatements: string[] = [];
  for (const tbl of DIRECT_ORG_RLS_TABLES) {
    rlsStatements.push(`ALTER TABLE IF EXISTS "${tbl}" ENABLE ROW LEVEL SECURITY`);
    rlsStatements.push(`ALTER TABLE IF EXISTS "${tbl}" FORCE ROW LEVEL SECURITY`);
    rlsStatements.push(`DROP POLICY IF EXISTS devpulse_tenant_isolation ON "${tbl}"`);
    rlsStatements.push(
      `CREATE POLICY devpulse_tenant_isolation ON "${tbl}" USING (organization_id = current_setting('app.current_org_id', true)) WITH CHECK (organization_id = current_setting('app.current_org_id', true))`
    );
    rlsStatements.push(`CREATE INDEX IF NOT EXISTS "idx_${tbl}_org_id" ON "${tbl}" ("organization_id")`);
  }

  for (const tbl of CHILD_PROJECT_RLS_TABLES) {
    rlsStatements.push(`ALTER TABLE IF EXISTS "${tbl}" ENABLE ROW LEVEL SECURITY`);
    rlsStatements.push(`ALTER TABLE IF EXISTS "${tbl}" FORCE ROW LEVEL SECURITY`);
    rlsStatements.push(`DROP POLICY IF EXISTS devpulse_tenant_isolation ON "${tbl}"`);
    rlsStatements.push(
      `CREATE POLICY devpulse_tenant_isolation ON "${tbl}" USING (EXISTS (SELECT 1 FROM projects p WHERE p.id = project_id AND p.organization_id = current_setting('app.current_org_id', true))) WITH CHECK (EXISTS (SELECT 1 FROM projects p WHERE p.id = project_id AND p.organization_id = current_setting('app.current_org_id', true)))`
    );
    rlsStatements.push(`CREATE INDEX IF NOT EXISTS "idx_${tbl}_project_id" ON "${tbl}" ("project_id")`);
  }

  return {
    ddlStatements,
    rlsStatements,
    allStatements: [...ddlStatements, ...rlsStatements],
  };
}

const ensuredPools = new WeakSet<object>();
let ensuredDsnSet = new Set<string>();

/**
 * Applies the complete PostgreSQL schema + `FORCE ROW LEVEL SECURITY` policies idempotently.
 */
export async function ensurePostgresEnterpriseSchema(options: {
  connectionString?: string;
  poolOverride?: PgPoolLike;
  force?: boolean;
} = {}): Promise<{ applied: number }> {
  const pool =
    options.poolOverride ??
    (await getPostgresPool(
      options.connectionString?.trim() || process.env.POSTGRES_DATABASE_URL?.trim() || ""
    ));

  if (!options.force) {
    if (options.poolOverride && ensuredPools.has(pool)) return { applied: 0 };
    if (options.connectionString && ensuredDsnSet.has(options.connectionString)) return { applied: 0 };
  }

  const { allStatements } = buildPostgresEnterpriseSchemaSql();
  const conn = await pool.connect();
  try {
    await conn.query("BEGIN");
    for (const stmt of allStatements) {
      await conn.query(stmt);
    }
    await conn.query("COMMIT");
  } catch (err) {
    await conn.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    conn.release();
  }

  if (options.poolOverride) ensuredPools.add(pool);
  if (options.connectionString) ensuredDsnSet.add(options.connectionString);
  return { applied: allStatements.length };
}

export function resetPostgresSchemaInitCache(): void {
  ensuredDsnSet = new Set<string>();
}

/**
 * Creates a `@libsql/client`-compatible OLTP client backed by PostgreSQL + transaction-scoped RLS.
 * When `runWithTenantOrgContext(orgId, fn)` (or `defaultOrgId`) is active, every query/batch/tx binds
 * `set_config('app.current_org_id', $1, true)` inside a PostgreSQL transaction before executing SQL.
 */
export function createPostgresLibsqlClient(options: PostgresOltpOptions = {}): Client {
  const dsn = options.connectionString?.trim() || process.env.POSTGRES_DATABASE_URL?.trim() || "";
  if (!dsn && !options.poolOverride) {
    throw new Error("POSTGRES_DATABASE_URL environment variable is required for Postgres OLTP runtime.");
  }

  let closed = false;
  let schemaBootstrapped = options.autoEnsureSchema === false;
  let schemaEnsurePromise: Promise<void> | null = null;

  const resolvePool = async (): Promise<PgPoolLike> => {
    const pool = options.poolOverride ?? (await getPostgresPool(dsn));
    if (!schemaBootstrapped) {
      if (!schemaEnsurePromise) {
        schemaEnsurePromise = ensurePostgresEnterpriseSchema({
          connectionString: dsn || undefined,
          poolOverride: pool,
        })
          .then(() => {
            schemaBootstrapped = true;
          })
          .finally(() => {
            schemaEnsurePromise = null;
          });
      }
      await schemaEnsurePromise;
    }
    return pool;
  };

  const runOnClient = async (
    conn: PgSqlClientLike,
    stmt: InStatement,
  ): Promise<ResultSet> => {
    const normalized = normalizeStatement(stmt);
    const adapted = adaptSqliteStatementToPg(normalized.sql, normalized.args);
    const res = (await conn.query(adapted.sql, adapted.params)) as PgQueryResultLike;
    return toLibsqlResultSet(res);
  };

  const execute = async (stmt: InStatement, args?: InArgs): Promise<ResultSet> => {
    if (closed) throw new Error("Postgres OLTP client is closed");
    const effectiveStmt: InStatement =
      typeof stmt === "string" && args !== undefined ? { sql: stmt, args } : stmt;
    const pool = await resolvePool();
    const orgId = getActiveTenantOrgId(options.defaultOrgId);

    if (orgId) {
      const conn = await pool.connect();
      try {
        return await withTenantTx(conn, orgId, (txConn) => runOnClient(txConn, effectiveStmt));
      } finally {
        conn.release();
      }
    }

    const res = (await pool.query(
      ...(() => {
        const normalized = normalizeStatement(effectiveStmt);
        const adapted = adaptSqliteStatementToPg(normalized.sql, normalized.args);
        return [adapted.sql, adapted.params] as const;
      })()
    )) as PgQueryResultLike;
    return toLibsqlResultSet(res);
  };

  const batch = async (stmts: InStatement[], _mode?: TransactionMode): Promise<ResultSet[]> => {
    if (closed) throw new Error("Postgres OLTP client is closed");
    if (stmts.length === 0) return [];
    const pool = await resolvePool();
    const orgId = getActiveTenantOrgId(options.defaultOrgId);
    const conn = await pool.connect();
    try {
      if (orgId) {
        return await withTenantTx(conn, orgId, async (txConn) => {
          const results: ResultSet[] = [];
          for (const s of stmts) {
            results.push(await runOnClient(txConn, s));
          }
          return results;
        });
      }
      await conn.query("BEGIN");
      try {
        const results: ResultSet[] = [];
        for (const s of stmts) {
          results.push(await runOnClient(conn, s));
        }
        await conn.query("COMMIT");
        return results;
      } catch (err) {
        await conn.query("ROLLBACK").catch(() => {});
        throw err;
      }
    } finally {
      conn.release();
    }
  };

  const migrate = async (stmts: InStatement[]): Promise<ResultSet[]> => {
    return batch(stmts, "write");
  };

  const executeMultiple = async (sqlText: string): Promise<void> => {
    const stmts = splitSqlStatements(sqlText);
    if (stmts.length === 0) return;
    await batch(stmts, "write");
  };

  const transaction = async (_mode?: TransactionMode): Promise<Transaction> => {
    if (closed) throw new Error("Postgres OLTP client is closed");
    const pool = await resolvePool();
    const conn = await pool.connect();
    let txClosed = false;
    const orgId = getActiveTenantOrgId(options.defaultOrgId);

    try {
      await conn.query("BEGIN");
      if (orgId) {
        await conn.query("SELECT set_config('app.current_org_id', $1, true)", [assertValidTenantOrgId(orgId)]);
      }
    } catch (err) {
      conn.release();
      throw err;
    }

    const txObj: Transaction = {
      get closed() {
        return txClosed;
      },
      async execute(stmt: InStatement, args?: InArgs): Promise<ResultSet> {
        if (txClosed) throw new Error("Transaction is closed");
        const effectiveStmt: InStatement =
          typeof stmt === "string" && args !== undefined ? { sql: stmt, args } : stmt;
        return runOnClient(conn, effectiveStmt);
      },
      async batch(stmts: InStatement[]): Promise<ResultSet[]> {
        if (txClosed) throw new Error("Transaction is closed");
        const out: ResultSet[] = [];
        for (const s of stmts) {
          out.push(await runOnClient(conn, s));
        }
        return out;
      },
      async executeMultiple(sqlText: string): Promise<void> {
        if (txClosed) throw new Error("Transaction is closed");
        for (const s of splitSqlStatements(sqlText)) {
          await runOnClient(conn, s);
        }
      },
      async commit(): Promise<void> {
        if (txClosed) return;
        txClosed = true;
        try {
          await conn.query("COMMIT");
        } finally {
          conn.release();
        }
      },
      async rollback(): Promise<void> {
        if (txClosed) return;
        txClosed = true;
        try {
          await conn.query("ROLLBACK").catch(() => {});
        } finally {
          conn.release();
        }
      },
      close(): void {
        if (txClosed) return;
        txClosed = true;
        conn.query("ROLLBACK").catch(() => {}).finally(() => conn.release());
      },
    };
    return txObj;
  };

  return {
    get closed() {
      return closed;
    },
    protocol: "postgres",
    execute,
    batch,
    migrate,
    transaction,
    executeMultiple,
    async sync() {
      return undefined;
    },
    close() {
      closed = true;
      if (options.poolOverride?.end) {
        void options.poolOverride.end();
      }
    },
    reconnect() {
      closed = false;
    },
  } as unknown as Client;
}
