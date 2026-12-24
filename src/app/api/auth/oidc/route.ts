import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  samlConfig,
  samlSessions,
  organizations,
  organizationMembers,
  users,
} from "@/db/schema";
import { eq, and, or, sql } from "drizzle-orm";
import {
  buildOidcAuthorizationUrl,
  generatePkcePair,
  verifyOidcIdToken,
  type OidcProviderConfig,
} from "@/lib/auth/oidc";
import { parseAllowedDomains } from "@/lib/saml/saml-core";
import { consumeAssertionIdOnce } from "@/lib/saml/replay-cache";
import {
  SSO_SESSION_COOKIE,
  buildSsoCookieOptions,
  createSsoSessionToken,
} from "@/lib/saml/sso-session";
import { recordAuditEvent } from "@/lib/security/audit";
import {
  resolveSafePublicOrigin,
  sanitizeRelativeRedirectPath,
} from "@/lib/security/origin";

export const dynamic = "force-dynamic";

const OIDC_TX_TTL_MS = 10 * 60_000;

interface OidcStoredMetadata {
  tokenEndpoint?: string;
  jwksUri?: string;
  clientSecret?: string;
  pkceVerifier?: string;
  nonce?: string;
}

function parseOidcConfigRow(
  cfg: typeof samlConfig.$inferSelect,
): OidcProviderConfig | null {
  if (!cfg.isActive || cfg.provider.toLowerCase() !== "oidc") return null;
  let meta: OidcStoredMetadata = {};
  if (cfg.idpCertificate.trim().startsWith("{")) {
    try {
      meta = JSON.parse(cfg.idpCertificate) as OidcStoredMetadata;
    } catch {
      return null;
    }
  } else {
    // Allow direct JWKS URL in idpCertificate when paired with conventional token endpoint
    meta = { jwksUri: cfg.idpCertificate.trim() };
  }

  const issuer = cfg.idpEntityId.trim().replace(/\/+$/, "");
  const authorizationEndpoint = cfg.idpSsoUrl.trim();
  const tokenEndpoint =
    meta.tokenEndpoint?.trim() || `${issuer}/oauth/token`;
  const jwksUri = meta.jwksUri?.trim() || `${issuer}/.well-known/jwks.json`;
  const allowedDomains = parseAllowedDomains(cfg.allowedDomains);

  if (!issuer || !authorizationEndpoint || !cfg.spEntityId || allowedDomains.length === 0) {
    return null;
  }

  return {
    organizationId: cfg.organizationId,
    issuer,
    clientId: cfg.spEntityId.trim(),
    clientSecret: meta.clientSecret?.trim() || process.env.OIDC_CLIENT_SECRET?.trim(),
    authorizationEndpoint,
    tokenEndpoint,
    jwksUri,
    allowedDomains,
    defaultRole: cfg.defaultRole,
  };
}

/**
 * GET /api/auth/oidc
 * - Initiates OIDC Authorization Code + PKCE flow (`?org=<idOrSlug>`)
 * - Or completes OIDC callback (`?code=...&state=...`) with JWKS cryptographic verification
 */
