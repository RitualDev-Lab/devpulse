import { createHash } from "node:crypto";

export type SupportedPaymentWebhookProvider =
  | "stripe"
  | "dodo"
  | "paddle"
  | "lemonsqueezy"
  | "polar"
  | "gumroad"
  | "razorpay";

export type PaymentEventKind =
  | "subscription_started"
  | "subscription_payment"
  | "subscription_canceled"
  | "one_time_payment"
  | "refund"
  | "chargeback"
  | "payment_failed"
  | "other";

export interface NormalizedPaymentWebhookEvent {
  externalEventId: string;
  eventType: string;
  provider: SupportedPaymentWebhookProvider;
  amountCents: number;
  currency: string;
  status: "succeeded" | "refunded" | "failed" | "pending";
  customer: string;
  isRecurring: boolean;
  interval: "month" | "year" | "one_time";
  createdAt: string;
  invoiceUrl?: string | null;
  subscriptionId: string | null;
  eventKind: PaymentEventKind;
  /** Raw app user reference from `devpulse_user_ref` metadata (Stripe). Hashed before storage. */
  customerRef: string | null;
}

function asMetadataRef(metadata: unknown): string | null {
  if (typeof metadata !== "object" || metadata === null) return null;
  const raw = (metadata as Record<string, unknown>).devpulse_user_ref;
  return typeof raw === "string" && raw.trim() ? raw.trim().slice(0, 200) : null;
}

function asProviderId(value: unknown): string | null {
  const raw = typeof value === "object" && value !== null ? (value as { id?: unknown }).id : value;
  return typeof raw === "string" && raw.trim() ? raw.trim().slice(0, 120) : null;
}

/** Maps a provider event onto the normalized kinds used by revenue metrics. Order matters. */
export function classifyPaymentEventKind(input: {
  eventType: string;
  status: NormalizedPaymentWebhookEvent["status"];
  isRecurring: boolean;
  hasSubscription: boolean;
  amountCents: number;
}): PaymentEventKind {
  const type = input.eventType.toLowerCase();
  if (/dispute|chargeback/.test(type)) return "chargeback";
  if (input.status === "refunded" || /refund/.test(type)) return "refund";
  if (input.status === "failed") return "payment_failed";
  if (/cancel|subscription[._]deleted/.test(type)) return "subscription_canceled";
  if (/subscription[._](created|activated|started|active)/.test(type)) return "subscription_started";
  if (input.status === "pending") return "other";
  if (input.isRecurring || input.hasSubscription) {
    return input.amountCents > 0 ? "subscription_payment" : "other";
  }
  return input.amountCents > 0 ? "one_time_payment" : "other";
}

const textEncoder = new TextEncoder();

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function computeHmacSha256(secret: string, payload: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    textEncoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, textEncoder.encode(payload));
  return new Uint8Array(sig);
}

/**
 * Verifies payment provider webhook signatures across Stripe, Dodo, Paddle, Lemon Squeezy, Polar, Razorpay, and Gumroad.
 */
