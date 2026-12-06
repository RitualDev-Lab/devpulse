import test from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";

import * as schema from "../src/db/schema";
import { initDb } from "../src/db/setup";
import { ensurePhase4Schema } from "../src/db/ensure-phase4-schema";
import { normalizePaymentWebhookPayload } from "../src/lib/integrations/payment-webhooks";
import { buildCrashUserHash } from "../src/lib/flags/user-hash";
import { recordPaymentEvent } from "../src/lib/revenue/payment-ledger";
import {
  buildAcquisitionUserHash,
  buildAttributionReport,
  type AcquisitionAttribution,
  loadAttributionReport,
  loadLandingRevenueReport,
  normalizeAttribution,
  recordAcquisition,
} from "../src/lib/revenue/attribution";

const SECRET = "test-secret-attribution";

test("normalizeAttribution lowercases, bounds, and keeps only the referrer host", () => {
  const attr = normalizeAttribution({
    source: "  Twitter\u0000 ",
    medium: "SOCIAL",
    campaign: "Launch-2026",
    referrer: "https://News.Example.com/path?token=secret",
    landing: "/pricing",
  });
  assert.deepEqual(attr, {
    source: "twitter",
    medium: "social",
    campaign: "launch-2026",
    referrer: "news.example.com",
    landingPath: "/pricing",
  });
});

test("normalizeAttribution returns nulls for untrusted or empty input", () => {
  assert.deepEqual(normalizeAttribution(null), {
    source: null,
    medium: null,
    campaign: null,
    referrer: null,
    landingPath: null,
  });
  assert.deepEqual(normalizeAttribution({ source: 42, medium: "   ", referrer: "", landing: "https://evil.example/" }), {
    source: null,
    medium: null,
    campaign: null,
    referrer: null,
    landingPath: null,
  });
  assert.equal(normalizeAttribution({ landing: "//evil.example/x" }).landingPath, null);
  assert.equal(normalizeAttribution({ landing: "/pricing?email=a@example.com" }).landingPath, null);
  assert.equal(normalizeAttribution({ landing: "/pricing#section" }).landingPath, null);
  assert.equal(normalizeAttribution({ landing: `/${"x".repeat(200)}` }).landingPath, null);
});

test("Phase 4 schema migration adds landing_path to an existing acquisition table", async () => {
  const client = createClient({ url: ":memory:" });
  try {
    await initDb(client as never);
    await client.execute(`CREATE TABLE user_acquisitions (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      user_hash TEXT NOT NULL,
      source TEXT,
      medium TEXT,
      campaign TEXT,
      referrer TEXT,
      created_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
      UNIQUE (project_id, user_hash)
    )`);
    await ensurePhase4Schema(client as never);
    const columns = await client.execute("PRAGMA table_info(user_acquisitions)");
    assert.ok(columns.rows.some((column) => column.name === "landing_path"));
  } finally {
    client.close();
  }
});

test("acquisition hash is project-scoped, deterministic, and fails closed without secret or ref", async () => {
  const a = await buildAcquisitionUserHash({ secret: SECRET, projectId: "prj_a", userRef: "u_1" });
  const again = await buildAcquisitionUserHash({ secret: SECRET, projectId: "prj_a", userRef: "u_1" });
  const otherProject = await buildAcquisitionUserHash({ secret: SECRET, projectId: "prj_b", userRef: "u_1" });
  assert.equal(a, again);
  assert.notEqual(a, otherProject);
  assert.match(a ?? "", /^[0-9a-f]{32}$/);
  assert.equal(await buildAcquisitionUserHash({ secret: "", projectId: "prj_a", userRef: "u_1" }), null);
  assert.equal(await buildAcquisitionUserHash({ secret: SECRET, projectId: "prj_a", userRef: "  " }), null);
});

test("acquisition hash does not collide with the crash user hash domain", async () => {
  const acquisition = await buildAcquisitionUserHash({ secret: SECRET, projectId: "prj_a", userRef: "u_1" });
  const crash = await buildCrashUserHash({ secret: SECRET, projectId: "prj_a", userId: "u_1" });
  assert.ok(acquisition);
  assert.ok(crash);
  assert.notEqual(acquisition, crash);
});

test("report keeps currencies separate and leaves conversion null without signups", () => {
  const rows = buildAttributionReport(
    [{ source: "hn", signups: 4 }],
    [
      { source: "hn", currency: "USD", revenueCents: 9900 },
      { source: "hn", currency: "EUR", revenueCents: 4500 },
      { source: "ghost", currency: "USD", revenueCents: 100 },
    ],
    [{ source: "hn", payingUsers: 2 }]
  );
  const hn = rows.find((r) => r.source === "hn");
  const ghost = rows.find((r) => r.source === "ghost");
  assert.equal(hn?.conversionRate, 0.5);
  assert.deepEqual(hn?.revenueByCurrency, { USD: 9900, EUR: 4500 });
  assert.equal(ghost?.signups, 0);
  assert.equal(ghost?.conversionRate, null);
});

test("Stripe normalizer reads devpulse_user_ref from subscription metadata", () => {
  const event = normalizePaymentWebhookPayload("stripe", {
    id: "evt_attr_1",
    type: "invoice.paid",
    created: 1_767_225_600,
    data: {
      object: {
        id: "in_attr_1",
        subscription: "sub_attr_1",
        amount_paid: 4900,
        currency: "usd",
        subscription_details: { metadata: { devpulse_user_ref: "  app_user_9 " } },
      },
    },
  });
  assert.equal(event.customerRef, "app_user_9");
  const none = normalizePaymentWebhookPayload("stripe", { id: "evt_attr_2", type: "invoice.paid", data: { object: { id: "in_2" } } });
  assert.equal(none.customerRef, null);
});

