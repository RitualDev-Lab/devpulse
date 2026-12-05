import { db } from "@/db";
import { statusSubscribers } from "@/db/schema";
import { eq } from "drizzle-orm";
import { getAlertInteractiveSecret, hmacSha256Hex } from "@/lib/alerts/interactive";
import { timingSafeEqualHex } from "@/lib/security/timing";

/** Emails mint a fresh token at send time, so 30 days covers any notification that is still readable. */
export const UNSUBSCRIBE_TOKEN_TTL_SECONDS = 30 * 86_400;

const SUBSCRIBER_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_TOKEN_LENGTH = 256;

type SubscriberRow = typeof statusSubscribers.$inferSelect;

export type UnsubscribeResolution =
  | { status: "ok"; subscriber: SubscriberRow }
  | { status: "expired" }
  | { status: "invalid" };

function getUnsubscribeSecret(): string {
  const dedicated = (process.env.STATUS_UNSUBSCRIBE_SECRET || "").trim();
  if (dedicated.length >= 16) return dedicated;
  return getAlertInteractiveSecret();
}

function canonicalMessage(subscriberId: string, exp: number): string {
  return `status-unsubscribe|${subscriberId}|${exp}`;
}

/**
 * Builds the one-click unsubscribe token for a subscriber: `<subscriberId>.<expEpochSec>.<hmacSha256Hex>`.
 * Falls back to the stored random token only when no signing secret is configured.
 */
export async function mintUnsubscribeToken(
  subscriber: Pick<SubscriberRow, "id" | "unsubscribeToken">,
  nowEpochSec = Math.floor(Date.now() / 1000)
): Promise<string> {
  const secret = getUnsubscribeSecret();
  if (secret.length < 16) return subscriber.unsubscribeToken;
  const exp = nowEpochSec + UNSUBSCRIBE_TOKEN_TTL_SECONDS;
  const sig = await hmacSha256Hex(secret, canonicalMessage(subscriber.id, exp));
  return `${subscriber.id}.${exp}.${sig}`;
}

/**
 * Resolves an unsubscribe token to a subscriber. Signed tokens must verify and must not be expired.
 * Legacy random tokens (no dots) are still accepted so emails sent before signing keep working.
 */
export async function resolveUnsubscribeToken(
  rawToken: string,
  nowEpochSec = Math.floor(Date.now() / 1000)
): Promise<UnsubscribeResolution> {
  const token = String(rawToken || "").trim();
  if (!token || token.length > MAX_TOKEN_LENGTH) return { status: "invalid" };

  const parts = token.split(".");
  if (parts.length === 1) {
    const [row] = await db
      .select()
      .from(statusSubscribers)
      .where(eq(statusSubscribers.unsubscribeToken, token))
      .limit(1);
    return row ? { status: "ok", subscriber: row } : { status: "invalid" };
  }

  if (parts.length !== 3) return { status: "invalid" };
  const [subscriberId, expRaw, providedSig] = parts;
  if (!SUBSCRIBER_ID_PATTERN.test(subscriberId)) return { status: "invalid" };

  const secret = getUnsubscribeSecret();
  if (secret.length < 16) return { status: "invalid" };

  const exp = Number(expRaw);
  if (!Number.isInteger(exp)) return { status: "invalid" };
  const expectedSig = await hmacSha256Hex(secret, canonicalMessage(subscriberId, exp));
  if (!timingSafeEqualHex(providedSig, expectedSig)) return { status: "invalid" };
  if (exp < nowEpochSec) return { status: "expired" };

  const [row] = await db
    .select()
    .from(statusSubscribers)
    .where(eq(statusSubscribers.id, subscriberId))
    .limit(1);
  return row ? { status: "ok", subscriber: row } : { status: "invalid" };
}
