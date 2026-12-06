import test from "node:test";
import assert from "node:assert/strict";

import {
  classifyPaymentEventKind,
  normalizePaymentWebhookPayload,
} from "../src/lib/integrations/payment-webhooks";
import { computeSubscriptionMetrics, type LedgerRow } from "../src/lib/revenue/subscription-metrics";

const NOW = Date.parse("2026-03-31T12:00:00.000Z");
const daysAgo = (n: number) => new Date(NOW - n * 86_400_000).toISOString();

function row(partial: Partial<LedgerRow> & { createdAt: string }): LedgerRow {
  return {
    eventKind: null,
    subscriptionId: null,
    amountCents: 0,
    currency: "USD",
    itemKey: "pro",
    ...partial,
  };
}

test("classifier maps provider event types to normalized kinds", () => {
  const base = { isRecurring: false, hasSubscription: false, amountCents: 1000 };
  assert.equal(classifyPaymentEventKind({ ...base, eventType: "charge.dispute.created", status: "succeeded" }), "chargeback");
  assert.equal(classifyPaymentEventKind({ ...base, eventType: "charge.refunded", status: "refunded" }), "refund");
  assert.equal(classifyPaymentEventKind({ ...base, eventType: "invoice.payment_failed", status: "failed" }), "payment_failed");
  assert.equal(classifyPaymentEventKind({ ...base, eventType: "customer.subscription.deleted", status: "succeeded" }), "subscription_canceled");
  assert.equal(classifyPaymentEventKind({ ...base, eventType: "subscription.created", status: "pending" }), "subscription_started");
  assert.equal(classifyPaymentEventKind({ ...base, eventType: "subscription.created", status: "pending", amountCents: 0 }), "subscription_started");
  assert.equal(classifyPaymentEventKind({ ...base, eventType: "invoice.paid", status: "succeeded", hasSubscription: true }), "subscription_payment");
  assert.equal(classifyPaymentEventKind({ ...base, eventType: "payment.succeeded", status: "succeeded" }), "one_time_payment");
  assert.equal(classifyPaymentEventKind({ ...base, eventType: "invoice.paid", status: "succeeded", amountCents: 0, isRecurring: true }), "other");
});

test("normalizer extracts subscription id and kind from a Stripe-style invoice", () => {
  const event = normalizePaymentWebhookPayload("stripe", {
    id: "evt_1",
    type: "invoice.paid",
    created: 1_774_958_400,
    data: {
      object: {
        id: "in_1",
        subscription: "sub_123",
        amount_paid: 2900,
        currency: "usd",
        customer_email: "a@example.com",
      },
    },
  });
  assert.equal(event.subscriptionId, "sub_123");
  assert.equal(event.eventKind, "subscription_payment");
  assert.equal(event.amountCents, 2900);
  assert.equal(event.currency, "USD");
});

test("MRR and active counts use the latest payment per subscription, within its billing period", () => {
  const metrics = computeSubscriptionMetrics(
    [
      row({ eventKind: "subscription_payment", subscriptionId: "s1", amountCents: 1000, createdAt: daysAgo(40) }),
      row({ eventKind: "subscription_payment", subscriptionId: "s1", amountCents: 1200, createdAt: daysAgo(10) }),
      row({ eventKind: "subscription_payment", subscriptionId: "s2", amountCents: 500, createdAt: daysAgo(60) }), // lapsed
      row({ eventKind: "subscription_payment", subscriptionId: "s3", amountCents: 12000, itemKey: "sub_year", createdAt: daysAgo(5) }),
    ],
    { now: NOW }
  );
  assert.equal(metrics.length, 1);
  const usd = metrics[0];
  assert.equal(usd.activeSubscriptions, 2);
  assert.equal(usd.mrrMinor, 1200 + 1000);
  assert.equal(usd.arpuMinor, 1100);
});

test("churn counts explicit cancellations in the window and resubscription removes them", () => {
  const metrics = computeSubscriptionMetrics(
    [
      row({ eventKind: "subscription_payment", subscriptionId: "a", amountCents: 1000, createdAt: daysAgo(3) }),
      row({ eventKind: "subscription_payment", subscriptionId: "b", amountCents: 1000, createdAt: daysAgo(3) }),
      row({ eventKind: "subscription_payment", subscriptionId: "c", amountCents: 1000, createdAt: daysAgo(3) }),
      row({ eventKind: "subscription_canceled", subscriptionId: "c", amountCents: 0, createdAt: daysAgo(2) }),
      row({ eventKind: "subscription_canceled", subscriptionId: "d", amountCents: 0, createdAt: daysAgo(1) }),
      row({ eventKind: "subscription_payment", subscriptionId: "d", amountCents: 1000, createdAt: daysAgo(0.5) }),
    ],
    { now: NOW }
  );
  const usd = metrics[0];
  assert.equal(usd.churnedSubscriptions, 1);
  assert.equal(usd.activeSubscriptions, 3);
  assert.equal(usd.churnRatePercent, 25);
});