export async function verifyPaymentWebhookSignature(params: {
  provider: SupportedPaymentWebhookProvider;
  rawBody: string;
  headers: Headers;
  secret: string;
}): Promise<boolean> {
  const { provider, rawBody, headers, secret } = params;
  if (!secret || !rawBody) return false;

  if (provider === "stripe") {
    const header = headers.get("stripe-signature") || "";
    const parts = Object.fromEntries(
      header.split(",").map((kv) => {
        const idx = kv.indexOf("=");
        return idx === -1 ? [kv.trim(), ""] : [kv.slice(0, idx).trim(), kv.slice(idx + 1).trim()];
      })
    );
    if (!parts.t || !parts.v1) return false;
    const expected = toHex(await computeHmacSha256(secret, `${parts.t}.${rawBody}`));
    return timingSafeEqualStr(expected, parts.v1.toLowerCase());
  }

  if (provider === "paddle") {
    const header = headers.get("paddle-signature") || "";
    const parts = Object.fromEntries(
      header.split(";").map((kv) => {
        const idx = kv.indexOf("=");
        return idx === -1 ? [kv.trim(), ""] : [kv.slice(0, idx).trim(), kv.slice(idx + 1).trim()];
      })
    );
    if (!parts.ts || !parts.h1) return false;
    const expected = toHex(await computeHmacSha256(secret, `${parts.ts}:${rawBody}`));
    return timingSafeEqualStr(expected, parts.h1.toLowerCase());
  }

  if (provider === "lemonsqueezy") {
    const sig = (headers.get("x-signature") || "").trim().toLowerCase();
    if (!sig) return false;
    const expected = toHex(await computeHmacSha256(secret, rawBody));
    return timingSafeEqualStr(expected, sig);
  }

  if (provider === "razorpay") {
    const sig = (headers.get("x-razorpay-signature") || "").trim().toLowerCase();
    if (!sig) return false;
    const expected = toHex(await computeHmacSha256(secret, rawBody));
    return timingSafeEqualStr(expected, sig);
  }

  if (provider === "gumroad") {
    const token =
      headers.get("x-gumroad-secret") ||
      headers.get("authorization")?.replace(/^Bearer\s+/i, "") ||
      "";
    return timingSafeEqualStr(token.trim(), secret.trim());
  }

  // Standard Webhooks / Dodo / Polar HMAC-SHA256
  const webhookId = headers.get("webhook-id") || "";
  const webhookTs = headers.get("webhook-timestamp") || "";
  const sigHeader = headers.get("webhook-signature") || "";
  if (sigHeader.startsWith("v1,") || sigHeader.includes("v1,")) {
    const cleanSecret = secret.startsWith("whsec_") ? atob(secret.slice(6)) : secret;
    const mac = toBase64(
      await computeHmacSha256(cleanSecret, webhookId && webhookTs ? `${webhookId}.${webhookTs}.${rawBody}` : rawBody)
    );
    return sigHeader
      .split(/\s+/)
      .map((token) => token.replace(/^v1,/, ""))
      .some((candidate) => timingSafeEqualStr(candidate, mac));
  }

  if (sigHeader) {
    const expectedHex = toHex(await computeHmacSha256(secret, rawBody));
    return timingSafeEqualStr(expectedHex, sigHeader.trim().toLowerCase());
  }

  return false;
}

export interface PaymentEventIdOptions {
  /** Standard Webhooks `webhook-id` (or provider equivalent); stable across retries of one delivery. */
  webhookId?: string | null;
  /** Raw request body, hashed as the last resort so identical redeliveries still dedupe. */
  rawBody?: string;
}

/**
 * Deterministic idempotency key for a provider event. Same event => same key on live
 * webhook, retry, and replay, so billing_events.external_event_id dedupes them.
 * Never random: a random fallback would double-count every redelivery.
 */
export function resolvePaymentEventId(
  provider: SupportedPaymentWebhookProvider,
  obj: Record<string, unknown>,
  options: PaymentEventIdOptions = {}
): string {
  const meta = obj.meta as { event_name?: unknown } | undefined;
  const data = obj.data as { id?: unknown; type?: unknown; attributes?: { updated_at?: unknown } } | undefined;
  // Lemon Squeezy: meta.webhook_id is shared by every event from one webhook config, so key on the event itself.
  if (provider === "lemonsqueezy" && meta?.event_name && data?.id) {
    const updatedAt = data.attributes?.updated_at ?? "";
    return [meta.event_name, data.type ?? "", data.id, updatedAt].map(String).join(":");
  }
  // Gumroad ping: sale_id is stable per sale; resource_name separates sale and refund pings.
  if (provider === "gumroad" && obj.sale_id) {
    return `${obj.resource_name || "sale"}:${String(obj.sale_id)}`;
  }
  // Only top-level ids: nested object ids (e.g. invoice ids) are shared across different events.
  const native = obj.id ?? obj.event_id;
  if (typeof native === "string" || typeof native === "number") {
    if (String(native).trim()) return String(native);
  }
  if (options.webhookId?.trim()) return `wh:${options.webhookId.trim()}`;
  const body = options.rawBody ?? JSON.stringify(obj);
  return `sha256:${createHash("sha256").update(body).digest("hex")}`;
}

