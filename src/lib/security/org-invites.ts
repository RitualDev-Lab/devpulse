export interface PendingInviteCandidate {
  id: string;
  organizationId: string;
  userId: string | null;
  githubUsername: string;
  email: string | null;
  status: string;
  role: string;
}

export interface InviteAcceptSubject {
  id: string;
  githubUsername: string;
  email: string | null;
  authMethod?: "github" | "saml" | "oidc";
  ssoOrganizationId?: string | null;
  hasVerifiedGitHubIdentity?: boolean;
  hasVerifiedEmail?: boolean;
}

export const UNBOUND_INVITE_HANDLE_PREFIX = "invite_pending_";

export function isExplicitGitHubInviteHandle(handle: string | null | undefined): boolean {
  const clean = (handle || "").trim().toLowerCase();
  return Boolean(clean) && !clean.startsWith(UNBOUND_INVITE_HANDLE_PREFIX);
}

/**
 * Verifies whether an authenticated primary user may accept a pending organization invitation.
 * Fails closed against:
 * - SSO-scoped sessions
 * - Already-bound or non-pending memberships
 * - Unverified GitHub handles or unverified email claims
 * - Split-identity invitations where an attacker combined another user's GitHub handle with an attacker-controlled email
 */
export function canUserAcceptPendingInvite(
  user: InviteAcceptSubject,
  invite: PendingInviteCandidate
): { allowed: boolean; reason?: string } {
  if (user.authMethod === "saml" || user.authMethod === "oidc" || user.ssoOrganizationId) {
    return { allowed: false, reason: "SSO sessions cannot accept invitations for other accounts" };
  }

  if (invite.status !== "pending" || invite.userId !== null) {
    return { allowed: false, reason: "Invitation is no longer pending" };
  }

  const normalizedInviteEmail = invite.email?.trim().toLowerCase() || null;
  const hasExplicitHandle = isExplicitGitHubInviteHandle(invite.githubUsername);
  const normalizedInviteHandle = invite.githubUsername.trim().toLowerCase();

  if (!normalizedInviteEmail && !hasExplicitHandle) {
    return { allowed: false, reason: "Invitation has no valid identity target" };
  }

  if (normalizedInviteEmail) {
    const userEmail = user.email?.trim().toLowerCase() || null;
    if (!user.hasVerifiedEmail || !userEmail || userEmail !== normalizedInviteEmail) {
      return {
        allowed: false,
        reason: "Verified email address does not match invitation recipient",
      };
    }
  }

  if (hasExplicitHandle) {
    const userHandle = user.githubUsername.trim().toLowerCase();
    if (!user.hasVerifiedGitHubIdentity || userHandle !== normalizedInviteHandle) {
      return {
        allowed: false,
        reason: "Verified GitHub handle does not match invitation recipient",
      };
    }
  }

  return { allowed: true };
}
