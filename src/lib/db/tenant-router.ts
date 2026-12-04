import { createClient } from "@libsql/client/web";
import { drizzle } from "drizzle-orm/libsql/web";
import { eq } from "drizzle-orm";
import * as schema from "@/db/schema";
import type { db as SharedDbType } from "@/db";
import { tenantDatabases } from "@/db/schema";
import { decryptSecret, encryptSecret } from "@/lib/security/crypto";

async function getSharedDb(): Promise<typeof SharedDbType> {
  const mod = await import("@/db");
  return mod.db;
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
  { db: typeof SharedDbType; mode: TenantIsolationMode; expiresAt: number }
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
): Promise<{ db: typeof SharedDbType; isolationMode: TenantIsolationMode }> {
  const sharedDb = await getSharedDb();
  if (!organizationId) {
    return { db: sharedDb, isolationMode: "shared" };
  }

  const cached = tenantDbCache.get(organizationId);
  if (cached && cached.expiresAt > Date.now()) {
    return { db: cached.db, isolationMode: cached.mode };
  }

  const [row] = await sharedDb
    .select()
    .from(tenantDatabases)
    .where(eq(tenantDatabases.organizationId, organizationId))
    .limit(1);

  if (!row || row.isolationMode !== "dedicated_turso" || row.status !== "active" || !row.tursoDatabaseUrl) {
    const mode = row?.isolationMode || "shared";
    tenantDbCache.set(organizationId, { db: sharedDb, mode, expiresAt: Date.now() + CACHE_TTL_MS });
    return { db: sharedDb, isolationMode: mode };
  }

  const token = await decryptSecret(row.tursoAuthTokenEncrypted).catch(() => null);
  if (!token) {
    return { db: sharedDb, isolationMode: "shared" };
  }

  const isolatedClient = createClient({
    url: row.tursoDatabaseUrl,
    authToken: token,
  });
  const isolatedDb = drizzle(isolatedClient, { schema }) as unknown as typeof SharedDbType;

  tenantDbCache.set(organizationId, {
    db: isolatedDb,
    mode: "dedicated_turso",
    expiresAt: Date.now() + CACHE_TTL_MS,
  });

  return { db: isolatedDb, isolationMode: "dedicated_turso" };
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
}): Promise<TenantDatabaseDescriptor> {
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
  };
}
