import { PORTAL_DOMAIN } from "@/lib/config/app-url";

export type PlanTier = "free" | "pro" | "team" | "business" | "enterprise" | "byos";
export type CanonicalPlanId = "free" | "pro" | "team" | "business";
export type BillingItemKey =
  | "pro"
  | "team"
  | "business"
  | "extra_domain"
  | "extra_storage"
  | "extra_events";

export interface PlanDefinition {
  id: CanonicalPlanId;
  name: string;
  tagline: string;
  priceMonthlyUsd: number;
  maxProjects: number;
  maxEventsPerMonth: number;
  maxSubdomains: number;
  maxCustomDomains: number;
  storageLimitBytes: number;
  storageLabel: string;
  historyDays: number;
  allowCustomCss: boolean;
  allowByos: boolean;
  allowWhiteLabel: boolean;
  allowSsoScim: boolean;
  allowDedicatedDb: boolean;
  slaTargetPercent: number | null;
  alertChannels: readonly (
    | "discord"
    | "telegram"
    | "slack"
    | "pagerduty"
    | "opsgenie"
    | "teams"
    | "generic"
  )[];
  features: readonly string[];
}

export const PLANS: Record<CanonicalPlanId, PlanDefinition> = {
  free: {
    id: "free",
    name: "Free",
    tagline: "Built for solo open-source maintainers",
    priceMonthlyUsd: 0,
    maxProjects: 5,
    maxEventsPerMonth: 50_000,
    maxSubdomains: 1,
    maxCustomDomains: 0,
    storageLimitBytes: 100 * 1024 * 1024, // 100 MB
    storageLabel: "100 MB R2",
    historyDays: 7,
    allowCustomCss: false,
    allowByos: false,
    allowWhiteLabel: false,
    allowSsoScim: false,
    allowDedicatedDb: false,
    slaTargetPercent: null,
    alertChannels: ["generic"],
    features: [
      "50k monthly ingested events envelope",
      "Up to 5 GitHub repositories / project workspaces",
      `1 Free *.${PORTAL_DOMAIN} subdomain`,
      "100 MB Cloudflare R2 storage (7-day retention)",
      "7-day analytics & metrics history",
      "Generic webhook crash notifications",
    ],
  },
  pro: {
    id: "pro",
    name: "Developer Pro",
    tagline: "For indie hackers & growing OSS tools",
    priceMonthlyUsd: 14,
    maxProjects: 25,
    maxEventsPerMonth: 1_000_000,
    maxSubdomains: 1,
    maxCustomDomains: 1,
    storageLimitBytes: 5 * 1024 * 1024 * 1024, // 5 GB
    storageLabel: "5 GB R2",
    historyDays: 90,
    allowCustomCss: true,
    allowByos: false,
    allowWhiteLabel: true,
    allowSsoScim: false,
    allowDedicatedDb: false,
    slaTargetPercent: null,
    alertChannels: ["discord", "telegram", "generic"],
    features: [
      "1M monthly ingested events envelope",
      "Up to 25 repositories / workspaces",
      "1 Custom Domain with automatic SSL",
      "5 GB Cloudflare R2 storage (90-day lifecycle)",
      "90-day analytics & historical sparklines",
      "Discord & Telegram real-time crash alerts",
    ],
  },
  team: {
    id: "team",
    name: "Team / Studio",
    tagline: "Multi-product orgs & production studios",
    priceMonthlyUsd: 49,
    maxProjects: 50,
    maxEventsPerMonth: 5_000_000,
    maxSubdomains: 1,
    maxCustomDomains: 5,
    storageLimitBytes: 50 * 1024 * 1024 * 1024, // 50 GB
    storageLabel: "50 GB R2 + BYOS",
    historyDays: 365,
    allowCustomCss: true,
    allowByos: true,
    allowWhiteLabel: true,
    allowSsoScim: false,
    allowDedicatedDb: false,
    slaTargetPercent: 99.5,
    alertChannels: [
      "discord",
      "telegram",
      "slack",
      "pagerduty",
      "opsgenie",
      "teams",
      "generic",
    ],
    features: [
      "5M monthly ingested events envelope",
      "Up to 50 workspaces & repository projects",
      "5 Custom Domains with automatic SSL",
      "50 GB R2 storage + BYOS (own R2 / S3 bucket)",
      "365-day analytics & interactive Slack/PagerDuty ops",
      "Fine-grained RBAC/ABAC & Linear/Jira issue sync",
    ],
  },
  business: {
    id: "business",
    name: "Business",
    tagline: "Enterprise SSO/SCIM, DB-per-tenant & 99.9% SLA",
    priceMonthlyUsd: 199,
    maxProjects: 250,
    maxEventsPerMonth: 25_000_000,
    maxSubdomains: 5,
    maxCustomDomains: 25,
    storageLimitBytes: 250 * 1024 * 1024 * 1024, // 250 GB
    storageLabel: "250 GB R2 + BYOS",
    historyDays: 365,
    allowCustomCss: true,
    allowByos: true,
    allowWhiteLabel: true,
    allowSsoScim: true,
    allowDedicatedDb: true,
    slaTargetPercent: 99.9,
    alertChannels: [
      "discord",
      "telegram",
      "slack",
      "pagerduty",
      "opsgenie",
      "teams",
      "generic",
    ],
    features: [
      "25M monthly ingested events envelope",
      "Up to 250 workspaces + Turso DB-per-tenant isolation",
      "SAML 2.0 / OIDC SSO + SCIM v2 provisioning",
      "25 Custom Domains + 250 GB R2 / BYOS S3",
      "99.9% uptime SLA + Vanta/SIEM immutable audit export",
      "Zero-egress K8s / OpenFGA / ClickHouse VPC parity",
    ],
  },
};

