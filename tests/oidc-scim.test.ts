import crypto from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";
import { verifyOidcIdToken, type OidcProviderConfig } from "../src/lib/auth/oidc";
import {
  consumeAssertionIdOnce,
  resetLocalReplayCacheForTesting,
} from "../src/lib/saml/replay-cache";

function signRs256Jwt(
  payload: Record<string, unknown>,
  privateKey: crypto.KeyObject,
  kid = "oidc-key-1",
): string {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT", kid })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.sign("sha256", Buffer.from(`${header}.${body}`), privateKey).toString("base64url");
  return `${header}.${body}.${sig}`;
}

test("verifyOidcIdToken verifies RSA JWK signature, claims, domain, and rejects mismatches", async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = {
    ...(publicKey.export({ format: "jwk" }) as Record<string, unknown>),
    kid: "oidc-key-1",
    use: "sig",
    alg: "RS256",
  };

  const config: OidcProviderConfig = {
    organizationId: "org_acme",
    issuer: "https://idp.acme.test",
    clientId: "client_devpulse",
    authorizationEndpoint: "https://idp.acme.test/authorize",
    tokenEndpoint: "https://idp.acme.test/token",
    jwksUri: "https://idp.acme.test/jwks.json",
    allowedDomains: ["acme.test"],
    defaultRole: "viewer",
  };

  const now = Math.floor(Date.now() / 1000);
  const validToken = signRs256Jwt(
    {
      iss: "https://idp.acme.test",
      aud: "client_devpulse",
      sub: "user-42",
      email: "Alice@Acme.Test",
      name: "Alice Admin",
      role: "Org Admin",
      nonce: "nonce-xyz",
      jti: "jti-unique-1",
      exp: now + 300,
    },
    privateKey,
  );

  const claims = await verifyOidcIdToken({
    idToken: validToken,
    config,
    expectedNonce: "nonce-xyz",
    jwksKeys: [jwk],
    nowSec: now,
  });

  assert.equal(claims.email, "alice@acme.test");
  assert.equal(claims.role, "admin");
  assert.equal(claims.jti, "jti-unique-1");

  // Nonce mismatch must fail closed
  await assert.rejects(
    verifyOidcIdToken({
      idToken: validToken,
      config,
      expectedNonce: "wrong-nonce",
      jwksKeys: [jwk],
      nowSec: now,
    }),
    /Nonce mismatch/,
  );

  // Disallowed domain must fail closed
  const badDomainToken = signRs256Jwt(
    {
      iss: "https://idp.acme.test",
      aud: "client_devpulse",
      sub: "user-99",
      email: "eve@attacker.evil",
      nonce: "nonce-xyz",
      exp: now + 300,
    },
    privateKey,
  );
  await assert.rejects(
    verifyOidcIdToken({
      idToken: badDomainToken,
      config,
      expectedNonce: "nonce-xyz",
      jwksKeys: [jwk],
      nowSec: now,
    }),
    /not permitted/,
  );

  // Unsigned alg=none token must fail closed
  const algNoneHeader = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
  const algNoneBody = Buffer.from(
    JSON.stringify({
      iss: "https://idp.acme.test",
      aud: "client_devpulse",
      sub: "spoof",
      email: "spoof@acme.test",
      nonce: "nonce-xyz",
      exp: now + 300,
    }),
  ).toString("base64url");
  await assert.rejects(
    verifyOidcIdToken({
      idToken: `${algNoneHeader}.${algNoneBody}.`,
      config,
      expectedNonce: "nonce-xyz",
      jwksKeys: [jwk],
      nowSec: now,
    }),
    /Unsigned/,
  );
});

test("consumeAssertionIdOnce blocks assertion/JTI replay within same organization", async () => {
  resetLocalReplayCacheForTesting();
  const first = await consumeAssertionIdOnce("org_1", "assert_abc", 120);
  const second = await consumeAssertionIdOnce("org_1", "assert_abc", 120);
  const differentOrg = await consumeAssertionIdOnce("org_2", "assert_abc", 120);

  assert.equal(first.accepted, true);
  assert.equal(second.accepted, false);
  assert.equal(differentOrg.accepted, true);
});