test("end to end: first touch joins signup to succeeded payments only", async () => {
  const previousSecret = process.env.ANALYTICS_HASH_SECRET;
  process.env.ANALYTICS_HASH_SECRET = SECRET;
  const client = createClient({ url: ":memory:" });
  try {
    await initDb(client as never);
    await ensurePhase4Schema(client as never);
    await client.execute(`INSERT INTO users (id, github_username) VALUES ('u_at', 'attr')`);
    await client.execute(
      `INSERT INTO projects (id, user_id, name, slug, telemetry_api_key) VALUES ('prj_at', 'u_at', 'AT', 'at', 'key_at')`
    );
    const db = drizzle(client, { schema }) as unknown as Parameters<typeof recordPaymentEvent>[0];

    const hash = await buildAcquisitionUserHash({ secret: SECRET, projectId: "prj_at", userRef: "app_user_1" });
    assert.ok(hash);
    const first = await recordAcquisition(client as never, {
      id: "ua_1",
      projectId: "prj_at",
      userHash: hash,
      attribution: { source: "hn", medium: null, campaign: null, referrer: null, landingPath: "/pricing" },
    });
    const second = await recordAcquisition(client as never, {
      id: "ua_2",
      projectId: "prj_at",
      userHash: hash,
      attribution: { source: "twitter", medium: null, campaign: null, referrer: null, landingPath: "/other" },
    });
    assert.equal(first, true);
    assert.equal(second, false, "first touch wins");

    const invoice = normalizePaymentWebhookPayload("stripe", {
      id: "evt_at_1",
      type: "invoice.paid",
      created: 1_767_225_600,
      data: {
        object: {
          id: "in_at_1",
          subscription: "sub_at_1",
          amount_paid: 4900,
          currency: "usd",
          subscription_details: { metadata: { devpulse_user_ref: "app_user_1" } },
        },
      },
    });
    assert.equal(await recordPaymentEvent(db, { userId: "u_at", projectId: "prj_at", event: invoice }), "inserted");

    const refund = normalizePaymentWebhookPayload("stripe", {
      id: "evt_at_2",
      type: "charge.refunded",
      created: 1_767_225_700,
      data: {
        object: {
          id: "ch_at_2",
          amount_refunded: 4900,
          currency: "usd",
          status: "succeeded",
          metadata: { devpulse_user_ref: "app_user_1" },
        },
      },
    });
    await recordPaymentEvent(db, { userId: "u_at", projectId: "prj_at", event: refund });

    const report = await loadAttributionReport(client as never, "prj_at", 3650, Date.parse("2026-02-01T00:00:00Z"));
    const hn = report.find((r) => r.source === "hn");
    assert.ok(hn);
    assert.equal(hn.signups, 1);
    assert.equal(hn.payingUsers, 1);
    assert.equal(hn.conversionRate, 1);
    assert.deepEqual(hn.revenueByCurrency, { USD: 4900 });
    assert.equal(report.find((r) => r.source === "twitter"), undefined);
    const landing = await loadLandingRevenueReport(client as never, "prj_at", 3650, Date.parse("2026-02-01T00:00:00Z"));
    assert.equal(landing.length, 1);
    assert.equal(landing[0].landingPath, "/pricing");
    assert.equal(landing[0].signups, 1);
    assert.equal(landing[0].payingUsers, 1);
    assert.deepEqual(landing[0].revenueByCurrency, { USD: 4900 });
  } finally {
    client.close();
    if (previousSecret === undefined) delete process.env.ANALYTICS_HASH_SECRET;
    else process.env.ANALYTICS_HASH_SECRET = previousSecret;
  }
});

test("report labels referrer-only visits by host and untagged visits as direct", async () => {
  const client = createClient({ url: ":memory:" });
  try {
    await initDb(client as never);
    await ensurePhase4Schema(client as never);
    await client.execute(`INSERT INTO users (id, github_username) VALUES ('u_lbl', 'lbl')`);
    await client.execute(
      `INSERT INTO projects (id, user_id, name, slug, telemetry_api_key) VALUES ('prj_lbl', 'u_lbl', 'LBL', 'lbl', 'key_lbl')`
    );
    const rows: Array<[string, AcquisitionAttribution]> = [
      ["h_utm", { source: "hn", medium: null, campaign: null, referrer: "news.ycombinator.com", landingPath: null }],
      ["h_ref", { source: null, medium: null, campaign: null, referrer: "www.google.com", landingPath: null }],
      ["h_none", { source: null, medium: null, campaign: null, referrer: null, landingPath: null }],
    ];
    for (const [hash, attribution] of rows) {
      await recordAcquisition(client as never, { id: `ua_${hash}`, projectId: "prj_lbl", userHash: hash, attribution });
    }
    const report = await loadAttributionReport(client as never, "prj_lbl", 30);
    assert.deepEqual(report.map((r) => r.source).sort(), ["direct", "hn", "www.google.com"]);
    assert.equal(report.find((r) => r.source === "www.google.com")?.signups, 1);
  } finally {
    client.close();
  }
});
