/**
 * Pure runtime tenant isolation errors & ownership assertions for `withTenant`.
 * Kept free of Next.js/DB imports so both server routes and unit tests share one canonical implementation.
 */
export class TenantIsolationError extends Error {
  readonly status: number;

  constructor(message: string, status = 403) {
    super(message);
    this.name = "TenantIsolationError";
    this.status = status;
  }
}

export interface TenantIdentityScope {
  projectId: string;
  workspaceId: string | null;
  organizationId: string | null;
}

export function assertRecordOwnedByTenant<
  T extends { projectId?: string | null; workspaceId?: string | null; organizationId?: string | null },
>(
  tenant: TenantIdentityScope,
  record: T | null | undefined,
  opts?: { allowNull?: boolean }
): T | null {
  if (!record) {
    if (opts?.allowNull) return null;
    throw new TenantIsolationError("Resource not found in active tenant scope.", 404);
  }
  if (
    record.projectId !== undefined &&
    record.projectId !== null &&
    record.projectId !== tenant.projectId
  ) {
    throw new TenantIsolationError("Cross-tenant project access denied (IDOR guard).", 403);
  }
  if (
    record.workspaceId !== undefined &&
    record.workspaceId !== null &&
    tenant.workspaceId &&
    record.workspaceId !== tenant.workspaceId
  ) {
    throw new TenantIsolationError("Cross-tenant workspace access denied (IDOR guard).", 403);
  }
  if (
    record.organizationId !== undefined &&
    record.organizationId !== null &&
    tenant.organizationId &&
    record.organizationId !== tenant.organizationId
  ) {
    throw new TenantIsolationError("Cross-organization access denied (IDOR guard).", 403);
  }
  return record;
}
