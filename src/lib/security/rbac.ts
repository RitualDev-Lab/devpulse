import { cache } from "react";
import { db } from "@/db";
import { projects, organizations, organizationMembers } from "@/db/schema";
import { eq, and, or, desc, inArray, sql } from "drizzle-orm";
import type { AuthenticatedUser } from "@/lib/auth";

import { normalizeOrgRole, type OrgRole } from "./org-roles";
import { canSessionAccessProjectScope, isSamlSession } from "./session-scope";
import { checkOpenFgaPermission, resolveOpenFgaConfig } from "./openfga";

export { VALID_ORG_ROLES, normalizeOrgRole, clampProvisionedRole, type OrgRole } from "./org-roles";

export interface ProjectAccessResult {
  project: typeof projects.$inferSelect;
  role: OrgRole;
  canRead: boolean;
  canWrite: boolean; // owner | admin | developer
  canManageSecurity: boolean; // owner | admin
  canManageBilling: boolean; // owner | billing
}

export function roleAllowsWrite(role: OrgRole): boolean {
  return role === "owner" || role === "admin" || role === "developer";
}

export function roleAllowsSecurityAdmin(role: OrgRole): boolean {
  return role === "owner" || role === "admin";
}

export function roleAllowsBilling(role: OrgRole): boolean {
  return role === "owner" || role === "billing";
}

/**
 * Resolves a user's effective RBAC role for a specific project:
 * - Direct creator (project.userId === user.id) -> "owner"
 * - Organization owner -> "owner"
 * - Active Organization member matching userId or githubUsername -> member.role ("owner" | "maintainer" | "viewer")
 */
export async function resolveProjectAccess(
  projectId: string,
  user: AuthenticatedUser
): Promise<ProjectAccessResult | null> {
  const [proj] = await db
    .select()
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);

  if (!proj) return null;

  // SAML SSO sessions are strictly scoped to ssoOrganizationId (never personal projects or other orgs)
  if (!canSessionAccessProjectScope(user, proj)) {
    return null;
  }

  const samlScoped = isSamlSession(user);

  if (!samlScoped && proj.userId === user.id) {
    return {
      project: proj,
      role: "owner",
      canRead: true,
      canWrite: true,
      canManageSecurity: true,
      canManageBilling: true,
    };
  }

  if (!proj.organizationId) {
    return null;
  }

  const [org] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.id, proj.organizationId))
    .limit(1);

  if (org && org.ownerUserId === user.id) {
    return {
      project: proj,
      role: "owner",
      canRead: true,
      canWrite: true,
      canManageSecurity: true,
      canManageBilling: true,
    };
  }

  const normalizedHandle = user.githubUsername.toLowerCase();
  const normalizedEmail = user.email ? user.email.toLowerCase() : null;
  // Never match organization invites against unverified/client-mutable handles or unconfirmed emails.
  const canMatchPendingHandle = Boolean(user.hasVerifiedGitHubIdentity);
  const canMatchPendingEmail = Boolean(normalizedEmail && user.hasVerifiedEmail !== false);
  const [membership] = await db
    .select()
    .from(organizationMembers)
    .where(
      and(
        eq(organizationMembers.organizationId, proj.organizationId),
        samlScoped
          ? eq(organizationMembers.userId, user.id)
          : or(
              eq(organizationMembers.userId, user.id),
              canMatchPendingHandle
                ? and(
                    eq(organizationMembers.status, "pending"),
                    eq(organizationMembers.githubUsername, normalizedHandle)
                  )
                : sql`0`,
              canMatchPendingEmail
                ? and(
                    eq(organizationMembers.status, "pending"),
                    sql`lower(${organizationMembers.email}) = ${normalizedEmail}`
                  )
                : sql`0`
            )
      )
    )
    .limit(1);

  if (!membership || membership.status === "suspended") return null;

  // Bind pending invitation cleanly on first access
  if (!membership.userId || membership.status === "pending") {
    db.update(organizationMembers)
      .set({ userId: user.id, status: "active", updatedAt: new Date().toISOString() })
      .where(eq(organizationMembers.id, membership.id))
      .catch(() => {});
  }

  const role = normalizeOrgRole(membership.role);
  const fgaCfg = resolveOpenFgaConfig();
  let canRead = true;
  let canWrite = roleAllowsWrite(role);
  let canManageSecurity = roleAllowsSecurityAdmin(role);

  if (fgaCfg.enabled && proj.organizationId) {
    const projectObj = `project:${proj.id}`;
    const orgObj = `organization:${proj.organizationId}`;
    const [fgaRead, fgaWrite, fgaSecrets] = await Promise.all([
      checkOpenFgaPermission({ userId: user.id, object: projectObj, parentOrgObject: orgObj, requiredRelation: "can_read", config: fgaCfg }),
      checkOpenFgaPermission({ userId: user.id, object: projectObj, parentOrgObject: orgObj, requiredRelation: "can_write", config: fgaCfg }),
      checkOpenFgaPermission({ userId: user.id, object: projectObj, parentOrgObject: orgObj, requiredRelation: "can_read_secrets", config: fgaCfg }),
    ]);
    canRead = fgaRead;
    if (!canRead) return null;
    canWrite = fgaWrite;
    canManageSecurity = canManageSecurity && fgaSecrets;
  }

  return {
    project: proj,
    role,
    canRead,
    canWrite,
    canManageSecurity,
    canManageBilling: roleAllowsBilling(role),
  };
}

