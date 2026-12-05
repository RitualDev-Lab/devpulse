// Pure role helpers. Kept free of database imports so SAML and SCIM code and their tests can use them.

export type OrgRole = "owner" | "admin" | "developer" | "viewer" | "billing";

export const VALID_ORG_ROLES: readonly OrgRole[] = [
  "owner",
  "admin",
  "developer",
  "viewer",
  "billing",
];

/**
 * Normalizes legacy role names ("maintainer" -> "developer") cleanly.
 */
export function normalizeOrgRole(raw?: string | null): OrgRole {
  const r = String(raw || "viewer").trim().toLowerCase();
  if (r === "maintainer") return "developer";
  if ((VALID_ORG_ROLES as readonly string[]).includes(r)) return r as OrgRole;
  return "viewer";
}

/**
 * Role an identity provider (SAML or SCIM) may assign. Provisioning never grants ownership;
 * an owner-level claim is capped at admin. Existing owners are protected by the callers.
 */
export function clampProvisionedRole(raw?: string | null): OrgRole {
  const role = normalizeOrgRole(raw);
  return role === "owner" ? "admin" : role;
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

export type FieldPermission =
  | "pii:unmask"
  | "billing:read"
  | "billing:write"
  | "audit:export"
  | "secrets:read"
  | "alerts:ack"
  | "issues:write";

const ROLE_FIELD_PERMISSIONS: Record<OrgRole, readonly FieldPermission[]> = {
  owner: [
    "pii:unmask",
    "billing:read",
    "billing:write",
    "audit:export",
    "secrets:read",
    "alerts:ack",
    "issues:write",
  ],
  admin: [
    "pii:unmask",
    "billing:read",
    "audit:export",
    "secrets:read",
    "alerts:ack",
    "issues:write",
  ],
  developer: ["alerts:ack", "issues:write"],
  billing: ["billing:read", "billing:write"],
  viewer: [],
};

export function resolveRoleFieldPermissions(role: OrgRole): readonly FieldPermission[] {
  return ROLE_FIELD_PERMISSIONS[role] || [];
}

/**
 * Computes effective RBAC + ABAC field-level permissions.
 * When OpenFGA or SAML/environment ABAC restricts secrets (`canReadSecrets === false`),
 * `pii:unmask` and `secrets:read` are stripped even for admin roles.
 */
export function resolveAbacFieldPermissions(params: {
  role: OrgRole;
  canReadSecrets?: boolean;
  denyPiiUnmask?: boolean;
}): readonly FieldPermission[] {
  const base = ROLE_FIELD_PERMISSIONS[params.role] || [];
  return base.filter((perm) => {
    if (params.canReadSecrets === false && (perm === "secrets:read" || perm === "pii:unmask")) {
      return false;
    }
    if (params.denyPiiUnmask && perm === "pii:unmask") {
      return false;
    }
    return true;
  });
}

export function hasFieldPermission(
  permissions: readonly FieldPermission[] | OrgRole | null | undefined,
  required: FieldPermission
): boolean {
  if (!permissions) return false;
  if (typeof permissions === "string") {
    return (ROLE_FIELD_PERMISSIONS[permissions] || []).includes(required);
  }
  return permissions.includes(required);
}