test("LTV is null without churn and finite with churn", () => {
  const noChurn = computeSubscriptionMetrics(
    [row({ eventKind: "subscription_payment", subscriptionId: "a", amountCents: 1000, createdAt: daysAgo(1) })],
    { now: NOW }
  )[0];
  assert.equal(noChurn.ltvMinor, null);
  assert.equal(noChurn.churnRatePercent, 0);

  const withChurn = computeSubscriptionMetrics(
    [
      row({ eventKind: "subscription_payment", subscriptionId: "a", amountCents: 1000, createdAt: daysAgo(1) }),
      row({ eventKind: "subscription_payment", subscriptionId: "b", amountCents: 1000, createdAt: daysAgo(1) }),
      row({ eventKind: "subscription_canceled", subscriptionId: "b", createdAt: daysAgo(1) }),
    ],
    { now: NOW }
  )[0];
  // 1 churned of 2 (1 active + 1 churned) = 50% per 30-day window; ARPU 1000 / 0.5 = 2000
  assert.equal(withChurn.churnRatePercent, 50);
  assert.equal(withChurn.ltvMinor, 2000);
});

test("refunds, chargebacks, and failed payments are windowed and netted per currency", () => {
  const metrics = computeSubscriptionMetrics(
    [
      row({ eventKind: "one_time_payment", amountCents: 5000, createdAt: daysAgo(2) }),
      row({ eventKind: "subscription_payment", subscriptionId: "a", amountCents: 1000, createdAt: daysAgo(2) }),
      row({ eventKind: "refund", amountCents: 1000, createdAt: daysAgo(1) }),
      row({ eventKind: "chargeback", amountCents: 500, createdAt: daysAgo(1) }),
      row({ eventKind: "payment_failed", subscriptionId: "a", amountCents: 1000, createdAt: daysAgo(1) }),
      row({ eventKind: "one_time_payment", amountCents: 9000, currency: "EUR", createdAt: daysAgo(2) }),
      row({ eventKind: "refund", amountCents: 9000, createdAt: daysAgo(90) }), // outside window
    ],
    { now: NOW, windowDays: 30 }
  );
  const usd = metrics.find((m) => m.currency === "USD")!;
  const eur = metrics.find((m) => m.currency === "EUR")!;
  assert.equal(usd.grossMinor, 6000);
  assert.equal(usd.refundsMinor, 1000);
  assert.equal(usd.chargebacksMinor, 500);
  assert.equal(usd.netRevenueMinor, 4500);
  assert.equal(usd.failedPaymentCount, 1);
  assert.equal(eur.grossMinor, 9000);
  assert.equal(eur.refundsMinor, 0);
});

test("rows without an event kind (pre-Phase 4) are ignored", () => {
  const metrics = computeSubscriptionMetrics(
    [row({ eventKind: null, amountCents: 99999, createdAt: daysAgo(1) })],
    { now: NOW }
  );
  assert.deepEqual(metrics, []);
});

test("SQLite CURRENT_TIMESTAMP strings are read as UTC", () => {
  const sqliteStamp = new Date(NOW - 86_400_000).toISOString().slice(0, 19).replace("T", " ");
  const metrics = computeSubscriptionMetrics(
    [row({ eventKind: "one_time_payment", amountCents: 700, createdAt: sqliteStamp })],
    { now: NOW }
  );
  assert.equal(metrics[0].grossMinor, 700);
});

test("money at risk counts subscriptions in dunning at their failed amount, not paid-up ones", () => {
  const metrics = computeSubscriptionMetrics(
    [
      // "a" paid, then failed inside the grace period: in dunning
      row({ eventKind: "subscription_payment", subscriptionId: "a", amountCents: 1000, createdAt: daysAgo(10) }),
      row({ eventKind: "payment_failed", subscriptionId: "a", amountCents: 1200, createdAt: daysAgo(2) }),
      // "b" failed, then recovered: not in dunning
      row({ eventKind: "subscription_payment", subscriptionId: "b", amountCents: 1000, createdAt: daysAgo(10) }),
      row({ eventKind: "payment_failed", subscriptionId: "b", amountCents: 1000, createdAt: daysAgo(5) }),
      row({ eventKind: "subscription_payment", subscriptionId: "b", amountCents: 1000, createdAt: daysAgo(1) }),
      // "c" failed then canceled: churn, not dunning
      row({ eventKind: "payment_failed", subscriptionId: "c", amountCents: 1000, createdAt: daysAgo(3) }),
      row({ eventKind: "subscription_canceled", subscriptionId: "c", createdAt: daysAgo(1) }),
      // "d" failed long ago and never recovered: past grace, not counted
      row({ eventKind: "payment_failed", subscriptionId: "d", amountCents: 1000, createdAt: daysAgo(60) }),
      // yearly "e" failed: monthly equivalent of 12000 is 1000
      row({ eventKind: "payment_failed", subscriptionId: "e", amountCents: 12000, itemKey: "sub_year", createdAt: daysAgo(2) }),
      row({ eventKind: "chargeback", amountCents: 500, createdAt: daysAgo(1) }),
    ],
    { now: NOW }
  );
  const usd = metrics[0];
  assert.equal(usd.dunningSubscriptions, 2);
  assert.equal(usd.dunningMrrMinor, 1200 + 1000);
  assert.equal(usd.moneyAtRiskMinor, 2200 + 500);
});
