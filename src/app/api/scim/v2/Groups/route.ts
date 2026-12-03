import { NextRequest } from "next/server";
import { db } from "@/db";
import { organizationMembers } from "@/db/schema";
import { authenticateScimRequest, mapScimRole, scimError, scimJson } from "@/lib/saml/scim-auth";
import { recordAuditEvent } from "@/lib/security/audit";
import type { OrgRole } from "@/lib/security/rbac";
import { eq, and, inArray, ne } from "drizzle-orm";

export const dynamic = "force-dynamic";

const ROLE_GROUPS: Array<{ id: OrgRole; displayName: string }> = [
  { id: "owner", displayName: "DevPulse Owners" },
  { id: "admin", displayName: "DevPulse Admins" },
  { id: "developer", displayName: "DevPulse Developers" },
  { id: "billing", displayName: "DevPulse Billing" },
  { id: "viewer", displayName: "DevPulse Viewers" },
];

export async function GET(req: NextRequest) {
  const auth = await authenticateScimRequest(req);
  if (!auth.ok) return auth.response;

  const filterRaw = req.nextUrl.searchParams.get("filter")?.trim() || "";
  const filterMatch = filterRaw.match(/^(displayName|id)\s+eq\s+"([^"]+)"/i);

  const members = await db
    .select()
    .from(organizationMembers)
    .where(
      and(
        eq(organizationMembers.organizationId, auth.ctx.organizationId),
        eq(organizationMembers.status, "active")
      )
    );

  let resources = ROLE_GROUPS.map((g) => ({
    schemas: ["urn:ietf:params:scim:schemas:core:2.0:Group"],
    id: g.id,
    displayName: g.displayName,
    members: members
      .filter((m) => m.role === g.id)
      .map((m) => ({
        value: m.id,
        display: m.email || m.githubUsername,
        $ref: `${auth.ctx.baseUrl}/Users/${m.id}`,
      })),
    meta: {
      resourceType: "Group",
      location: `${auth.ctx.baseUrl}/Groups/${g.id}`,
    },
  }));

  if (filterMatch) {
    const [, field, value] = filterMatch;
    const expected = value.trim().toLowerCase();
    resources = resources.filter((g) =>
      field.toLowerCase() === "id"
        ? g.id.toLowerCase() === expected || mapScimRole(expected) === g.id
        : g.displayName.toLowerCase() === expected || g.id.toLowerCase() === mapScimRole(expected)
    );
  }

  return scimJson({
    schemas: ["urn:ietf:params:scim:api:messages:2.0:ListResponse"],
    totalResults: resources.length,
    startIndex: 1,
    itemsPerPage: resources.length,
    Resources: resources,
  });
}

/**
 * POST /api/scim/v2/Groups
 * Maps an Okta / Entra ID Group Push request (`displayName` + optional `members`) onto DevPulse RBAC roles.
 */
export async function POST(req: NextRequest) {
  const auth = await authenticateScimRequest(req);
  if (!auth.ok) return auth.response;

  let body: { displayName?: string; members?: Array<{ value?: string }> };
  try {
    body = (await req.json()) as { displayName?: string; members?: Array<{ value?: string }> };
  } catch {
    return scimError("Invalid JSON payload", 400, "invalidSyntax");
  }

  const displayName = String(body.displayName || "").trim();
  if (!displayName) {
    return scimError("SCIM Group requires displayName", 400, "invalidValue");
  }

  const mappedRole = mapScimRole(displayName);
  const memberIds = Array.isArray(body.members)
    ? body.members.map((m) => String(m?.value || "").trim()).filter(Boolean)
    : [];

  if (memberIds.length > 0 && mappedRole !== "owner") {
    await db
      .update(organizationMembers)
      .set({ role: mappedRole, updatedAt: new Date().toISOString() })
      .where(
        and(
          eq(organizationMembers.organizationId, auth.ctx.organizationId),
          ne(organizationMembers.role, "owner"),
          inArray(organizationMembers.id, memberIds)
        )
      );
  }

  const members = await db
    .select()
    .from(organizationMembers)
    .where(
      and(
        eq(organizationMembers.organizationId, auth.ctx.organizationId),
        eq(organizationMembers.role, mappedRole),
        eq(organizationMembers.status, "active")
      )
    );

  await recordAuditEvent({
    userId: auth.ctx.orgOwnerUserId,
    actorUsername: "scim-provisioner",
    organizationId: auth.ctx.organizationId,
    action: "scim.group_created",
    resourceType: "organization_member",
    resourceId: mappedRole,
    headers: req.headers,
    metadata: { displayName, mappedRole, assignedCount: memberIds.length },
  });

  const groupDef = ROLE_GROUPS.find((g) => g.id === mappedRole) ?? {
    id: mappedRole,
    displayName,
  };

  return scimJson(
    {
      schemas: ["urn:ietf:params:scim:schemas:core:2.0:Group"],
      id: groupDef.id,
      displayName: groupDef.displayName,
      members: members.map((m) => ({
        value: m.id,
        display: m.email || m.githubUsername,
        $ref: `${auth.ctx.baseUrl}/Users/${m.id}`,
      })),
      meta: {
        resourceType: "Group",
        location: `${auth.ctx.baseUrl}/Groups/${groupDef.id}`,
      },
    },
    201
  );
}