export async function GET(req: NextRequest) {
  const origin = resolveSafePublicOrigin(req);
  if (process.env.DEVPULSE_DISABLE_SSO === "true") {
    return NextResponse.redirect(`${origin}/dashboard?error=sso-temporarily-disabled`);
  }
  const redirectUri = `${origin}/api/auth/oidc`;
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");

  // Callback branch
  if (code || state) {
    if (!code || !state || !state.startsWith("oidc_")) {
      return NextResponse.redirect(`${origin}/?error=oidc-invalid-callback`);
    }

    const [txRow] = await db
      .delete(samlSessions)
      .where(eq(samlSessions.id, state))
      .returning();

    if (!txRow || Date.parse(txRow.expiresAt) < Date.now()) {
      return NextResponse.redirect(`${origin}/?error=oidc-session-expired`);
    }

    let txMeta: { pkceVerifier: string; nonce: string } | null = null;
    try {
      txMeta = txRow.requestId ? (JSON.parse(txRow.requestId) as { pkceVerifier: string; nonce: string }) : null;
    } catch {
      txMeta = null;
    }
    if (!txMeta?.pkceVerifier || !txMeta?.nonce) {
      return NextResponse.redirect(`${origin}/?error=oidc-invalid-state`);
    }

    const [cfgRow] = await db
      .select()
      .from(samlConfig)
      .where(and(eq(samlConfig.organizationId, txRow.organizationId), eq(samlConfig.isActive, true)))
      .limit(1);

    const oidcConfig = cfgRow ? parseOidcConfigRow(cfgRow) : null;
    if (!oidcConfig) {
      return NextResponse.redirect(`${origin}/?error=oidc-not-configured`);
    }

    const tokenBody = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      client_id: oidcConfig.clientId,
      code_verifier: txMeta.pkceVerifier,
      ...(oidcConfig.clientSecret ? { client_secret: oidcConfig.clientSecret } : {}),
    });

    const tokenRes = await fetch(oidcConfig.tokenEndpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: tokenBody.toString(),
      signal: AbortSignal.timeout(8000),
    });

    if (!tokenRes.ok) {
      return NextResponse.redirect(`${origin}/?error=oidc-token-exchange-failed`);
    }

    const tokenJson = (await tokenRes.json()) as { id_token?: string };
    if (!tokenJson.id_token) {
      return NextResponse.redirect(`${origin}/?error=oidc-missing-id-token`);
    }

    try {
      const claims = await verifyOidcIdToken({
        idToken: tokenJson.id_token,
        config: oidcConfig,
        expectedNonce: txMeta.nonce,
      });

      const replay = await consumeAssertionIdOnce(oidcConfig.organizationId, claims.jti, 600);
      if (!replay.accepted) {
        return NextResponse.redirect(`${origin}/?error=oidc-token-replay`);
      }

      const [existingMember] = await db
        .select()
        .from(organizationMembers)
        .where(
          and(
            eq(organizationMembers.organizationId, oidcConfig.organizationId),
            sql`lower(${organizationMembers.email}) = ${claims.email}`,
          ),
        )
        .limit(1);

      if (existingMember?.status === "suspended") {
        return NextResponse.redirect(`${origin}/?error=sso-suspended`);
      }

      let userId: string;
      let actorUsername: string;
      const isActiveMember =
        existingMember?.status === "active" && Boolean(existingMember.userId);
      const memberUser =
        isActiveMember && existingMember?.userId
          ? (
              await db
                .select()
                .from(users)
                .where(eq(users.id, existingMember.userId))
                .limit(1)
            )[0]
          : undefined;
      const canReuseMemberUser =
        Boolean(memberUser) &&
        (memberUser!.id.startsWith("sso_") ||
          memberUser!.id.startsWith("scim_") ||
          memberUser!.email?.toLowerCase() === claims.email.toLowerCase());

      if (memberUser && canReuseMemberUser) {
        userId = memberUser.id;
        actorUsername = memberUser.githubUsername;
      } else {
        userId = `sso_${crypto.randomUUID().replace(/-/g, "")}`;
        const local = claims.email.split("@")[0].replace(/[^a-z0-9_-]/gi, "-").slice(0, 20) || "sso";
        actorUsername = `${local.toLowerCase()}-oidc-${crypto.randomUUID().slice(0, 6)}`;
        await db.insert(users).values({
          id: userId,
          githubUsername: actorUsername,
          name: claims.name,
          email: claims.email,
          storageTier: "team",
          customDomainVerified: false,
        });
      }

      if (existingMember && existingMember.status === "active") {
        await db
          .update(organizationMembers)
          .set({
            userId,
            email: claims.email,
            status: "active",
            role: existingMember.role === "owner" ? "owner" : claims.role,
            updatedAt: new Date().toISOString(),
          })
          .where(eq(organizationMembers.id, existingMember.id));
      } else if (!existingMember) {
        await db.insert(organizationMembers).values({
          id: `mem_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
          organizationId: oidcConfig.organizationId,
          userId,
          githubUsername: actorUsername,
          email: claims.email,
          role: claims.role,
          status: "active",
        });
      }

      await recordAuditEvent({
        userId,
        actorUsername,
        organizationId: oidcConfig.organizationId,
        action: "auth.oidc_login",
        resourceType: "user",
        resourceId: userId,
        headers: req.headers,
        metadata: { email: claims.email, issuer: claims.issuer, role: claims.role },
      });

      const sessionToken = await createSsoSessionToken({
        userId,
        organizationId: oidcConfig.organizationId,
        email: claims.email,
        name: claims.name,
        provider: "oidc",
      });

      const redirectTo = sanitizeRelativeRedirectPath(txRow.redirectTo);
      const response = NextResponse.redirect(`${origin}${redirectTo}`, 302);
      response.cookies.set(
        SSO_SESSION_COOKIE,
        sessionToken,
        buildSsoCookieOptions(origin.startsWith("https://")),
      );
      return response;
    } catch (err) {
      console.error("GET /api/auth/oidc verification error:", err);
      return NextResponse.redirect(`${origin}/?error=oidc-verification-failed`);
    }
  }

  // Initiation branch
  const orgParam = req.nextUrl.searchParams.get("org")?.trim();
  if (!orgParam) {
    return NextResponse.redirect(`${origin}/dashboard?error=oidc-org-required`);
  }

  const [org] = await db
    .select()
    .from(organizations)
    .where(or(eq(organizations.id, orgParam), eq(organizations.slug, orgParam.toLowerCase())))
    .limit(1);
  if (!org) {
    return NextResponse.redirect(`${origin}/dashboard?error=sso-org-not-found`);
  }

  const [cfgRow] = await db
    .select()
    .from(samlConfig)
    .where(eq(samlConfig.organizationId, org.id))
    .limit(1);
  const oidcConfig = cfgRow ? parseOidcConfigRow(cfgRow) : null;
  if (!oidcConfig) {
    return NextResponse.redirect(`${origin}/dashboard?error=oidc-not-configured`);
  }

  const stateId = `oidc_${crypto.randomUUID().replace(/-/g, "")}`;
  const nonce = `n_${crypto.randomUUID().replace(/-/g, "")}`;
  const { verifier, challengePromise } = generatePkcePair();
  const codeChallenge = await challengePromise;
  const redirectTo = sanitizeRelativeRedirectPath(req.nextUrl.searchParams.get("redirect"));

  await db.insert(samlSessions).values({
    id: stateId,
    organizationId: org.id,
    redirectTo,
    expiresAt: new Date(Date.now() + OIDC_TX_TTL_MS).toISOString(),
    requestId: JSON.stringify({ pkceVerifier: verifier, nonce }),
  });

  const authUrl = await buildOidcAuthorizationUrl({
    config: oidcConfig,
    redirectUri,
    state: stateId,
    nonce,
    codeChallenge,
  });

  return NextResponse.redirect(authUrl, 302);
}
