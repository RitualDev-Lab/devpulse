import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { organizationMembers } from "@/db/schema";
import { eq, and, inArray, ne } from "drizzle-orm";
import { authenticateScimRequest, mapScimRole, scimError, scimJson } from "@/lib/saml/scim-auth";
import { recordAuditEvent } from "@/lib/security/audit";
import { clampProvisionedRole, type OrgRole } from "@/lib/security/org-roles";

export const dynamic = "force-dynamic";

function resolveGroupRole(id: string): OrgRole | null {
  const clean = id.trim().toLowerCase();
  if (clean === "maintainer") return "developer";
  if (["owner", "admin", "developer", "viewer", "billing"].includes(clean)) return clampProvisionedRole(clean);
  return null;
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await authenticateScimRequest(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const role = resolveGroupRole(id);
  if (!role) return scimError("Group not found (valid IDs: owner, admin, developer, billing, viewer)", 404);

  const members = await db
    .select()
    .from(organizationMembers)
    .where(
      and(
        eq(organizationMembers.organizationId, auth.ctx.organizationId),
        eq(organizationMembers.role, role)
      )
    );

  return scimJson({
    schemas: ["urn:ietf:params:scim:schemas:core:2.0:Group"],
    id: role,
    displayName: `DevPulse ${role[0].toUpperCase()}${role.slice(1)}s`,
    members: members.map((m) => ({
      value: m.id,
      display: m.email || m.githubUsername,
      $ref: `${auth.ctx.baseUrl}/Users/${m.id}`,
    })),
    meta: {
      resourceType: "Group",
      location: `${auth.ctx.baseUrl}/Groups/${role}`,
    },
  });
}

/**
 * PATCH /api/scim/v2/Groups/[id]
 * Syncs Okta / Entra ID Group Push membership directly to DevPulse RBAC roles.
 */
export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await authenticateScimRequest(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const role = resolveGroupRole(id) || mapScimRole(id);
  const body = (await req.json()) as {
    Operations?: Array<{ op?: string; path?: string; value?: unknown }>;
  };

  const ops = Array.isArray(body.Operations) ? body.Operations : [];
  const now = new Date().toISOString();

  for (const op of ops) {
    const opType = String(op.op || "replace").toLowerCase();
    const opPath = String(op.path || "");
    const pathMatch = opPath.match(/members\[value\s+eq\s+"([^"]+)"\]/i);
    const list = pathMatch
      ? [pathMatch[1]]
      : Array.isArray(op.value)
        ? (op.value as Array<{ value?: string }>).map((v) => String(v?.value || "")).filter(Boolean)
        : [];
    if (list.length === 0) continue;

    if (opType === "remove") {
      await db
        .update(organizationMembers)
        .set({ role: "viewer", updatedAt: now })
        .where(
          and(
            eq(organizationMembers.organizationId, auth.ctx.organizationId),
            ne(organizationMembers.role, "owner"),
            inArray(organizationMembers.id, list)
          )
        );
    } else if (role !== "owner") {
      await db
        .update(organizationMembers)
        .set({ role, updatedAt: now })
        .where(
          and(
            eq(organizationMembers.organizationId, auth.ctx.organizationId),
            ne(organizationMembers.role, "owner"),
            inArray(organizationMembers.id, list)
          )
        );
    }
  }

  await recordAuditEvent({
    userId: auth.ctx.orgOwnerUserId,
    actorUsername: "scim-provisioner",
    organizationId: auth.ctx.organizationId,
    action: "scim.group_synced",
    resourceType: "organization_member",
    resourceId: role,
    headers: req.headers,
  });

  return GET(req, context);
}

/**
 * PUT /api/scim/v2/Groups/[id]
 * Replaces exact group membership with the supplied member list (non-owner roles).
 */
export async function PUT(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await authenticateScimRequest(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const role = resolveGroupRole(id) || mapScimRole(id);
  const body = (await req.json()) as { members?: Array<{ value?: string }> };
  const targetIds = Array.isArray(body.members)
    ? body.members.map((m) => String(m?.value || "").trim()).filter(Boolean)
    : [];
  const now = new Date().toISOString();

  if (role !== "owner") {
    // Demote former members of this role not present in replacement set
    await db
      .update(organizationMembers)
      .set({ role: "viewer", updatedAt: now })
      .where(
        and(
          eq(organizationMembers.organizationId, auth.ctx.organizationId),
          eq(organizationMembers.role, role),
          ne(organizationMembers.role, "owner")
        )
      );

    if (targetIds.length > 0) {
      await db
        .update(organizationMembers)
        .set({ role, updatedAt: now })
        .where(
          and(
            eq(organizationMembers.organizationId, auth.ctx.organizationId),
            ne(organizationMembers.role, "owner"),
            inArray(organizationMembers.id, targetIds)
          )
        );
    }
  }

  await recordAuditEvent({
    userId: auth.ctx.orgOwnerUserId,
    actorUsername: "scim-provisioner",
    organizationId: auth.ctx.organizationId,
    action: "scim.group_replaced",
    resourceType: "organization_member",
    resourceId: role,
    headers: req.headers,
    metadata: { memberCount: targetIds.length },
  });

  return GET(req, context);
}

/**
 * DELETE /api/scim/v2/Groups/[id]
 * Clears non-owner role assignments mapped to this group back to viewer.
 */
export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await authenticateScimRequest(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const role = resolveGroupRole(id);
  if (!role || role === "owner") {
    return scimError("Cannot delete protected or non-existent role group", 400);
  }

  await db
    .update(organizationMembers)
    .set({ role: "viewer", updatedAt: new Date().toISOString() })
    .where(
      and(
        eq(organizationMembers.organizationId, auth.ctx.organizationId),
        eq(organizationMembers.role, role),
        ne(organizationMembers.role, "owner")
      )
    );

  return new NextResponse(null, { status: 204 });
}
