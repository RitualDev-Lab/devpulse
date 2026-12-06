import type { Client } from "@libsql/client";
import { buildCrashUserHash } from "../flags/user-hash";
import { normalizePaymentWebhookPayload } from "../integrations/payment-webhooks";
import { buildAcquisitionUserHash } from "./attribution";

/**
 * One-time backfill of customer_user_hash and app_user_hash on Stripe billing_events rows written
 * before those columns existed or before ANALYTICS_HASH_SECRET was set. Each candidate is re-fetched
 * by its evt_ id (Stripe keeps events about 30 days), normalized with the live normalizer, and only
 * NULL hash columns are filled. Existing values are never overwritten, so reruns are safe.
 * Pure: takes a libSQL client and an injected key decryptor. No @/db import.
 */

const STRIPE_EVENT_PREFIX = "stripe:";
const STRIPE_EVENT_ID_PREFIX = "evt_";

export interface PaymentHashBackfillReport {
  mode: "dry-run" | "apply";
  /** Stripe rows with a missing hash column. */
  candidates: number;
  /** Candidates whose Stripe event still exists and carries a devpulse_user_ref. */
  withCustomerRef: number;
  /** Events that exist but have no devpulse_user_ref, so nothing can be linked. */
  noCustomerRef: number;
  /** Stripe no longer has the event (about 30 days retention). */
  expired: number;
  /** Project has no stored Stripe key. */
  skippedNoKey: number;
  /** Stripe rejected the project's key. Its remaining rows are skipped. */
  rejectedProjects: string[];
  skippedRejectedKey: number;
  /** Network, parse, or external-id mismatch. */
  failed: number;
  /** Dry-run: rows that would be written. */
  wouldUpdate: number;
  /** Apply: rows written. */
  updated: number;
}

export interface PaymentHashBackfillOptions {
  client: Client;
  /** ANALYTICS_HASH_SECRET. Required, because hashes are HMACs with this key. */
  secret: string;
  /** False (default) reads only and reports what would change. */
  apply?: boolean;
  projectId?: string | null;
  /** Decrypts projects.stripe_api_key. Injected so tests need no KMS. */
  decryptKey: (stored: string | null) => Promise<string | null>;
  fetchImpl?: typeof fetch;
}

async function assertHashColumns(client: Client): Promise<void> {
  const info = await client.execute("PRAGMA table_info(billing_events)");
  const names = new Set(info.rows.map((row) => String(row.name)));
  if (!names.has("customer_user_hash") || !names.has("app_user_hash")) {
    throw new Error(
      "billing_events is missing customer_user_hash or app_user_hash. Apply the Phase 4 DDL first."
    );
  }
}

export async function backfillPaymentHashes(
  options: PaymentHashBackfillOptions
): Promise<PaymentHashBackfillReport> {
  const { client, secret } = options;
  if (!secret) {
    throw new Error("ANALYTICS_HASH_SECRET is required to derive payment hashes.");
  }
  await assertHashColumns(client);

  const apply = options.apply === true;
  const fetchImpl = options.fetchImpl ?? fetch;
  const report: PaymentHashBackfillReport = {
    mode: apply ? "apply" : "dry-run",
    candidates: 0,
    withCustomerRef: 0,
    noCustomerRef: 0,
    expired: 0,
    skippedNoKey: 0,
    rejectedProjects: [],
    skippedRejectedKey: 0,
    failed: 0,
    wouldUpdate: 0,
    updated: 0,
  };

  const args: string[] = [];
  let where =
    "substr(b.external_event_id, 1, 11) = 'stripe:evt_' AND (b.app_user_hash IS NULL OR b.customer_user_hash IS NULL)";
  if (options.projectId) {
    where += " AND b.project_id = ?";
    args.push(options.projectId);
  }
  const candidates = await client.execute({
    sql: `SELECT b.id, b.project_id, b.external_event_id, b.customer_user_hash, b.app_user_hash, p.stripe_api_key
          FROM billing_events b JOIN projects p ON p.id = b.project_id
          WHERE ${where} ORDER BY b.created_at, b.id`,
    args,
  });
  report.candidates = candidates.rows.length;

  const keys = new Map<string, string | null>();
  const rejected = new Set<string>();

  for (const row of candidates.rows) {
    const projectId = String(row.project_id);
    if (rejected.has(projectId)) {
      report.skippedRejectedKey++;
      continue;
    }
    if (!keys.has(projectId)) {
      const stored = row.stripe_api_key == null ? null : String(row.stripe_api_key);
      keys.set(projectId, await options.decryptKey(stored).catch(() => null));
    }
    const apiKey = keys.get(projectId);
    if (!apiKey) {
      report.skippedNoKey++;
      continue;
    }

    const externalEventId = String(row.external_event_id);
    const eventId = externalEventId.slice(STRIPE_EVENT_PREFIX.length);
    if (!eventId.startsWith(STRIPE_EVENT_ID_PREFIX)) {
      report.failed++;
      continue;
    }

    let res: Response;
    try {
      res = await fetchImpl(`https://api.stripe.com/v1/events/${encodeURIComponent(eventId)}`, {
        headers: { Authorization: `Bearer ${apiKey}` },
        cache: "no-store",
      });
    } catch {
      report.failed++;
      continue;
    }
    if (res.status === 404) {
      report.expired++;
      continue;
    }
    if (res.status === 401 || res.status === 403) {
      rejected.add(projectId);
      report.rejectedProjects.push(projectId);
      report.skippedRejectedKey++;
      continue;
    }
    if (!res.ok) {
      report.failed++;
      continue;
    }

    let event: ReturnType<typeof normalizePaymentWebhookPayload>;
    try {
      const raw = (await res.json()) as Record<string, unknown>;
      event = normalizePaymentWebhookPayload("stripe", raw);
    } catch {
      report.failed++;
      continue;
    }
    // Guard: the re-fetched event must be the same one the row was written from.
    if (event.externalEventId !== externalEventId) {
      report.failed++;
      continue;
    }
    if (!event.customerRef) {
      report.noCustomerRef++;
      continue;
    }
    report.withCustomerRef++;

    const customerUserHash =
      row.customer_user_hash == null
        ? await buildAcquisitionUserHash({ secret, projectId, userRef: event.customerRef })
        : null;
    const appUserHash =
      row.app_user_hash == null
        ? await buildCrashUserHash({ secret, projectId, userId: event.customerRef })
        : null;
    if (!customerUserHash && !appUserHash) continue;

    if (apply) {
      await client.execute({
        sql: `UPDATE billing_events
              SET customer_user_hash = COALESCE(customer_user_hash, ?),
                  app_user_hash = COALESCE(app_user_hash, ?)
              WHERE id = ?`,
        args: [customerUserHash, appUserHash, String(row.id)],
      });
      report.updated++;
    } else {
      report.wouldUpdate++;
    }
  }

  return report;
}
