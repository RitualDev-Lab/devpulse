import { assertSafePublicHttpsUrl } from "@/lib/security/ssrf";
import { timingSafeEqualHex, timingSafeEqualStrings } from "@/lib/security/timing";
import { trimCharEdges } from "@/lib/utils/strings";

const ATLASSIAN_CLOUD_HOST_RE = /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.atlassian\.net$/;
const SAFE_TENANT_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789-";

/**
 * Resolves a verified Jira Cloud (`*.atlassian.net`) REST v3 origin without polynomial regexes
 * or arbitrary SSRF targets.
 */
export function resolveSafeJiraTenantHost(rawUrl?: string | null): string {
  const baseRaw = trimCharEdges((rawUrl || "").trim(), "/", { start: false, end: true });
  const normalized = assertSafePublicHttpsUrl(baseRaw);
  const parsed = new URL(normalized);
  const match = parsed.hostname.toLowerCase().match(ATLASSIAN_CLOUD_HOST_RE);
  if (!match) {
    throw new Error("Jira integration requires a verified https://<workspace>.atlassian.net Cloud URL");
  }
  // Reconstruct strictly from constant characters so downstream HTTPS endpoints contain zero raw request slice.
  let cleanTenant = "";
  for (let i = 0; i < match[1].length; i++) {
    const idx = SAFE_TENANT_CHARS.indexOf(match[1].charAt(i));
    if (idx < 0) {
      throw new Error("Invalid character in Jira tenant subdomain");
    }
    cleanTenant += SAFE_TENANT_CHARS.charAt(idx);
  }
  return cleanTenant;
}

export type ExternalIssueProvider = "linear" | "jira";

export interface CreateExternalIssueInput {
  provider: ExternalIssueProvider;
  apiToken: string;
  teamIdOrKey: string;
  instanceUrl?: string | null;
  title: string;
  description: string;
  emailForJiraBasic?: string | null;
}

export interface CreatedExternalIssueResult {
  provider: ExternalIssueProvider;
  externalId: string;
  externalKey: string;
  url: string;
}

/**
 * Creates a tracked issue in Linear (GraphQL) or Jira Cloud/Data Center (REST v3)
 * with SSRF URL validation for self-hosted/customer Jira domains.
 */
export async function createExternalTrackerIssue(
  input: CreateExternalIssueInput
): Promise<CreatedExternalIssueResult> {
  if (input.provider === "linear") {
    const query = `
      mutation IssueCreate($input: IssueCreateInput!) {
        issueCreate(input: $input) {
          success
          issue { id identifier url }
        }
      }
    `;
    const res = await fetch("https://api.linear.app/graphql", {
      method: "POST",
      headers: {
        Authorization: input.apiToken.trim(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query,
        variables: {
          input: {
            teamId: input.teamIdOrKey.trim(),
            title: input.title.slice(0, 200),
            description: input.description.slice(0, 8000),
          },
        },
      }),
      signal: AbortSignal.timeout(8000),
    });
    const json = (await res.json()) as {
      data?: { issueCreate?: { success?: boolean; issue?: { id: string; identifier: string; url: string } } };
      errors?: Array<{ message: string }>;
    };
    const issue = json.data?.issueCreate?.issue;
    if (!res.ok || !issue) {
      throw new Error(json.errors?.[0]?.message || `Linear API returned HTTP ${res.status}`);
    }
    return {
      provider: "linear",
      externalId: issue.id,
      externalKey: issue.identifier,
      url: issue.url,
    };
  }

  const jiraTenant = resolveSafeJiraTenantHost(input.instanceUrl);
  const jiraIssueEndpoint = `https://${jiraTenant}.atlassian.net/rest/api/3/issue`;
  const authHeader = input.emailForJiraBasic
    ? `Basic ${Buffer.from(`${input.emailForJiraBasic}:${input.apiToken.trim()}`).toString("base64")}`
    : `Bearer ${input.apiToken.trim()}`;

  const res = await fetch(jiraIssueEndpoint, {
    method: "POST",
    headers: {
      Authorization: authHeader,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    redirect: "error",
    body: JSON.stringify({
      fields: {
        project: { key: input.teamIdOrKey.trim() },
        summary: input.title.slice(0, 240),
        issuetype: { name: "Bug" },
        description: {
          type: "doc",
          version: 1,
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: input.description.slice(0, 4000) }],
            },
          ],
        },
      },
    }),
    signal: AbortSignal.timeout(8000),
  });
  const json = (await res.json()) as { id?: string; key?: string; self?: string; errorMessages?: string[] };
  if (!res.ok || !json.key) {
    throw new Error(json.errorMessages?.[0] || `Jira API returned HTTP ${res.status}`);
  }
  return {
    provider: "jira",
    externalId: String(json.id || json.key),
    externalKey: json.key,
    url: `https://${jiraTenant}.atlassian.net/browse/${encodeURIComponent(json.key)}`,
  };
}

export async function verifyLinearWebhookSignature(params: {
  rawBody: string;
  signatureHeader: string | null;
  secret?: string | null;
}): Promise<boolean> {
  const secret = (params.secret || process.env.LINEAR_WEBHOOK_SECRET || "").trim();
  const sig = String(params.signatureHeader || "").trim().toLowerCase();
  if (!secret || !sig) return false;
  const enc = new TextEncoder();
  const key = await globalThis.crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const mac = await globalThis.crypto.subtle.sign("HMAC", key, enc.encode(params.rawBody));
  const hex = Array.from(new Uint8Array(mac))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return timingSafeEqualHex(sig, hex);
}

export function verifyJiraWebhookToken(provided: string | null, expected?: string | null): boolean {
  const secret = (expected || process.env.JIRA_WEBHOOK_SECRET || "").trim();
  const actual = String(provided || "").trim();
  if (!secret || !actual) return false;
  return timingSafeEqualStrings(actual, secret);
}

export function mapTrackerStateToCrashStatus(
  provider: ExternalIssueProvider,
  rawState: string
): "resolved" | "unresolved" | null {
  const s = String(rawState || "").trim().toLowerCase();
  if (!s) return null;
  if (
    s.includes("done") ||
    s.includes("closed") ||
    s.includes("resolved") ||
    s.includes("completed") ||
    (provider === "linear" && s.includes("canceled"))
  ) {
    return "resolved";
  }
  if (
    s.includes("open") ||
    s.includes("todo") ||
    s.includes("in progress") ||
    s.includes("reopen") ||
    s.includes("triage")
  ) {
    return "unresolved";
  }
  return null;
}
