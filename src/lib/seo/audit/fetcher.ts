import { validateResolvedPublicUrl, type HostDnsResolver } from "../../security/ssrf";

export type FetchOutcome =
  | { ok: true; status: number; contentType: string; body: string; finalUrl: string }
  | { ok: false; error: string };

/** Fetches one URL for the audit. Must never throw; failures are returned as `{ ok: false }`. */
export type PageFetcher = (url: string) => Promise<FetchOutcome>;

export const MAX_BODY_BYTES = 1_000_000;
export const MAX_REDIRECTS = 3;
export const FETCH_TIMEOUT_MS = 8_000;
const USER_AGENT = "DevPulse-SiteAudit/1.0";

async function readCapped(response: Response): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const remaining = MAX_BODY_BYTES - total;
    if (value.byteLength > remaining) {
      chunks.push(Buffer.from(value.subarray(0, Math.max(0, remaining))));
      await reader.cancel().catch(() => undefined);
      break;
    }
    chunks.push(Buffer.from(value));
    total += value.byteLength;
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Server-side fetcher for the crawler. Every hop (including redirects) is checked against the
 * public-URL and DNS guards, so the audit cannot be pointed at internal addresses.
 */
export function createSafePageFetcher(
  options: { resolver?: HostDnsResolver; fetchImpl?: typeof fetch } = {}
): PageFetcher {
  const doFetch = options.fetchImpl ?? fetch;
  return async (url: string): Promise<FetchOutcome> => {
    let current = url;
    try {
      for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
        const check = await validateResolvedPublicUrl(current, { allowHttp: true, resolver: options.resolver });
        if (!check.valid || !check.normalized) {
          return { ok: false, error: "URL blocked by safety policy" };
        }
        const response = await doFetch(check.normalized, {
          redirect: "manual",
          headers: { "user-agent": USER_AGENT, accept: "text/html,application/xml;q=0.9,*/*;q=0.5" },
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });
        if (response.status >= 300 && response.status < 400) {
          const location = response.headers.get("location");
          await response.body?.cancel().catch(() => undefined);
          if (!location) {
            return { ok: true, status: response.status, contentType: "", body: "", finalUrl: check.normalized };
          }
          current = new URL(location, check.normalized).toString();
          continue;
        }
        return {
          ok: true,
          status: response.status,
          contentType: response.headers.get("content-type") ?? "",
          body: await readCapped(response),
          finalUrl: check.normalized,
        };
      }
      return { ok: false, error: "Too many redirects" };
    } catch {
      return { ok: false, error: "Request failed" };
    }
  };
}
