import { eq } from "drizzle-orm";
import { db } from "@/db";
import { ensurePhase4Schema } from "@/db/ensure-phase4-schema";
import { organizations } from "@/db/schema";
import type { AuthenticatedUser } from "@/lib/auth";
import {
  checkOrgFieldPermission,
  roleAllowsSecurityAdmin,
  type OrgRole,
} from "@/lib/security/rbac";

export async function requireOrgFleetAdmin(
  user: AuthenticatedUser,
  organizationId: string
): Promise<
  | { ok: true; org: typeof organizations.$inferSelect; role: OrgRole }
  | { ok: false; status: number; error: string }
> {
  const cleanOrgId = organizationId.trim();
  if (!cleanOrgId) {
    return { ok: false, status: 400, error: "Missing organizationId" };
  }

  await ensurePhase4Schema();

  const perm = await checkOrgFieldPermission({
    organizationId: cleanOrgId,
    user,
    required: "audit:export",
  });
  if (!perm.allowed) {
    return { ok: false, status: perm.status, error: perm.error };
  }
  if (!roleAllowsSecurityAdmin(perm.role)) {
    return {
      ok: false,
      status: 403,
      error: "Forbidden: Organization Owner or Admin role required for fleet controls.",
    };
  }

  const [org] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.id, cleanOrgId))
    .limit(1);

  if (!org) {
    return { ok: false, status: 404, error: "Organization not found" };
  }

  return { ok: true, org, role: perm.role };
}
