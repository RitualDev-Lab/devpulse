import test from "node:test";
import assert from "node:assert/strict";
import { createClient, type Client } from "@libsql/client";

import { initDb } from "../src/db/setup";
import { ensurePhase4Schema } from "../src/db/ensure-phase4-schema";
import { buildCrashUserHash } from "../src/lib/flags/user-hash";
import { buildAcquisitionUserHash } from "../src/lib/revenue/attribution";
import { backfillPaymentHashes } from "../src/lib/revenue/payment-hash-backfill";

const SECRET = "test-analytics-secret";

function invoiceEvent(id: string, ref: string | null) {
  const metadata = ref ? { devpulse_user_ref: ref } : {};
  return {
    id,
    object: "event",
    type: "invoice.paid",
    created: 1767225600,
    data: {
      object: {
        id: `in_${id}`,
        object: "invoice",
        amount_paid: 1900,
        currency: "usd",
        status: "paid",
        subscription: "sub_1",
        subscription_details: { metadata },
      },
    },
  };
}

function stripeMock(events: Record<string, unknown>) {
  const calls: string[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    const auth = String((init?.headers as Record<string, string>).Authorization);
    if (auth === "Bearer sk_bad") return new Response("{}", { status: 401 });
    const id = decodeURIComponent(url.slice(url.lastIndexOf("/") + 1));
    const body = events[id];
    if (!body) return new Response("{}", { status: 404 });
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

async function seed(client: Client) {
  await initDb(client as never);
  await ensurePhase4Schema(client as never);
  await client.execute(`INSERT INTO users (id, github_username) VALUES ('u_bf', 'bf')`);
  const projects: [string, string | null][] = [
    ["prj_a", "sk_test_a"],
    ["prj_b", "sk_bad"],
    ["prj_c", null],
  ];
  for (const [id, key] of projects) {
    await client.execute({
      sql: `INSERT INTO projects (id, user_id, name, slug, telemetry_api_key, stripe_api_key) VALUES (?, 'u_bf', ?, ?, ?, ?)`,
      args: [id, id, id, `key_${id}`, key],
    });
  }
  const rows: [string, string, string, string, string | null, string | null][] = [
    // id, project, external id, provider, customer hash, app hash — NULL means unset
    ["be_1", "prj_a", "stripe:evt_1", "stripe", null, null],
    ["be_2", "prj_a", "stripe:evt_2", "stripe", null, null],
    ["be_3", "prj_a", "stripe:evt_3", "stripe", null, null],
    ["be_4", "prj_a", "stripe:evt_4", "stripe", "existing_customer", null],
    ["be_5", "prj_a", "dodo:pay_5", "dodo", null, null],
    ["be_6", "prj_b", "stripe:evt_6", "stripe", null, null],
    ["be_7", "prj_c", "stripe:evt_7", "stripe", null, null],
    ["be_8", "prj_a", "stripe:evt_8", "stripe", "done_c", "done_a"],
  ];
  for (const [id, project, external, provider, customer, app] of rows) {
    await client.execute({
      sql: `INSERT INTO billing_events (id, user_id, project_id, provider, external_event_id, event_type, payment_id,
              amount_cents, currency, status, event_kind, customer_user_hash, app_user_hash)
            VALUES (?, 'u_bf', ?, ?, ?, 'invoice.paid', ?, 1900, 'USD', 'paid', 'payment', ?, ?)`,
      args: [id, project, provider, external, external, customer, app],
    });
  }
}

const EVENTS = {
  evt_1: invoiceEvent("evt_1", "user_1"),
  evt_3: invoiceEvent("evt_3", null),
  evt_4: invoiceEvent("evt_4", "user_1"),
  evt_6: invoiceEvent("evt_6", "user_6"),
  evt_7: invoiceEvent("evt_7", "user_7"),
  evt_8: invoiceEvent("evt_8", "user_8"),
};

async function hashesOf(client: Client, id: string) {
  const rs = await client.execute({
    sql: "SELECT customer_user_hash, app_user_hash FROM billing_events WHERE id = ?",
    args: [id],
  });
  return {
    customer: rs.rows[0].customer_user_hash as string | null,
    app: rs.rows[0].app_user_hash as string | null,
  };
}

test("dry-run reports what would change and writes nothing", async () => {
  const client = createClient({ url: ":memory:" });
  await seed(client);
  const { fetchImpl, calls } = stripeMock(EVENTS);

  const report = await backfillPaymentHashes({
    client,
    secret: SECRET,
    decryptKey: async (stored) => stored,
    fetchImpl,
  });

  assert.equal(report.mode, "dry-run");
  assert.equal(report.candidates, 6);
  assert.equal(report.withCustomerRef, 2);
  assert.equal(report.wouldUpdate, 2);
  assert.equal(report.updated, 0);
  assert.equal(report.noCustomerRef, 1);
  assert.equal(report.expired, 1);
  assert.equal(report.skippedNoKey, 1);
  assert.deepEqual(report.rejectedProjects, ["prj_b"]);
  assert.equal(report.skippedRejectedKey, 1);
  assert.equal(report.failed, 0);
  assert.equal(calls.some((url) => url.includes("pay_5")), false, "non-Stripe rows are never fetched");
  assert.deepEqual(await hashesOf(client, "be_1"), { customer: null, app: null });
});

test("apply fills NULL hash columns with the live HMACs and never overwrites", async () => {
  const client = createClient({ url: ":memory:" });
  await seed(client);
  const { fetchImpl } = stripeMock(EVENTS);
  const decryptKey = async (stored: string | null) => stored;

  const applied = await backfillPaymentHashes({ client, secret: SECRET, apply: true, decryptKey, fetchImpl });
  assert.equal(applied.mode, "apply");
  assert.equal(applied.updated, 2);
  assert.equal(applied.wouldUpdate, 0);

  const expectedCustomer = await buildAcquisitionUserHash({ secret: SECRET, projectId: "prj_a", userRef: "user_1" });
  const expectedApp = await buildCrashUserHash({ secret: SECRET, projectId: "prj_a", userId: "user_1" });
  assert.deepEqual(await hashesOf(client, "be_1"), { customer: expectedCustomer, app: expectedApp });
  // Partially linked row: app hash filled, existing customer hash kept.
  assert.deepEqual(await hashesOf(client, "be_4"), { customer: "existing_customer", app: expectedApp });
  // Fully linked row was never a candidate and is untouched.
  assert.deepEqual(await hashesOf(client, "be_8"), { customer: "done_c", app: "done_a" });

  const rerun = await backfillPaymentHashes({ client, secret: SECRET, apply: true, decryptKey, fetchImpl });
  assert.equal(rerun.updated, 0, "a second apply changes nothing");
  assert.equal(rerun.candidates, 4, "only rows with no event ref or no event stay candidates");
});

test("project filter limits the scan and missing secret fails closed", async () => {
  const client = createClient({ url: ":memory:" });
  await seed(client);
  const { fetchImpl, calls } = stripeMock(EVENTS);

  const scoped = await backfillPaymentHashes({
    client,
    secret: SECRET,
    projectId: "prj_a",
    decryptKey: async (stored) => stored,
    fetchImpl,
  });
  assert.equal(scoped.candidates, 4);
  assert.equal(calls.every((url) => !url.includes("evt_6") && !url.includes("evt_7")), true);

  await assert.rejects(
    backfillPaymentHashes({ client, secret: "", decryptKey: async (s) => s, fetchImpl }),
    /ANALYTICS_HASH_SECRET is required/
  );
});

test("refuses to run when the Phase 4 hash columns are missing", async () => {
  const client = createClient({ url: ":memory:" });
  await initDb(client as never);
  await client.execute(`DROP TABLE billing_events`);
  await client.execute(`CREATE TABLE billing_events (id TEXT PRIMARY KEY, project_id TEXT, external_event_id TEXT)`);
  await assert.rejects(
    backfillPaymentHashes({
      client,
      secret: SECRET,
      decryptKey: async (s) => s,
      fetchImpl: stripeMock({}).fetchImpl,
    }),
    /Apply the Phase 4 DDL first/
  );
});
