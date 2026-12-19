import { normalizeRoutePath } from "@/lib/analytics/release-vitals-revenue";
import type { WebVitalBreakdownRow } from "@/lib/analytics/rum-vitals";
import type { GscPageRow, GscRankRow } from "@/lib/seo/gsc/google";

export type SeoGuardSeverity = "CRITICAL" | "HIGH" | "MEDIUM";

export interface SeoGuardAlert {
  id: string;
  pagePath: string;
  severity: SeoGuardSeverity;
  gscPosition: number | null;
  gscClicks: number;
  gscImpressions: number;
  topQueries: string[];
  lcpP75: number | null;
  inpP75: number | null;
  clsP75: number | null;
  crashCount: number;
  unresolvedCrashCount: number;
  seoIssueCount: number;
  estimatedRevenueAtRiskCents: number;
  reasons: string[];
  recommendedAction: string;
}

export interface SeoCrashRankGuardReport {
  checkedAt: string;
  pagesEvaluated: number;
  atRiskCount: number;
  criticalCount: number;
  highCount: number;
  alerts: SeoGuardAlert[];
}

export function evaluateSeoCrashRankGuard(input: {
  gscPages: GscPageRow[];
  gscQueries?: GscRankRow[];
  rumByRoute: WebVitalBreakdownRow[];
  errorRows: Array<{
    id?: string;
    errorName: string;
    status: string;
    routePath?: string | null;
    stackTrace?: string | null;
    estimatedLostRevenueCents?: number | null;
  }>;
  seoAuditIssues?: Array<{
    url: string;
    ruleId: string;
    severity: string;
    title: string;
  }>;
}): SeoCrashRankGuardReport {
  const rumMap = new Map<string, WebVitalBreakdownRow>();
  for (const r of input.rumByRoute) {
    rumMap.set(normalizeRoutePath(r.key), r);
  }

  const errorsByPath = new Map<
    string,
    { total: number; unresolved: number; lostCents: number; names: Set<string> }
  >();
  for (const err of input.errorRows) {
    const p = normalizeRoutePath(err.routePath || "/");
    const bucket = errorsByPath.get(p) || {
      total: 0,
      unresolved: 0,
      lostCents: 0,
      names: new Set<string>(),
    };
    bucket.total++;
    if (err.status === "unresolved") bucket.unresolved++;
    bucket.lostCents += Number(err.estimatedLostRevenueCents || 0);
    bucket.names.add(err.errorName);
    errorsByPath.set(p, bucket);
  }

  const seoIssuesByPath = new Map<string, Array<{ ruleId: string; severity: string; title: string }>>();
  for (const iss of input.seoAuditIssues || []) {
    const p = normalizeRoutePath(iss.url);
    const list = seoIssuesByPath.get(p) || [];
    list.push({ ruleId: iss.ruleId, severity: iss.severity, title: iss.title });
    seoIssuesByPath.set(p, list);
  }

  const topQueryStrings = (input.gscQueries || []).slice(0, 5).map((q) => q.query);
  const alerts: SeoGuardAlert[] = [];
  const seenPaths = new Set<string>();

  for (const gp of input.gscPages) {
    const pagePath = normalizeRoutePath(gp.page);
    if (seenPaths.has(pagePath)) continue;
    seenPaths.add(pagePath);

    const isTopRanked = gp.position <= 20 || gp.clicks >= 5 || gp.impressions >= 50;
    const isTopTen = gp.position <= 10;
    if (!isTopRanked) continue;

    const rum = rumMap.get(pagePath);
    const errs = errorsByPath.get(pagePath);
    const seoIssues = seoIssuesByPath.get(pagePath) || [];

    const reasons: string[] = [];
    let severity: SeoGuardSeverity | null = null;
    const escalate = (next: SeoGuardSeverity) => {
      const rank: Record<SeoGuardSeverity, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2 };
      if (!severity || rank[next] < rank[severity]) severity = next;
    };

    if (errs && errs.unresolved > 0) {
      reasons.push(
        `${errs.unresolved} unresolved runtime/5xx crash(es) on ranking path (${Array.from(errs.names).slice(0, 2).join(", ")})`
      );
      escalate(isTopTen ? "CRITICAL" : "HIGH");
    }

    if (seoIssues.some((i) => i.ruleId === "site_unreachable" || i.ruleId === "noindex_page")) {
      reasons.push(
        `Crawler blocker detected: ${seoIssues.map((i) => i.title).slice(0, 2).join(", ")}`
      );
      escalate("CRITICAL");
    } else if (seoIssues.length > 0) {
      reasons.push(`${seoIssues.length} technical SEO issue(s) flagged on crawl`);
      escalate("MEDIUM");
    }

    if (rum?.lcpP75 != null && rum.lcpP75 > 2500) {
      reasons.push(`LCP regressed to ${Math.round(rum.lcpP75)}ms p75 (> 2,500ms budget)`);
      escalate(isTopTen || rum.lcpP75 > 4000 ? "HIGH" : "MEDIUM");
    }
    if (rum?.inpP75 != null && rum.inpP75 > 200) {
      reasons.push(`INP degraded to ${Math.round(rum.inpP75)}ms p75 (> 200ms budget)`);
      escalate("MEDIUM");
    }
    if (rum?.clsP75 != null && rum.clsP75 > 0.1) {
      reasons.push(`CLS layout shift ${rum.clsP75.toFixed(3)} (> 0.10)`);
      escalate("MEDIUM");
    }

    if (!severity || reasons.length === 0) continue;

    alerts.push({
      id: `seo_guard:${pagePath}`,
      pagePath,
      severity,
      gscPosition: Number(gp.position.toFixed(1)),
      gscClicks: gp.clicks,
      gscImpressions: gp.impressions,
      topQueries: topQueryStrings.slice(0, 3),
      lcpP75: rum?.lcpP75 ?? null,
      inpP75: rum?.inpP75 ?? null,
      clsP75: rum?.clsP75 ?? null,
      crashCount: errs?.total || 0,
      unresolvedCrashCount: errs?.unresolved || 0,
      seoIssueCount: seoIssues.length,
      estimatedRevenueAtRiskCents: errs?.lostCents || 0,
      reasons,
      recommendedAction:
        errs && errs.unresolved > 0
          ? `Investigate & rollback release breaking ${pagePath} before Google recrawls.`
          : `Optimize LCP/hydration & remove crawl blockers on ${pagePath}.`,
    });
  }

  const order: Record<SeoGuardSeverity, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2 };
  alerts.sort((a, b) => order[a.severity] - order[b.severity] || b.gscClicks - a.gscClicks);

  return {
    checkedAt: new Date().toISOString(),
    pagesEvaluated: seenPaths.size,
    atRiskCount: alerts.length,
    criticalCount: alerts.filter((a) => a.severity === "CRITICAL").length,
    highCount: alerts.filter((a) => a.severity === "HIGH").length,
    alerts,
  };
}
