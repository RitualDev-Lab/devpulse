import type { Client } from "@libsql/client";
import { type FetchLike, verifyGoogleSearchGrant } from "./google";
import { saveSearchConsoleConnection } from "./store";

export type SearchConsoleLinkResult =
  | { ok: true; googleEmail: string | null }
  | { ok: false; reason: "forbidden" | "missing_scope" | "error" };

export type SearchConsoleLinkInput = {
  client: Client;
  projectId: string;
  userId: string;
  canWrite: boolean;
  providerToken: string | null | undefined;
  providerRefreshToken: string | null | undefined;
  encrypt: (plain: string) => Promise<string | null>;
  fetchImpl?: FetchLike;
};

/**
 * Stores the Google refresh token from a `linkIdentity` callback for one project.
 * Only runs when the callback has verified project write access and a pending-link cookie.
 */
export async function completeSearchConsoleLink(input: SearchConsoleLinkInput): Promise<SearchConsoleLinkResult> {
  if (!input.canWrite) return { ok: false, reason: "forbidden" };
  if (!input.providerToken || !input.providerRefreshToken) return { ok: false, reason: "missing_scope" };
  try {
    const grant = await verifyGoogleSearchGrant(input.providerToken, input.fetchImpl);
    if (!grant) return { ok: false, reason: "missing_scope" };
    const sealed = await input.encrypt(input.providerRefreshToken);
    if (!sealed) return { ok: false, reason: "error" };
    await saveSearchConsoleConnection(input.client, {
      projectId: input.projectId,
      userId: input.userId,
      googleEmail: grant.email,
      refreshTokenEnc: sealed,
      scopes: "webmasters.readonly",
    });
    return { ok: true, googleEmail: grant.email };
  } catch (error) {
    console.error("Search Console link failed:", error instanceof Error ? error.message : "unknown error");
    return { ok: false, reason: "error" };
  }
}