/**
 * Lists all projects accessible to a user across multi-org / workspace memberships.
 */
export const listAccessibleProjects = cache(async function listAccessibleProjects(user: AuthenticatedUser) {
  if (isSamlSession(user)) {
    const ssoOrgId = user.ssoOrganizationId;
    if (!ssoOrgId) return [];

    const [memberships, ownedOrgs] = await Promise.all([
      db
        .select({
          organizationId: organizationMembers.organizationId,
          role: organizationMembers.role,
          status: organizationMembers.status,
        })
        .from(organizationMembers)
        .where(
          and(
            eq(organizationMembers.organizationId, ssoOrgId),
            eq(organizationMembers.userId, user.id)
          )
        ),
      db
        .select({ id: organizations.id })
        .from(organizations)
        .where(and(eq(organizations.id, ssoOrgId), eq(organizations.ownerUserId, user.id))),
    ]);

    let ssoRole: OrgRole | null = null;
    for (const m of memberships) {
      if (m.status !== "suspended") {
        ssoRole = normalizeOrgRole(m.role);
        break;
      }
    }
    if (ownedOrgs.length > 0) {
      ssoRole = "owner";
    }
    if (!ssoRole) return [];

    const rows = await db
      .select()
      .from(projects)
      .where(eq(projects.organizationId, ssoOrgId))
      .orderBy(desc(projects.createdAt));

    return rows.map((p) => ({ ...p, accessRole: ssoRole as OrgRole }));
  }

  const normalizedHandle = user.githubUsername.toLowerCase();
  const normalizedEmail = user.email ? user.email.toLowerCase() : null;
  const canMatchPendingHandle = Boolean(user.hasVerifiedGitHubIdentity);
  const canMatchPendingEmail = Boolean(normalizedEmail && user.hasVerifiedEmail !== false);

  const [memberships, ownedOrgs] = await Promise.all([
    db
      .select({
        organizationId: organizationMembers.organizationId,
        role: organizationMembers.role,
        status: organizationMembers.status,
      })
      .from(organizationMembers)
      .where(
        or(
          eq(organizationMembers.userId, user.id),
          canMatchPendingHandle
            ? and(
                eq(organizationMembers.status, "pending"),
                eq(organizationMembers.githubUsername, normalizedHandle)
              )
            : sql`0`,
          canMatchPendingEmail
            ? and(
                eq(organizationMembers.status, "pending"),
                sql`lower(${organizationMembers.email}) = ${normalizedEmail}`
              )
            : sql`0`
        )
      ),
    db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.ownerUserId, user.id)),
  ]);

  const orgRoleMap = new Map<string, OrgRole>();
  for (const m of memberships) {
    if (m.status === "suspended") continue;
    orgRoleMap.set(m.organizationId, normalizeOrgRole(m.role));
  }
  for (const o of ownedOrgs) {
    orgRoleMap.set(o.id, "owner");
  }

  const orgIds = Array.from(orgRoleMap.keys());

  const rows =
    orgIds.length > 0
      ? await db
          .select()
          .from(projects)
          .where(or(eq(projects.userId, user.id), inArray(projects.organizationId, orgIds)))
          .orderBy(desc(projects.createdAt))
      : await db
          .select()
          .from(projects)
          .where(eq(projects.userId, user.id))
          .orderBy(desc(projects.createdAt));

  return rows.map((p) => {
    const role: OrgRole =
      p.userId === user.id
        ? "owner"
        : (p.organizationId && orgRoleMap.get(p.organizationId)) || "viewer";
    return { ...p, accessRole: role };
  });
});
