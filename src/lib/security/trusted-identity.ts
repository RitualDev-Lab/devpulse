export interface SupabaseLikeUser {
  id: string;
  email?: string | null;
  email_confirmed_at?: string | null;
  confirmed_at?: string | null;
  app_metadata?: Record<string, unknown> | null;
  user_metadata?: Record<string, unknown> | null;
  identities?: Array<{ provider?: string; identity_data?: Record<string, unknown> | null }> | null;
}

/**
 * Extracts verified identity fields from Supabase Auth user objects.
 * SECURITY: Never derives `githubUsername` or authorization claims from client-writable `user_metadata`.
 */
export function extractTrustedUserIdentity(user: SupabaseLikeUser): {
  githubUsername: string;
  name: string | null;
  email: string | null;
  avatarUrl: string | null;
  hasVerifiedGitHubIdentity: boolean;
  hasVerifiedEmail: boolean;
} {
  const appMeta = (user.app_metadata || {}) as Record<string, unknown>;
  const displayMeta = (user.user_metadata || {}) as Record<string, unknown>;
  const ghIdentity = user.identities?.find((id) => id.provider === "github")?.identity_data || {};

  const verifiedHandle =
    (typeof appMeta.github_username === "string" && appMeta.github_username.trim()) ||
    (typeof ghIdentity.user_name === "string" && ghIdentity.user_name.trim()) ||
    (typeof ghIdentity.preferred_username === "string" && ghIdentity.preferred_username.trim()) ||
    "";

  const email = typeof user.email === "string" && user.email.trim() ? user.email.trim() : null;
  const fallbackSlug =
    email?.split("@")[0]?.replace(/[^a-zA-Z0-9-]/g, "-") || `dev_${user.id.slice(0, 8)}`;

  const githubUsername = verifiedHandle || fallbackSlug;
  const nameRaw =
    (typeof ghIdentity.full_name === "string" && ghIdentity.full_name) ||
    (typeof ghIdentity.name === "string" && ghIdentity.name) ||
    (typeof displayMeta.full_name === "string" && displayMeta.full_name) ||
    (typeof displayMeta.name === "string" && displayMeta.name) ||
    githubUsername;
  const avatarRaw =
    (typeof ghIdentity.avatar_url === "string" && ghIdentity.avatar_url) ||
    (typeof displayMeta.avatar_url === "string" && displayMeta.avatar_url) ||
    null;

  return {
    githubUsername,
    name: nameRaw || null,
    email,
    avatarUrl: avatarRaw,
    hasVerifiedGitHubIdentity: Boolean(verifiedHandle),
    hasVerifiedEmail: Boolean(email && (user.email_confirmed_at || user.confirmed_at)),
  };
}
