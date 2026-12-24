import crypto from "node:crypto";
import { parseAllowedDomains } from "@/lib/saml/saml-core";

export type TxtLookupFn = (hostname: string) => Promise<string[]>;

function getDomainVerificationSecret(): string {
  return (
    process.env.SSO_SESSION_SECRET ||
    process.env.SECRET_ENCRYPTION_KEY ||
    process.env.CRON_SECRET ||
    "devpulse-saml-domain-verification-fallback"
  );
}

/**
 * Computes a deterministic DNS TXT challenge token bound to a specific organization & domain.
 * An organization owner must publish:
 *   _devpulse-sso.<domain>  TXT  "devpulse-sso-verify=<token>"
 */
export function computeOrgDomainChallengeToken(
  organizationId: string,
  domain: string,
  secret: string = getDomainVerificationSecret()
): string {
  const cleanOrg = organizationId.trim();
  const cleanDomain = domain.trim().toLowerCase().replace(/^@/, "");
  const mac = crypto
    .createHmac("sha256", secret)
    .update(`saml-domain-v1:${cleanOrg}:${cleanDomain}`)
    .digest("hex")
    .slice(0, 32);
  return `devpulse-sso-verify=${mac}`;
}

export function getOrgDomainVerificationRecord(
  organizationId: string,
  domain: string
): { recordName: string; recordType: "TXT"; expectedValue: string } {
  const cleanDomain = domain.trim().toLowerCase().replace(/^@/, "");
  return {
    recordName: `_devpulse-sso.${cleanDomain}`,
    recordType: "TXT",
    expectedValue: computeOrgDomainChallengeToken(organizationId, cleanDomain),
  };
}

export async function lookupDnsTxtRecords(hostname: string): Promise<string[]> {
  try {
    const res = await fetch(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(hostname)}&type=TXT`,
      {
        headers: { Accept: "application/dns-json" },
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!res.ok) return [];
    const json = (await res.json()) as { Answer?: Array<{ data?: string }> };
    if (!Array.isArray(json.Answer)) return [];
    return json.Answer.map((a) =>
      String(a.data || "")
        .replace(/^"+|"+$/g, "")
        .replace(/"\s*"/g, "")
        .trim()
    ).filter(Boolean);
  } catch {
    return [];
  }
}

export async function verifySamlAllowedDomains(params: {
  organizationId: string;
  rawAllowedDomains: string | null | undefined;
  preVerifiedOwnerDomains?: readonly string[];
  txtLookup?: TxtLookupFn;
}): Promise<
  | { verified: true; domains: string[]; canonicalAllowedDomains: string }
  | {
      verified: false;
      unverifiedDomains: Array<{
        domain: string;
        recordName: string;
        recordType: "TXT";
        expectedValue: string;
      }>;
      error: string;
    }
> {
  const domains = parseAllowedDomains(params.rawAllowedDomains);
  if (domains.length === 0) {
    return {
      verified: false,
      unverifiedDomains: [],
      error:
        "At least one verified allowed email domain (e.g. company.com) is required to configure SSO.",
    };
  }

  const ownerVerifiedSet = new Set(
    (params.preVerifiedOwnerDomains || []).map((d) => d.trim().toLowerCase())
  );
  const lookup = params.txtLookup || lookupDnsTxtRecords;
  const unverifiedDomains: Array<{
    domain: string;
    recordName: string;
    recordType: "TXT";
    expectedValue: string;
  }> = [];

  for (const domain of domains) {
    if (ownerVerifiedSet.has(domain)) {
      continue;
    }

    const challenge = getOrgDomainVerificationRecord(params.organizationId, domain);
    const [subTxt, apexTxt] = await Promise.all([
      lookup(challenge.recordName),
      lookup(domain),
    ]);
    const allTxt = [...subTxt, ...apexTxt];
    const matched = allTxt.some((entry) => entry === challenge.expectedValue);

    if (!matched) {
      unverifiedDomains.push({
        domain,
        recordName: challenge.recordName,
        recordType: "TXT",
        expectedValue: challenge.expectedValue,
      });
    }
  }

  if (unverifiedDomains.length > 0) {
    const first = unverifiedDomains[0];
    return {
      verified: false,
      unverifiedDomains,
      error: `Domain ownership proof required for '${first.domain}'. Add DNS TXT record ${first.recordName} = "${first.expectedValue}" before enabling SSO for this domain.`,
    };
  }

  return {
    verified: true,
    domains,
    canonicalAllowedDomains: domains.join(", "),
  };
}
