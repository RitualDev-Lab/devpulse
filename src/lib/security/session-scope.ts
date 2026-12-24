// Pure session-scope helpers. Kept free of database imports so unit tests can verify them directly.

export interface AuthScopeSubject {
  id: string;
  authMethod?: "github" | "saml" | "oidc";
  ssoOrganizationId?: string | null;
}

export function isSamlSession(
  user: Pick<AuthScopeSubject, "authMethod" | "ssoOrganizationId">
): boolean {
  return (
    user.authMethod === "saml" ||
    user.authMethod === "oidc" ||
    Boolean(user.ssoOrganizationId)
  );
}

/**
 * SAML SSO sessions are strictly scoped to their single `ssoOrganizationId`.
 * They must never access personal projects (`organizationId === null`) or projects
 * belonging to any other organization, even if a `userId` or email matches.
 */
export function canSessionAccessProjectScope(
  user: AuthScopeSubject,
  project: { userId: string; organizationId: string | null }
): boolean {
  if (isSamlSession(user)) {
    return Boolean(user.ssoOrganizationId && project.organizationId === user.ssoOrganizationId);
  }
  return true;
}

/**
 * SSO sessions (SAML/OIDC) are strictly scoped to their single `ssoOrganizationId`.
 * They must never inspect, mutate, or administer any other organization even if a
 * global userId or handle matches.
 */
export function canSessionAccessOrgScope(
  user: Pick<AuthScopeSubject, "authMethod" | "ssoOrganizationId">,
  targetOrganizationId: string | null | undefined
): boolean {
  if (isSamlSession(user)) {
    return Boolean(
      user.ssoOrganizationId &&
        targetOrganizationId &&
        targetOrganizationId.trim() === user.ssoOrganizationId
    );
  }
  return true;
}

/**
 * Blocks SSO-scoped sessions from accessing or mutating global user-level resources
 * (personal organizations creation, personal R2/BYOS storage, personal custom domains,
 * or personal billing customer portals).
 */
export function canSessionMutateUserLevelResource(
  user: Pick<AuthScopeSubject, "authMethod" | "ssoOrganizationId">
): boolean {
  return !isSamlSession(user);
}
