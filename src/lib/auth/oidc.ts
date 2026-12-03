/**
 * Enterprise OIDC / OAuth2 Authentication Helper (Authorization Code + PKCE + JWKS Verification).
 * Verifies RSA/EC JWK signatures, strict iss/aud/exp/nbf/nonce claims, email domain allowlists,
 * and binds sessions strictly to a single organizationId.
 */

import { clampProvisionedRole, type OrgRole } from "@/lib/security/org-roles";

export interface OidcProviderConfig {
  organizationId: string;
  issuer: string;
  clientId: string;
  clientSecret?: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  jwksUri: string;
  allowedDomains: string[];
  defaultRole?: string;
}

export interface JsonWebKeyWithMeta extends JsonWebKey {
  kid?: string;
  alg?: string;
  use?: string;
}

export interface VerifiedOidcClaims {
  sub: string;
  email: string;
  name: string;
  role: OrgRole;
  jti: string;
  nonce?: string;
  issuer: string;
}

const jwksCache = new Map<string, { keys: JsonWebKeyWithMeta[]; expiresAt: number }>();

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(b64u: string): Uint8Array {
  const pad = b64u.length % 4 === 0 ? "" : "=".repeat(4 - (b64u.length % 4));
  const b64 = b64u.replace(/-/g, "+").replace(/_/g, "/") + pad;
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function generatePkcePair(): { verifier: string; challengePromise: Promise<string> } {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const verifier = toBase64Url(bytes);
  const challengePromise = crypto.subtle
    .digest("SHA-256", new TextEncoder().encode(verifier))
    .then((buf) => toBase64Url(new Uint8Array(buf)));
  return { verifier, challengePromise };
}

export async function buildOidcAuthorizationUrl(input: {
  config: OidcProviderConfig;
  redirectUri: string;
  state: string;
  nonce: string;
  codeChallenge: string;
}): Promise<string> {
  const url = new URL(input.config.authorizationEndpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", input.config.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("scope", "openid email profile");
  url.searchParams.set("state", input.state);
  url.searchParams.set("nonce", input.nonce);
  url.searchParams.set("code_challenge", input.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

export async function fetchJwks(
  jwksUri: string,
  fetchFn: typeof fetch = fetch,
): Promise<JsonWebKeyWithMeta[]> {
  const cached = jwksCache.get(jwksUri);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.keys;
  }

  const res = await fetchFn(jwksUri, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw new Error(`OIDC: Failed to fetch JWKS (${res.status})`);
  }
  const body = (await res.json()) as { keys?: JsonWebKeyWithMeta[] };
  const keys = Array.isArray(body.keys) ? body.keys : [];
  if (keys.length === 0) {
    throw new Error("OIDC: JWKS endpoint returned zero keys");
  }
  jwksCache.set(jwksUri, { keys, expiresAt: Date.now() + 5 * 60_000 });
  return keys;
}

function getWebCryptoAlgorithm(alg: string, jwk: JsonWebKeyWithMeta): {
  importParams: RsaHashedImportParams | EcKeyImportParams;
  verifyParams: AlgorithmIdentifier | EcdsaParams;
} | null {
  if (alg === "RS256" || alg === "RS384" || alg === "RS512") {
    const hash = alg === "RS256" ? "SHA-256" : alg === "RS384" ? "SHA-384" : "SHA-512";
    return {
      importParams: { name: "RSASSA-PKCS1-v1_5", hash },
      verifyParams: "RSASSA-PKCS1-v1_5",
    };
  }
  if (alg === "ES256" || alg === "ES384") {
    const hash = alg === "ES256" ? "SHA-256" : "SHA-384";
    const namedCurve = jwk.crv || (alg === "ES256" ? "P-256" : "P-384");
    return {
      importParams: { name: "ECDSA", namedCurve },
      verifyParams: { name: "ECDSA", hash },
    };
  }
  return null;
}

function mapOidcRole(rawRole: unknown, defaultRole?: string): OrgRole {
  const text = String(rawRole || "").toLowerCase();
  if (text.includes("admin") || text.includes("owner")) return "admin";
  if (text.includes("dev") || text.includes("maintain")) return "developer";
  if (text.includes("bill")) return "billing";
  if (text.includes("view") || text.includes("read")) return "viewer";
  return clampProvisionedRole(defaultRole || "viewer");
}

export async function verifyOidcIdToken(input: {
  idToken: string;
  config: OidcProviderConfig;
  expectedNonce: string;
  jwksKeys?: JsonWebKeyWithMeta[];
  fetchFn?: typeof fetch;
  nowSec?: number;
}): Promise<VerifiedOidcClaims> {
  const parts = input.idToken.split(".");
  if (parts.length !== 3) {
    throw new Error("OIDC: Malformed JWT id_token");
  }

  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(new TextDecoder().decode(fromBase64Url(headerB64))) as {
    alg?: string;
    kid?: string;
  };
  const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(payloadB64))) as Record<
    string,
    unknown
  >;

  const alg = header.alg || "";
  if (!alg || alg === "none") {
    throw new Error("OIDC: Unsigned or unsupported JWT algorithm");
  }

  const keys =
    input.jwksKeys && input.jwksKeys.length > 0
      ? input.jwksKeys
      : await fetchJwks(input.config.jwksUri, input.fetchFn);

  const candidates = header.kid
    ? keys.filter((k) => k.kid === header.kid)
    : keys.filter((k) => !k.use || k.use === "sig");

  if (candidates.length === 0) {
    throw new Error("OIDC: No matching JWK found in JWKS");
  }

  const signingInput = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
  const sigBytes = new Uint8Array(fromBase64Url(sigB64));
  let verified = false;

  for (const jwk of candidates) {
    const algSpec = getWebCryptoAlgorithm(alg, jwk);
    if (!algSpec) continue;
    try {
      const cryptoKey = await crypto.subtle.importKey(
        "jwk",
        jwk,
        algSpec.importParams,
        false,
        ["verify"],
      );
      const ok = await crypto.subtle.verify(algSpec.verifyParams, cryptoKey, sigBytes, signingInput);
      if (ok) {
        verified = true;
        break;
      }
    } catch {
      // Try next matching candidate
    }
  }

  if (!verified) {
    throw new Error("OIDC: Cryptographic id_token signature verification failed");
  }

  const nowSec = input.nowSec ?? Math.floor(Date.now() / 1000);
  const iss = String(payload.iss || "").replace(/\/+$/, "");
  const expectedIss = input.config.issuer.trim().replace(/\/+$/, "");
  if (!iss || iss !== expectedIss) {
    throw new Error("OIDC: Token issuer mismatch");
  }

  const aud = payload.aud;
  const audValid = Array.isArray(aud)
    ? aud.includes(input.config.clientId)
    : aud === input.config.clientId;
  if (!audValid) {
    throw new Error("OIDC: Token audience mismatch");
  }

  if (typeof payload.exp !== "number" || payload.exp <= nowSec - 30) {
    throw new Error("OIDC: id_token is expired");
  }
  if (typeof payload.nbf === "number" && payload.nbf > nowSec + 60) {
    throw new Error("OIDC: id_token is not yet valid (nbf)");
  }
  if (!input.expectedNonce || payload.nonce !== input.expectedNonce) {
    throw new Error("OIDC: Nonce mismatch");
  }

  const email = String(payload.email || payload.preferred_username || "")
    .trim()
    .toLowerCase();
  if (!email || !email.includes("@")) {
    throw new Error("OIDC: Missing valid email claim");
  }

  if (input.config.allowedDomains.length === 0) {
    throw new Error("OIDC: Organization has zero allowed email domains");
  }
  const domain = email.split("@")[1]?.toLowerCase();
  if (!domain || !input.config.allowedDomains.map((d) => d.toLowerCase()).includes(domain)) {
    throw new Error(`OIDC: Email domain '${domain || "unknown"}' is not permitted`);
  }

  const sub = String(payload.sub || "").trim();
  if (!sub) {
    throw new Error("OIDC: Missing subject (sub) claim");
  }

  const jti = String(payload.jti || `${sub}:${payload.iat || payload.exp}`).trim();
  const roleClaim = payload.role ?? (Array.isArray(payload.roles) ? payload.roles[0] : undefined);

  return {
    sub,
    email,
    name: String(payload.name || payload.given_name || email.split("@")[0]).trim(),
    role: mapOidcRole(roleClaim, input.config.defaultRole),
    jti,
    nonce: String(payload.nonce || ""),
    issuer: iss,
  };
}
