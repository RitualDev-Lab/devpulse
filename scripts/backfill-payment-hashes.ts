/**
 * Backfills customer_user_hash and app_user_hash on Stripe billing_events rows.
 *
 *   npx tsx scripts/backfill-payment-hashes.ts [--project <id>] [--apply]
 *
 * Env: TURSO_DATABASE_URL, TURSO_AUTH_TOKEN, ANALYTICS_HASH_SECRET, and the SECRET_ENCRYPTION_KEY
 * (or KMS) used to decrypt project Stripe keys. Dry-run unless --apply is passed. Runs no DDL.
 */
import { createClient } from "@libsql/client";
import { backfillPaymentHashes } from "../src/lib/revenue/payment-hash-backfill";
import { decryptSecret } from "../src/lib/security/crypto";

function flagValue(name: string): string | null {
  const index = process.argv.indexOf(name);
  if (index === -1) return null;
  const value = process.argv[index + 1];
  return value && !value.startsWith("--") ? value.trim() : null;
}

async function main(): Promise<void> {
  const url = process.env.TURSO_DATABASE_URL?.trim();
  if (!url) throw new Error("TURSO_DATABASE_URL is required.");
  // Raw value, not trimmed: the app hashes with the untrimmed secret, so hashes must match it.
  const secret = process.env.ANALYTICS_HASH_SECRET ?? "";
  if (!secret.trim()) throw new Error("ANALYTICS_HASH_SECRET is required.");
  if (process.argv.includes("--project") && !flagValue("--project")) {
    throw new Error("--project needs a project id.");
  }

  const apply = process.argv.includes("--apply");
  const projectId = flagValue("--project");
  const target = url.startsWith("file:") ? url : new URL(url).host;
  console.log(`target: ${target}`);
  console.log(`mode: ${apply ? "apply" : "dry-run"}${projectId ? `, project ${projectId}` : ", all projects"}`);

  const client = createClient({
    url,
    authToken: process.env.TURSO_AUTH_TOKEN?.trim() || undefined,
  });
  try {
    const report = await backfillPaymentHashes({
      client,
      secret,
      apply,
      projectId,
      decryptKey: (stored) => decryptSecret(stored),
    });
    console.log(JSON.stringify(report, null, 2));
  } finally {
    client.close();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : "Backfill failed.");
  process.exit(1);
});
