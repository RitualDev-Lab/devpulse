import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { assertRecordOwnedByTenant, TenantIsolationError, type TenantIdentityScope } from "../src/lib/security/tenant-core";
import { extractTrustedUserIdentity } from "../src/lib/security/trusted-identity";
import { canSessionAccessProjectScope } from "../src/lib/security/session-scope";
import { buildRateLimitHeaders } from "../src/lib/security/rate-limit-headers";
import { readBoundedRequestText } from "../src/lib/validation/event-ingest";

function makeTenant(overrides: Partial<TenantIdentityScope> = {}): TenantIdentityScope {
  return {
    projectId: overrides.projectId || "prj_ws_a",
    workspaceId: overrides.workspaceId === undefined ? "ws_alpha" : overrides.workspaceId,
    organizationId: overrides.organizationId === undefined ? "org_alpha" : overrides.organizationId,
  };
}

test("assertRecordOwnedByTenant blocks cross-tenant IDOR access for projects, workspaces, and orgs", () => {
  const tenantA = makeTenant({
    projectId: "prj_alpha",
    workspaceId: "ws_alpha",
    organizationId: "org_alpha",
  });

  const ownedEvent = { id: "err_1", projectId: "prj_alpha", workspaceId: "ws_alpha" };
  assert.equal(assertRecordOwnedByTenant(tenantA, ownedEvent), ownedEvent);

  // Workspace A cannot read/mutate a record belonging to Workspace B
  assert.throws(
    () => assertRecordOwnedByTenant(tenantA, { id: "err_2", projectId: "prj_beta", workspaceId: "ws_beta" }),
    (err: unknown) => err instanceof TenantIsolationError && err.status === 403
  );

  assert.throws(
    () => assertRecordOwnedByTenant(tenantA, { id: "bill_2", workspaceId: "ws_beta" }),
    (err: unknown) => err instanceof TenantIsolationError && err.status === 403
  );

  assert.throws(
    () => assertRecordOwnedByTenant(tenantA, { id: "org_rec_2", organizationId: "org_beta" }),
    (err: unknown) => err instanceof TenantIsolationError && err.status === 403
  );

  assert.throws(
    () => assertRecordOwnedByTenant(tenantA, null),
    (err: unknown) => err instanceof TenantIsolationError && err.status === 404
  );

  assert.equal(assertRecordOwnedByTenant(tenantA, null, { allowNull: true }), null);
});

test("SAML SSO sessions cannot cross-access personal or other-organization projects", () => {
  const samlSubject = {
    id: "usr_1",
    authMethod: "saml" as const,
    ssoOrganizationId: "org_alpha",
  };
  assert.equal(
    canSessionAccessProjectScope(samlSubject, { userId: "usr_1", organizationId: "org_alpha" }),
    true
  );
  assert.equal(
    canSessionAccessProjectScope(samlSubject, { userId: "usr_1", organizationId: "org_beta" }),
    false
  );
  assert.equal(
    canSessionAccessProjectScope(samlSubject, { userId: "usr_1", organizationId: null }),
    false
  );
});

test("extractTrustedUserIdentity never derives githubUsername or verification status from user_metadata", () => {
  // Attacker modifies client-writable user_metadata.user_name to target another maintainer's handle
  const forgedOnly = extractTrustedUserIdentity({
    id: "12345678-abcd-ef00",
    email: "attacker@example.com",
    email_confirmed_at: null,
    app_metadata: {},
    user_metadata: {
      user_name: "victim_org_admin",
      preferred_username: "victim_org_admin",
      avatar_url: "https://example.com/a.png",
    },
    identities: [],
  });

  assert.notEqual(forgedOnly.githubUsername, "victim_org_admin");
  assert.equal(forgedOnly.githubUsername, "attacker");
  assert.equal(forgedOnly.hasVerifiedGitHubIdentity, false);
  assert.equal(forgedOnly.hasVerifiedEmail, false);

  // Genuine GitHub OAuth identity uses identities[] instead of spoofed user_metadata
  const oauthUser = extractTrustedUserIdentity({
    id: "87654321-abcd-ef00",
    email: "real@ritualdev.in",
    email_confirmed_at: "2026-12-01T00:00:00Z",
    app_metadata: {},
    user_metadata: { user_name: "spoofed_handle" },
    identities: [
      {
        provider: "github",
        identity_data: { user_name: "verified_gh_owner", full_name: "Real Owner" },
      },
    ],
  });

  assert.equal(oauthUser.githubUsername, "verified_gh_owner");
  assert.equal(oauthUser.hasVerifiedGitHubIdentity, true);
  assert.equal(oauthUser.hasVerifiedEmail, true);
});

