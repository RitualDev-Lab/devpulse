import test from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@libsql/client";

import { initDb } from "../src/db/setup";
import {
  buildGscPendingState,
  GSC_SCOPE,
  listVerifiedSites,
  querySearchAnalytics,
  parseGscPendingState,
  refreshGoogleAccessToken,
  verifyGoogleSearchGrant,
} from "../src/lib/seo/gsc/google";
import { completeSearchConsoleLink } from "../src/lib/seo/gsc/link";
import {
  deleteSearchConsoleConnection,
  loadSearchConsoleConnection,
  loadSearchConsoleRefreshToken,
  saveSearchConsoleConnection,
  selectSearchConsoleSite,
} from "../src/lib/seo/gsc/store";

const NOW = Date.UTC(2026, 0, 31, 12, 0, 0);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

async function setup(prefix: string) {
  const client = createClient({ url: ":memory:" });
  await initDb(client as never);
  await client.execute(`INSERT INTO users (id, github_username) VALUES ('u_${prefix}', '${prefix}')`);
  await client.execute(
    `INSERT INTO projects (id, user_id, name, slug, telemetry_api_key) VALUES ('prj_${prefix}', 'u_${prefix}', 'P', 'p-${prefix}', 'key_${prefix}')`
  );
  return client;
}

test("pending link state accepts only a fresh state for the same user", () => {
  const state = buildGscPendingState("prj_a", "u_a", NOW);
  const raw = JSON.stringify(state);
  assert.deepEqual(parseGscPendingState(raw, { userId: "u_a", now: NOW }), state);
  assert.equal(parseGscPendingState(raw, { userId: "u_b", now: NOW }), null, "another user");
  assert.equal(parseGscPendingState(raw, { userId: "u_a", now: state.expiresAt }), null, "expired");
  assert.equal(parseGscPendingState("{not json", { userId: "u_a", now: NOW }), null, "malformed");
  assert.equal(parseGscPendingState(JSON.stringify({ userId: "u_a" }), { userId: "u_a", now: NOW }), null, "no project");
  assert.equal(parseGscPendingState(null, { userId: "u_a", now: NOW }), null, "absent");
});

test("grant check requires the Search Console scope in the token", async () => {
  const withScope = async () =>
    jsonResponse({ scope: `openid email ${GSC_SCOPE}`, email: "dev@example.com" });
  assert.deepEqual(await verifyGoogleSearchGrant("tok", withScope as never), { email: "dev@example.com" });

  const withoutScope = async () => jsonResponse({ scope: "openid email profile", email: "dev@example.com" });
  assert.equal(await verifyGoogleSearchGrant("tok", withoutScope as never), null);

  const rejected = async () => jsonResponse({ error: "invalid_token" }, 400);
  assert.equal(await verifyGoogleSearchGrant("tok", rejected as never), null);
});

test("site list drops unverified entries and tolerates an empty account", async () => {
  const fake = async () =>
    jsonResponse({
      siteEntry: [
        { siteUrl: "https://example.com/", permissionLevel: "siteOwner" },
        { siteUrl: "sc-domain:other.dev", permissionLevel: "siteUnverifiedUser" },
        { siteUrl: "sc-domain:example.dev", permissionLevel: "siteOwner" },
        { siteUrl: "javascript:alert(1)", permissionLevel: "siteOwner" },
        { siteUrl: "https://blog.example.com/", permissionLevel: "siteFullUser" },
      ],
    });
  assert.deepEqual(await listVerifiedSites("tok", fake as never), [
    "https://example.com/",
    "sc-domain:example.dev",
    "https://blog.example.com/",
  ]);
  const empty = async () => jsonResponse({});
  assert.deepEqual(await listVerifiedSites("tok", empty as never), []);
});

test("Search Analytics returns query-level aggregated rank metrics", async () => {
  let requestBody: Record<string, unknown> = {};
  const fake = async (_url: string | URL, init?: RequestInit) => {
    requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return jsonResponse({ rows: [{ keys: ["pricing plans"], clicks: 4, impressions: 12, ctr: 1 / 3, position: 2.5 }] });
  };
  const report = await querySearchAnalytics("tok", "https://example.com/", {
    startDate: "2026-01-01",
    endDate: "2026-01-28",
  }, fake as never);
  assert.deepEqual(requestBody.dimensions, ["query"]);
  assert.equal(report.rows[0].query, "pricing plans");
  assert.equal(report.rows[0].position, 2.5);
  assert.equal(report.truncated, false);
});