export const ADDONS = {
  extra_domain: {
    key: "extra_domain" as const,
    name: "Extra Custom Domain",
    description: "+1 custom domain with automated Cloudflare SSL provisioning",
    unitPriceUsd: 5,
    domainsPerUnit: 1,
  },
  extra_storage: {
    key: "extra_storage" as const,
    name: "Extra R2 Storage (25 GB)",
    description: "+25 GB managed Cloudflare R2 object & crash trace storage",
    unitPriceUsd: 3,
    gbPerUnit: 25,
    bytesPerUnit: 25 * 1024 * 1024 * 1024,
  },
  extra_events: {
    key: "extra_events" as const,
    name: "Extra Event Envelope (+1M / mo)",
    description: "+1,000,000 monthly metered ingestion events across OTLP, Loki, RUM & crashes",
    unitPriceUsd: 10,
    eventsPerUnit: 1_000_000,
  },
};

export function normalizePlanTier(tier?: string | null): CanonicalPlanId {
  const normalized = (tier || "free").toLowerCase();
  if (normalized === "business" || normalized === "enterprise") {
    return "business";
  }
  if (normalized === "team" || normalized === "byos") {
    return "team";
  }
  if (normalized === "pro") {
    return "pro";
  }
  return "free";
}

export function getPlanDefinition(tier?: string | null): PlanDefinition {
  return PLANS[normalizePlanTier(tier)];
}

export function getEffectiveEntitlements(input: {
  storageTier?: string | null;
  extraCustomDomains?: number | null;
  extraStorageGb?: number | null;
  extraEventsMillions?: number | null;
}) {
  const plan = getPlanDefinition(input.storageTier);
  const extraDomains = Math.max(0, Number(input.extraCustomDomains || 0));
  const extraGb = Math.max(0, Number(input.extraStorageGb || 0));
  const extraEventsMillions = Math.max(0, Number(input.extraEventsMillions || 0));

  return {
    plan,
    maxProjects: plan.maxProjects,
    maxEventsPerMonth: plan.maxEventsPerMonth + extraEventsMillions * 1_000_000,
    maxSubdomains: plan.maxSubdomains,
    maxCustomDomains: plan.maxCustomDomains + extraDomains,
    extraCustomDomains: extraDomains,
    storageLimitBytes: plan.storageLimitBytes + extraGb * 1024 * 1024 * 1024,
    extraStorageGb: extraGb,
    extraEventsMillions,
    historyDays: plan.historyDays,
    allowCustomCss: plan.allowCustomCss,
    allowByos: plan.allowByos,
    allowWhiteLabel: plan.allowWhiteLabel || extraDomains > 0,
    allowSsoScim: plan.allowSsoScim,
    allowDedicatedDb: plan.allowDedicatedDb,
    slaTargetPercent: plan.slaTargetPercent,
    alertChannels: plan.alertChannels,
  };
}

export interface PlanQuotas {
  maxEventsPerMonth: number;
  maxProjects: number;
  maxPackages: number | null;
  maxHeartbeats: number | null;
  maxMembers: number;
}

export function getPlanQuotas(tier?: string | null): PlanQuotas {
  const normalized = normalizePlanTier(tier);
  if (normalized === "business") {
    return {
      maxEventsPerMonth: PLANS.business.maxEventsPerMonth,
      maxProjects: PLANS.business.maxProjects,
      maxPackages: null,
      maxHeartbeats: null,
      maxMembers: 100,
    };
  }
  if (normalized === "team") {
    return {
      maxEventsPerMonth: PLANS.team.maxEventsPerMonth,
      maxProjects: PLANS.team.maxProjects,
      maxPackages: null,
      maxHeartbeats: null,
      maxMembers: 25,
    };
  }
  if (normalized === "pro") {
    return {
      maxEventsPerMonth: PLANS.pro.maxEventsPerMonth,
      maxProjects: PLANS.pro.maxProjects,
      maxPackages: 30,
      maxHeartbeats: 20,
      maxMembers: 5,
    };
  }
  return {
    maxEventsPerMonth: PLANS.free.maxEventsPerMonth,
    maxProjects: PLANS.free.maxProjects,
    maxPackages: 5,
    maxHeartbeats: 2,
    maxMembers: 2,
  };
}

export function canUseAlertChannel(
  tier: string | null | undefined,
  channel:
    | "discord"
    | "telegram"
    | "slack"
    | "pagerduty"
    | "opsgenie"
    | "teams"
    | "generic"
): boolean {
  const plan = getPlanDefinition(tier);
  return plan.alertChannels.includes(channel);
}