test("readBoundedRequestText enforces compressed + decompressed byte limits against gzip bombs", async () => {
  const smallPayload = JSON.stringify({ streams: [{ stream: { app: "web" }, values: [["1700000000000000000", "ok"]] }] });
  const gzipSmall = zlib.gzipSync(Buffer.from(smallPayload, "utf8"));
  const validReq = new Request("https://devpulse.ritualdev.in/api/v1/loki/api/v1/push", {
    method: "POST",
    headers: { "content-type": "application/json", "content-encoding": "gzip" },
    body: gzipSmall,
  });

  const okRes = await readBoundedRequestText(validReq, 16 * 1024);
  assert.equal(okRes.ok, true);
  if (okRes.ok) {
    assert.equal(okRes.text, smallPayload);
  }

  // Highly compressible payload expanding past limit (gzip bomb protection)
  const bombUncompressed = Buffer.from("A".repeat(48 * 1024), "utf8");
  const gzipBomb = zlib.gzipSync(bombUncompressed);
  assert.ok(gzipBomb.byteLength < 4096, "compressed bomb should be small on the wire");

  const bombReq = new Request("https://devpulse.ritualdev.in/api/v1/loki/api/v1/push", {
    method: "POST",
    headers: { "content-type": "application/json", "content-encoding": "gzip" },
    body: gzipBomb,
  });

  const bombRes = await readBoundedRequestText(bombReq, 8192);
  assert.equal(bombRes.ok, false);
  if (!bombRes.ok) {
    assert.equal(bombRes.status, 413);
  }

  const unsupportedReq = new Request("https://devpulse.ritualdev.in/api/v1/loki/api/v1/push", {
    method: "POST",
    headers: { "content-encoding": "br" },
    body: "abc",
  });
  const unsupportedRes = await readBoundedRequestText(unsupportedReq, 8192);
  assert.equal(unsupportedRes.ok, false);
  if (!unsupportedRes.ok) {
    assert.equal(unsupportedRes.status, 415);
  }
});

test("buildRateLimitHeaders emits standardized X-DevPulse-Rate-Limit-* headers", () => {
  const allowedHeaders = buildRateLimitHeaders({
    allowed: true,
    limit: 500,
    remaining: 42,
    resetAtEpoch: 1796370000,
    retryAfterSeconds: 18,
  });
  assert.equal(allowedHeaders["X-DevPulse-Rate-Limit-Limit"], "500");
  assert.equal(allowedHeaders["X-DevPulse-Rate-Limit-Remaining"], "42");
  assert.equal(allowedHeaders["X-DevPulse-Rate-Limit-Reset"], "1796370000");
  assert.equal(allowedHeaders["Retry-After"], undefined);

  const blockedHeaders = buildRateLimitHeaders({
    allowed: false,
    limit: 500,
    remaining: 0,
    resetAtEpoch: 1796370000,
    retryAfterSeconds: 18,
  });
  assert.equal(blockedHeaders["X-DevPulse-Rate-Limit-Remaining"], "0");
  assert.equal(blockedHeaders["Retry-After"], "18");
});

test("Zero-Storage Ephemeral BYOK, StatusSubscribe Turnstile, and Trust/Privacy routes exist", () => {
  const testDir = path.dirname(fileURLToPath(import.meta.url));
  const root = path.resolve(testDir, "..");

  const connectorsSrc = fs.readFileSync(
    path.join(root, "src/app/api/v1/projects/connectors/route.ts"),
    "utf8"
  );
  assert.match(connectorsSrc, /ephemeralKeys === true \|\| body\.storeKeys === false/);
  assert.match(connectorsSrc, /ephemeralSecrets/);

  const statusWidgetSrc = fs.readFileSync(
    path.join(root, "src/components/portal/StatusSubscribeWidget.tsx"),
    "utf8"
  );
  assert.match(statusWidgetSrc, /TurnstileWidget/);
  assert.match(statusWidgetSrc, /turnstileToken/);

  for (const routeFile of [
    "src/app/trust/page.tsx",
    "src/app/privacy/page.tsx",
    "src/app/privacy/subprocessors/page.tsx",
    "src/app/privacy/dpdp/page.tsx",
  ]) {
    assert.equal(fs.existsSync(path.join(root, routeFile)), true, `Missing route ${routeFile}`);
  }
});