test("refresh exchanges the stored token using the configured Google client", async () => {
  const saved = { id: process.env.GOOGLE_CLIENT_ID, secret: process.env.GOOGLE_CLIENT_SECRET };
  try {
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    await assert.rejects(refreshGoogleAccessToken("rt", (async () => jsonResponse({})) as never));

    process.env.GOOGLE_CLIENT_ID = "client-id";
    process.env.GOOGLE_CLIENT_SECRET = "client-secret";
    let sentBody = "";
    const fake = async (_url: string | URL, init?: RequestInit) => {
      sentBody = String(init?.body);
      return jsonResponse({ access_token: "at_1" });
    };
    assert.equal(await refreshGoogleAccessToken("rt_1", fake as never), "at_1");
    assert.match(sentBody, /grant_type=refresh_token/);
    assert.match(sentBody, /refresh_token=rt_1/);
    assert.match(sentBody, /client_secret=client-secret/);
  } finally {
    if (saved.id === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = saved.id;
    if (saved.secret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
    else process.env.GOOGLE_CLIENT_SECRET = saved.secret;
  }
});

test("link stores only the sealed refresh token and refuses without write access", async () => {
  const client = await setup("link");
  const grantedFetch = async () => jsonResponse({ scope: GSC_SCOPE, email: "dev@example.com" });
  const encrypt = async (plain: string) => `sealed(${plain})`;

  const denied = await completeSearchConsoleLink({
    client,
    projectId: "prj_link",
    userId: "u_link",
    canWrite: false,
    providerToken: "at",
    providerRefreshToken: "rt_secret",
    encrypt,
    fetchImpl: grantedFetch as never,
  });
  assert.deepEqual(denied, { ok: false, reason: "forbidden" });
  assert.equal(await loadSearchConsoleConnection(client, "prj_link"), null);

  const missing = await completeSearchConsoleLink({
    client,
    projectId: "prj_link",
    userId: "u_link",
    canWrite: true,
    providerToken: "at",
    providerRefreshToken: null,
    encrypt,
    fetchImpl: grantedFetch as never,
  });
  assert.deepEqual(missing, { ok: false, reason: "missing_scope" });

  const linked = await completeSearchConsoleLink({
    client,
    projectId: "prj_link",
    userId: "u_link",
    canWrite: true,
    providerToken: "at",
    providerRefreshToken: "rt_secret",
    encrypt,
    fetchImpl: grantedFetch as never,
  });
  assert.deepEqual(linked, { ok: true, googleEmail: "dev@example.com" });

  const stored = await loadSearchConsoleRefreshToken(client, "prj_link");
  assert.equal(stored, "sealed(rt_secret)");
  const conn = await loadSearchConsoleConnection(client, "prj_link");
  assert.equal(conn?.googleEmail, "dev@example.com");
  assert.equal(conn?.siteUrl, null, "no property chosen yet");
  assert.equal(JSON.stringify(conn).includes("rt_secret"), false);
});

test("reconnect clears the chosen site; select and delete work per project", async () => {
  const client = await setup("site");
  await saveSearchConsoleConnection(client, {
    projectId: "prj_site",
    userId: "u_site",
    googleEmail: "a@example.com",
    refreshTokenEnc: "sealed_1",
    scopes: "webmasters.readonly",
  });
  assert.equal(await selectSearchConsoleSite(client, "prj_site", "https://example.com/"), true);
  assert.equal((await loadSearchConsoleConnection(client, "prj_site"))?.siteUrl, "https://example.com/");

  await saveSearchConsoleConnection(client, {
    projectId: "prj_site",
    userId: "u_site",
    googleEmail: "b@example.com",
    refreshTokenEnc: "sealed_2",
    scopes: "webmasters.readonly",
  });
  const reconnected = await loadSearchConsoleConnection(client, "prj_site");
  assert.equal(reconnected?.siteUrl, null);
  assert.equal(reconnected?.googleEmail, "b@example.com");
  assert.equal(await loadSearchConsoleRefreshToken(client, "prj_site"), "sealed_2");

  await deleteSearchConsoleConnection(client, "prj_site");
  assert.equal(await loadSearchConsoleConnection(client, "prj_site"), null);
  assert.equal(await selectSearchConsoleSite(client, "prj_site", "https://example.com/"), false);
});
