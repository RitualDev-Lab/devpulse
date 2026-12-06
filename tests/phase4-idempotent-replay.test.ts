import test from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { eq } from "drizzle-orm";

import * as schema from "../src/db/schema";
import { initDb } from "../src/db/setup";
import { ensurePhase4Schema } from "../src/db/ensure-phase4-schema";
import {
  normalizePaymentWebhookPayload,
  resolvePaymentEventId,
} from "../src/lib/integrations/payment-webhooks";
import {
  fetchStripeReplayEvents,
  StripeReplayError,
} from "../src/lib/integrations/stripe-replay";
import { recordPaymentEvent } from "../src/lib/revenue/payment-ledger";

const stripeInvoice = {
  id: "evt_1ReplayA",
  type: "invoice.paid",
  created: 1_767_225_600,
  data: {
    object: {
      id: "in_shared_1",
      subscription: "sub_1",
      amount_paid: 4900,
      currency: "usd",
      customer_email: "buyer@example.com",
      lines: { data: [{ id: "il_shared" }] },
    },
  },
};

test("same Stripe event yields the same idempotency key on webhook and replay", () => {
  const live = normalizePaymentWebhookPayload("stripe", JSON.parse(JSON.stringify(stripeInvoice)));
  const replayed = normalizePaymentWebhookPayload("stripe", JSON.parse(JSON.stringify(stripeInvoice)));
  assert.equal(live.externalEventId, "stripe:evt_1ReplayA");
  assert.equal(replayed.externalEventId, live.externalEventId);
});

test("nested object ids never become the key, so distinct events do not collide", () => {
  const a = resolvePaymentEventId("stripe", { id: "evt_a", data: { object: { id: "in_shared" } } });
  const b = resolvePaymentEventId("stripe", { id: "evt_b", data: { object: { id: "in_shared" } } });
  assert.equal(a, "evt_a");
  assert.equal(b, "evt_b");
});

test("events without a native id dedupe by webhook id, then by raw body, never randomly", () => {
  const body = { type: "payment.succeeded", data: { amount: 100 } };
  const viaHeader1 = resolvePaymentEventId("dodo", body, { webhookId: "msg_42" });
  const viaHeader2 = resolvePaymentEventId("dodo", body, { webhookId: "msg_42" });
  assert.equal(viaHeader1, "wh:msg_42");
  assert.equal(viaHeader2, viaHeader1);

  const raw = JSON.stringify(body);
  const byBody1 = resolvePaymentEventId("dodo", body, { rawBody: raw });
  const byBody2 = resolvePaymentEventId("dodo", body, { rawBody: raw });
  assert.match(byBody1, /^sha256:[0-9a-f]{64}$/);
  assert.equal(byBody2, byBody1);
});

test("Lemon Squeezy key ignores the shared webhook id and changes with updated_at", () => {
  const base = {
    meta: { event_name: "subscription_updated", webhook_id: "wh_shared" },
    data: { type: "subscriptions", id: "77", attributes: { updated_at: "2026-01-01T00:00:00Z" } },
  };
  const first = resolvePaymentEventId("lemonsqueezy", base);
  const retry = resolvePaymentEventId("lemonsqueezy", JSON.parse(JSON.stringify(base)));
  const later = resolvePaymentEventId("lemonsqueezy", {
    ...base,
    data: { ...base.data, attributes: { updated_at: "2026-02-01T00:00:00Z" } },
  });
  assert.equal(retry, first);
  assert.notEqual(later, first);
  assert.ok(!first.includes("wh_shared"));
});

async function setupLedger() {
  const client = createClient({ url: ":memory:" });
  await initDb(client as never);
  await ensurePhase4Schema(client as never);
  await client.execute(`INSERT INTO users (id, github_username) VALUES ('u_rp', 'replay')`);
  await client.execute(
    `INSERT INTO projects (id, user_id, name, slug, telemetry_api_key) VALUES ('prj_rp', 'u_rp', 'RP', 'rp', 'key_rp')`
  );
  const db = drizzle(client, { schema }) as unknown as Parameters<typeof recordPaymentEvent>[0];
  return { client, db };
}

test("recording the same event twice stores one ledger row", async () => {
  const { client, db } = await setupLedger();
  const event = normalizePaymentWebhookPayload("stripe", JSON.parse(JSON.stringify(stripeInvoice)));
  const first = await recordPaymentEvent(db, { userId: "u_rp", projectId: "prj_rp", event });
  // Replay re-normalizes the same event; the key matches, so the insert is a no-op.
  const replayEvent = normalizePaymentWebhookPayload("stripe", JSON.parse(JSON.stringify(stripeInvoice)));
  const second = await recordPaymentEvent(db, { userId: "u_rp", projectId: "prj_rp", event: replayEvent });
  assert.equal(first, "inserted");
  assert.equal(second, "duplicate");
  const rows = await db
    .select()
    .from(schema.billingEvents)
    .where(eq(schema.billingEvents.projectId, "prj_rp"));
  assert.equal(rows.length, 1);
  client.close();
});

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

test("Stripe replay follows pagination and keeps only payment-relevant types", async () => {
  const calls: string[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    calls.push(url.searchParams.get("starting_after") ?? "first");
    assert.equal(url.searchParams.get("created[gte]"), "1000");
    assert.deepEqual(url.searchParams.getAll("types[]").includes("invoice.paid"), true);
    if (!url.searchParams.get("starting_after")) {
      return jsonResponse(200, {
        has_more: true,
        data: [{ id: "evt_p1", type: "invoice.paid" }, { id: "evt_x", type: "customer.created" }],
      });
    }
    return jsonResponse(200, { has_more: false, data: [{ id: "evt_p2", type: "charge.refunded" }] });
  }) as typeof fetch;

  const result = await fetchStripeReplayEvents({ apiKey: "sk_test_x", sinceUnix: 1000, fetchImpl });
  // Cursor is the last raw id on the page (evt_x, filtered out of results), as Stripe requires.
  assert.deepEqual(calls, ["first", "evt_x"]);
  assert.deepEqual(result.events.map((e) => e.id), ["evt_p1", "evt_p2"]);
  assert.equal(result.truncated, false);
});

test("Stripe replay reports truncation at the page cap", async () => {
  const fetchImpl = (async () =>
    jsonResponse(200, { has_more: true, data: [{ id: "evt_loop", type: "invoice.paid" }] })) as typeof fetch;
  const result = await fetchStripeReplayEvents({ apiKey: "sk", sinceUnix: 0, maxPages: 2, fetchImpl });
  assert.equal(result.truncated, true);
  assert.equal(result.events.length, 2);
});

test("Stripe replay surfaces rejected keys without leaking the response body", async () => {
  const fetchImpl = (async () => jsonResponse(401, { error: { message: "Invalid API Key sk_live_xxx" } })) as typeof fetch;
  await assert.rejects(
    () => fetchStripeReplayEvents({ apiKey: "sk_bad", sinceUnix: 0, fetchImpl }),
    (err: unknown) => err instanceof StripeReplayError && err.status === 401 && !String(err.message).includes("sk_live")
  );
});
