export const TIER_RETENTION_DAYS: Record<string, number> = {
  free: 7,
  pro: 90,
  team: 365,
  enterprise: 365,
  byos: 365,
};

export function resolveRetentionDaysForTier(tier?: string | null): number {
  const norm = String(tier || "free").trim().toLowerCase();
  return TIER_RETENTION_DAYS[norm] ?? 7;
}

export function computeCutoffTimestamp(days: number, nowMs: number = Date.now()): string {
  const cutoff = new Date(nowMs - Math.max(1, days) * 86_400_000);
  return cutoff.toISOString().slice(0, 19).replace("T", " ");
}

export interface R2LifecycleRule {
  id: string;
  prefix: string;
  expirationDays: number;
}

export function buildR2LifecycleConfigurationXml(
  rules: R2LifecycleRule[] = [
    { id: "tier-free-7d", prefix: "tiers/free/", expirationDays: 7 },
    { id: "tier-pro-90d", prefix: "tiers/pro/", expirationDays: 90 },
    { id: "tier-team-365d", prefix: "tiers/team/", expirationDays: 365 },
  ]
): string {
  const xmlEscape = (v: string) =>
    v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const ruleBlocks = rules.map(
    (r) => `  <Rule>
    <ID>${xmlEscape(r.id)}</ID>
    <Filter><Prefix>${xmlEscape(r.prefix)}</Prefix></Filter>
    <Status>Enabled</Status>
    <Expiration><Days>${Math.max(1, Math.floor(r.expirationDays))}</Days></Expiration>
  </Rule>`
  );
  return `<?xml version="1.0" encoding="UTF-8"?>\n<LifecycleConfiguration>\n${ruleBlocks.join("\n")}\n</LifecycleConfiguration>\n`;
}
