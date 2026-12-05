import { NextRequest, NextResponse } from "next/server";
import { and, eq, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { projects } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { verifyTelemetryApiKey } from "@/lib/security/api-keys";
import { isPublicDemoProject } from "@/lib/security/demo-project";
import { canKeySatisfyCapability } from "@/lib/security/key-scopes";
import { resolveProjectAccess, type FieldPermission, type OrgRole } from "@/lib/security/rbac";
import { assertRecordOwnedByTenant, TenantIsolationError } from "@/lib/security/tenant-core";
import { getDbForOrganization, type TenantIsolationMode } from "@/lib/db/tenant-router";

export { TenantIsolationError };

export interface TenantContext {
  projectId: string;
  workspaceId: string | null;
  organizationId: string | null;
  ownerUserId: string;
  actorUserId: string | null;
  role: OrgRole | "api_key" | "demo";
  authMode: "session" | "api_key" | "demo";
  canRead: boolean;
  canWrite: boolean;
  canManageSecurity: boolean;
  canManageBilling: boolean;
  permissions: readonly FieldPermission[];
  project: typeof projects.$inferSelect;
}

type TenantColumn = Parameters<typeof eq>[0];

export interface TenantScopeHelpers {
  tenant: TenantContext;
  /** Tenant-isolated Drizzle instance (shared or dedicated Turso DB per workspace). */
  db: typeof db;
  isolationMode: TenantIsolationMode;
  /** Returns a SQL predicate strictly pinning `projectIdCol = tenant.projectId`. */
  projectWhere: (projectIdCol: TenantColumn, ...extra: Array<SQL | undefined>) => SQL;
  /** Returns a SQL predicate strictly pinning `workspaceIdCol = tenant.workspaceId`. */
  workspaceWhere: (workspaceIdCol: TenantColumn, ...extra: Array<SQL | undefined>) => SQL;
  /** Defense-in-depth assertion verifying any returned/targeted record belongs to the active tenant. */
  assertOwned: <
    T extends { projectId?: string | null; workspaceId?: string | null; organizationId?: string | null },
  >(
    record: T | null | undefined,
    opts?: { allowNull?: boolean }
  ) => T | null;
}

export function buildTenantScope(
  tenant: TenantContext,
  tenantDb: typeof db = db,
  isolationMode: TenantIsolationMode = "shared"
): TenantScopeHelpers {
  return {
    tenant,
    db: tenantDb,
    isolationMode,
    projectWhere(projectIdCol, ...extra) {
      const clauses = [eq(projectIdCol, tenant.projectId), ...extra].filter(Boolean) as SQL[];
      return clauses.length === 1 ? clauses[0] : (and(...clauses) as SQL);
    },
    workspaceWhere(workspaceIdCol, ...extra) {
      if (!tenant.workspaceId) {
        throw new TenantIsolationError("Project is not bound to an active workspace scope.", 403);
      }
      const clauses = [eq(workspaceIdCol, tenant.workspaceId), ...extra].filter(Boolean) as SQL[];
      return clauses.length === 1 ? clauses[0] : (and(...clauses) as SQL);
    },
    assertOwned(record, opts) {
      return assertRecordOwnedByTenant(tenant, record, opts);
    },
  };
}

/**
 * Executes a callback inside an explicit `TenantScopeHelpers` boundary.
 * Ensures cross-tenant predicates and runtime assertions are enforced consistently.
 */
export async function withTenant<T>(
  tenant: TenantContext,
  fn: (scope: TenantScopeHelpers) => Promise<T>
): Promise<T> {
  if (!tenant.projectId || !tenant.projectId.trim()) {
    throw new TenantIsolationError("Missing active projectId for tenant guard.", 400);
  }
  const routed = await getDbForOrganization(tenant.organizationId).catch(() => ({
    db,
    isolationMode: "shared" as TenantIsolationMode,
  }));
  const scope = buildTenantScope(tenant, routed.db, routed.isolationMode);
  return fn(scope);
}

/**
 * Verifies user session, telemetry API key, or public demo opt-in and returns a validated `TenantContext`.
 */
export async function resolveTenantContext(
  req: NextRequest,
  options?: {
    explicitProjectId?: string | null;
    requireWrite?: boolean;
    allowApiKey?: boolean;
    allowDemo?: boolean;
  }
): Promise<{ ok: true; tenant: TenantContext } | { ok: false; response: NextResponse }> {
  const allowApiKey = options?.allowApiKey ?? false;
  const allowDemo = options?.allowDemo ?? true;
  const requireWrite = options?.requireWrite ?? false;

  const bearerKey = allowApiKey
    ? req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() || ""
    : "";

  let projectId = (options?.explicitProjectId ?? req.nextUrl.searchParams.get("projectId") ?? "").trim();

  if (bearerKey) {
    const verified = await verifyTelemetryApiKey(bearerKey);
    if (!verified) {
      return {
        ok: false,
        response: NextResponse.json({ error: "Invalid telemetry API key" }, { status: 401 }),
      };
    }
    if (!canKeySatisfyCapability(verified.scope, requireWrite ? "ingest" : "read")) {
      return {
        ok: false,
        response: NextResponse.json(
          {
            error: "Forbidden: write-only ingestion keys cannot read workspace telemetry endpoints",
            code: "WRITE_ONLY_KEY_FORBIDDEN",
          },
          { status: 403 }
        ),
      };
    }
    if (projectId && projectId !== verified.id && projectId !== verified.slug) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: "Forbidden: API key cannot access another tenant project" },
          { status: 403 }
        ),
      };
    }
    projectId = verified.id;
    const [proj] = await db.select().from(projects).where(eq(projects.id, verified.id)).limit(1);
    if (!proj) {
      return { ok: false, response: NextResponse.json({ error: "Project not found" }, { status: 404 }) };
    }
    return {
      ok: true,
      tenant: {
        projectId: proj.id,
        workspaceId: proj.workspaceId,
        organizationId: proj.organizationId,
        ownerUserId: proj.userId,
        actorUserId: null,
        role: "api_key",
        authMode: "api_key",
        canRead: true,
        canWrite: !requireWrite, // API keys do not grant authenticated human RBAC mutations unless explicit
        canManageSecurity: false,
        canManageBilling: false,
        permissions: [],
        project: proj,
      },
    };
  }

  if (!projectId) {
    return { ok: false, response: NextResponse.json({ error: "Missing projectId" }, { status: 400 }) };
  }

  if (allowDemo && !requireWrite && isPublicDemoProject(projectId)) {
    const [demoProj] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
    if (!demoProj) {
      return { ok: false, response: NextResponse.json({ error: "Project not found" }, { status: 404 }) };
    }
    return {
      ok: true,
      tenant: {
        projectId: demoProj.id,
        workspaceId: demoProj.workspaceId,
        organizationId: demoProj.organizationId,
        ownerUserId: demoProj.userId,
        actorUserId: null,
        role: "demo",
        authMode: "demo",
        canRead: true,
        canWrite: false,
        canManageSecurity: false,
        canManageBilling: false,
        permissions: [],
        project: demoProj,
      },
    };
  }

  const user = await getCurrentUser();
  if (!user) {
    return { ok: false, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }

  const access = await resolveProjectAccess(projectId, user);
  if (!access || (requireWrite && !access.canWrite)) {
    return { ok: false, response: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }

  return {
    ok: true,
    tenant: {
      projectId: access.project.id,
      workspaceId: access.project.workspaceId,
      organizationId: access.project.organizationId,
      ownerUserId: access.project.userId,
      actorUserId: user.id,
      role: access.role,
      authMode: "session",
      canRead: access.canRead,
      canWrite: access.canWrite,
      canManageSecurity: access.canManageSecurity,
      canManageBilling: access.canManageBilling,
      permissions: access.permissions,
      project: access.project,
    },
  };
}

export function tenantErrorResponse(err: unknown, fallback = "Tenant access error"): NextResponse | null {
  if (err instanceof TenantIsolationError) {
    return NextResponse.json({ error: err.message, code: "TENANT_ISOLATION_DENIED" }, { status: err.status });
  }
  void fallback;
  return null;
}
