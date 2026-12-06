import type { db as appDb } from "@/db";
import { billingEvents } from "@/db/schema";
import type { NormalizedPaymentWebhookEvent } from "@/lib/integrations/payment-webhooks";
import { buildAcquisitionUserHash } from "@/lib/revenue/attribution";

export type PaymentLedgerDb = typeof appDb;

export type PaymentLedgerResult = "inserted" | "duplicate";

/**
 * Appends one normalized provider event to the billing ledger. The unique external_event_id
 * makes this idempotent: the same event from webhook, retry, or replay returns "duplicate".
 * Requires the Phase 4 schema (ensurePhase4Schema) to have run.
 */
export async function recordPaymentEvent(
  db: PaymentLedgerDb,
  input: {
    userId: string;
    projectId: string;
    event: NormalizedPaymentWebhookEvent;
  }
): Promise<PaymentLedgerResult> {
  const { event } = input;
  const customerUserHash = await buildAcquisitionUserHash({
    // Without ANALYTICS_HASH_SECRET the payment is recorded but cannot link to an acquisition.
    secret: process.env.ANALYTICS_HASH_SECRET || "",
    projectId: input.projectId,
    userRef: event.customerRef,
  });
  const inserted = await db
    .insert(billingEvents)
    .values({
      id: `be_${crypto.randomUUID().replace(/-/g, "").slice(0, 18)}`,
      userId: input.userId,
      projectId: input.projectId,
      provider: event.provider,
      externalEventId: event.externalEventId,
      eventType: event.eventType,
      paymentId: event.externalEventId,
      subscriptionId: event.subscriptionId,
      eventKind: event.eventKind,
      customerUserHash,
      itemKey: event.isRecurring ? `sub_${event.interval}` : "one_time",
      amountCents: event.amountCents,
      currency: event.currency,
      status: event.status,
      invoiceUrl: event.invoiceUrl || null,
      rawPayloadJson: JSON.stringify({
        customer: event.customer,
        interval: event.interval,
        isRecurring: event.isRecurring,
      }),
      createdAt: event.createdAt,
    })
    .onConflictDoNothing()
    .returning({ id: billingEvents.id });
  return inserted.length > 0 ? "inserted" : "duplicate";
}