export function normalizePaymentWebhookPayload(
  provider: SupportedPaymentWebhookProvider,
  rawJson: Record<string, unknown>,
  options: PaymentEventIdOptions = {}
): NormalizedPaymentWebhookEvent {
  const obj = rawJson as Record<string, any>;
  const data = (obj.data?.object || obj.data || obj.payload?.payment?.entity || obj) as Record<string, any>;
  const attrs = (data.attributes || data) as Record<string, any>;
  const eventType = String(obj.type || obj.event_type || obj.event || obj.meta?.event_name || "payment.succeeded");
  const lowerType = eventType.toLowerCase();

  let status: NormalizedPaymentWebhookEvent["status"] = "succeeded";
  if (lowerType.includes("refund")) status = "refunded";
  else if (lowerType.includes("fail") || lowerType.includes("past_due")) status = "failed";
  else if (lowerType.includes("pending") || lowerType.includes("created")) status = "pending";

  const rawAmount =
    attrs.total ??
    attrs.amount_paid ??
    attrs.amount_captured ??
    attrs.amount ??
    data.details?.totals?.total ??
    attrs.price ??
    0;
  const amountCents = Math.max(0, Math.round(Number(rawAmount) || 0));
  const currency = String(
    attrs.currency || data.currency_code || obj.currency || "USD"
  ).toUpperCase();

  const intervalRaw = String(
    attrs.billing_interval ||
      attrs.plan?.interval ||
      attrs.billing_cycle?.interval ||
      attrs.recurring_interval ||
      ""
  ).toLowerCase();
  const isRecurring = lowerType.includes("subscription") || intervalRaw === "month" || intervalRaw === "year";
  const interval: NormalizedPaymentWebhookEvent["interval"] =
    intervalRaw === "year" ? "year" : isRecurring ? "month" : "one_time";

  const subscriptionId =
    asProviderId(attrs.subscription_id) ??
    asProviderId(attrs.subscription) ??
    asProviderId(data.subscription_id) ??
    (lowerType.includes("subscription") && typeof data.id === "string" && data.id.startsWith("sub")
      ? asProviderId(data.id)
      : null);

  const customer = String(
    attrs.customer_email ||
      attrs.user_email ||
      attrs.billing_details?.email ||
      attrs.email ||
      attrs.customer_id ||
      "Customer"
  ).slice(0, 120);

  // Stripe copies subscription metadata onto invoices under subscription_details.metadata.
  const customerRef =
    asMetadataRef(data.subscription_details?.metadata) ??
    asMetadataRef(data.metadata) ??
    asMetadataRef(attrs.metadata);

  const externalEventId = resolvePaymentEventId(provider, obj, options);

  return {
    externalEventId: `${provider}:${externalEventId}`.slice(0, 180),
    eventType: eventType.slice(0, 100),
    provider,
    amountCents,
    currency,
    status,
    customer,
    isRecurring,
    interval,
    createdAt: new Date(
      typeof obj.created === "number" ? obj.created * 1000 : Date.now()
    ).toISOString(),
    invoiceUrl: attrs.hosted_invoice_url || attrs.receipt_url || attrs.urls?.receipt || null,
    subscriptionId,
    customerRef,
    eventKind: classifyPaymentEventKind({
      eventType,
      status,
      isRecurring,
      hasSubscription: Boolean(subscriptionId),
      amountCents,
    }),
  };
}
