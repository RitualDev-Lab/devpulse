/**
 * Stripe event replay. Pulls past events from GET /v1/events. Each event has the same `evt_` id
 * and shape as a live webhook delivery, so replayed events dedupe against webhook-delivered ones.
 * Pure: no database import.
 */

/** Payment-relevant types the ledger classifies. Stripe retains events for about 30 days. */
export const STRIPE_REPLAY_EVENT_TYPES = [
  "invoice.paid",
  "invoice.payment_failed",
  "charge.refunded",
  "charge.dispute.created",
  "customer.subscription.deleted",
] as const;

export const STRIPE_REPLAY_MAX_DAYS = 30;

export class StripeReplayError extends Error {
  constructor(readonly status: number) {
    super(`Stripe events request failed with status ${status}`);
    this.name = "StripeReplayError";
  }
}

export interface StripeReplayFetchResult {
  events: Record<string, unknown>[];
  /** True when more pages existed beyond maxPages. */
  truncated: boolean;
}

export async function fetchStripeReplayEvents(params: {
  apiKey: string;
  sinceUnix: number;
  maxPages?: number;
  fetchImpl?: typeof fetch;
}): Promise<StripeReplayFetchResult> {
  const fetchImpl = params.fetchImpl ?? fetch;
  const maxPages = params.maxPages ?? 20;
  const allowed = new Set<string>(STRIPE_REPLAY_EVENT_TYPES);
  const events: Record<string, unknown>[] = [];
  let startingAfter: string | null = null;

  for (let page = 1; ; page++) {
    const url = new URL("https://api.stripe.com/v1/events");
    url.searchParams.set("limit", "100");
    url.searchParams.set("created[gte]", String(Math.floor(params.sinceUnix)));
    for (const type of STRIPE_REPLAY_EVENT_TYPES) url.searchParams.append("types[]", type);
    if (startingAfter) url.searchParams.set("starting_after", startingAfter);

    const res = await fetchImpl(url, {
      headers: { Authorization: `Bearer ${params.apiKey}` },
      cache: "no-store",
    });
    if (!res.ok) throw new StripeReplayError(res.status);

    const body = (await res.json()) as { data?: unknown; has_more?: unknown };
    const data = Array.isArray(body.data) ? (body.data as Record<string, unknown>[]) : [];
    for (const event of data) {
      if (typeof event?.id === "string" && allowed.has(String(event.type))) events.push(event);
    }

    if (body.has_more !== true || data.length === 0) return { events, truncated: false };
    if (page >= maxPages) return { events, truncated: true };
    startingAfter = String(data[data.length - 1].id);
  }
}
