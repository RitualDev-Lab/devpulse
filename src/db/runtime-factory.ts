import { createClient, type Client } from "@libsql/client/web";
import { drizzle } from "drizzle-orm/libsql/web";
import { resolveEnterpriseStorageConfig, type EnterpriseStorageMode } from "./enterprise-adapter";
import { createPostgresLibsqlClient } from "./postgres-oltp";
import type { PgPoolLike } from "./postgres-rls";
import * as schema from "./schema";

export type DatabaseBackend = "libsql" | "postgres";

export interface DatabaseHandle {
  client: Client;
  db: ReturnType<typeof drizzle<typeof schema>>;
  backend: DatabaseBackend;
  storageMode: EnterpriseStorageMode;
  rlsEnforced: boolean;
}

/**
 * Resolves the primary OLTP database runtime:
 * - `lean` / `scale` with `POSTGRES_DATABASE_URL` (or `DEVPULSE_OLTP_BACKEND=postgres`) -> PostgreSQL 16 + `FORCE ROW LEVEL SECURITY`
 * - `edge` (default) -> Turso / `libsql-server` via `@libsql/client/web`
 */
export function createDatabaseHandle(
  env: Record<string, string | undefined> = process.env,
  options: { pgPoolOverride?: PgPoolLike; autoEnsurePgSchema?: boolean } = {},
): DatabaseHandle {
  const enterpriseCfg = resolveEnterpriseStorageConfig(env);
  const explicitPostgres =
    (env.DEVPULSE_OLTP_BACKEND || "").trim().toLowerCase() === "postgres";
  const usePostgresPrimary =
    Boolean(enterpriseCfg.postgresUrl || options.pgPoolOverride) &&
    (enterpriseCfg.mode === "lean" || enterpriseCfg.mode === "scale" || explicitPostgres);

  if (usePostgresPrimary) {
    const pgClient = createPostgresLibsqlClient({
      connectionString: enterpriseCfg.postgresUrl,
      poolOverride: options.pgPoolOverride,
      defaultOrgId: env.DEVPULSE_DEFAULT_PG_ORG_ID?.trim(),
      autoEnsureSchema: options.autoEnsurePgSchema,
    });
    return {
      client: pgClient,
      db: drizzle(pgClient, { schema }),
      backend: "postgres",
      storageMode: enterpriseCfg.mode,
      rlsEnforced: enterpriseCfg.enforcePostgresRls,
    };
  }

  const url = env.TURSO_DATABASE_URL?.trim();
  const authToken = env.TURSO_AUTH_TOKEN?.trim();

  if (!url) {
    throw new Error(
      "TURSO_DATABASE_URL environment variable is required (or set DEVPULSE_STORAGE_MODE=lean|scale with POSTGRES_DATABASE_URL)."
    );
  }

  if (!authToken) {
    throw new Error("TURSO_AUTH_TOKEN environment variable is required.");
  }

  const libsqlClient = createClient({
    url,
    authToken,
  });

  return {
    client: libsqlClient,
    db: drizzle(libsqlClient, { schema }),
    backend: "libsql",
    storageMode: enterpriseCfg.mode,
    rlsEnforced: false,
  };
}
