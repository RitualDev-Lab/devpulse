import {
  aggregateWebVitals,
  rateWebVital,
  type RawWebVitalSample,
  type RumWebVitalsSummary,
  type VitalRating,
} from "@/lib/analytics/rum-vitals";
import type { GscPageRow, GscRankRow } from "@/lib/seo/gsc/google";

export interface ReleaseVitalsDiff {
  latestRelease: string | null;
  baselineRelease: string | null;
  latestLcpP75: number | null;
  baselineLcpP75: number | null;
  lcpDeltaMs: number | null;
  latestInpP75: number | null;
  baselineInpP75: number | null;
  inpDeltaMs: number | null;
  latestClsP75: number | null;
  baselineClsP75: number | null;
  clsDelta: number | null;
  regressionDetected: boolean;
}

export interface RouteRevenueImpactRow {
  route: string;
  sessions: number;
  conversions: number;
  conversionRatePct: number;
  revenueCents: number;
  lcpP75: number | null;
  inpP75: number | null;
  clsP75: number | null;
  vitalRating: VitalRating | "unknown";
  estimatedDailyLostRevenueCents: number;
}

export interface SearchToRevenueChainRow {
  source: string;
  landingPath: string;
  topQuery: string | null;
  gscPosition: number | null;
  gscClicks: number;
  lcpP75: number | null;
  sessions: number;
  conversions: number;
  conversionRatePct: number;
  revenueCents: number;
  estimatedDailyLostRevenueCents: number;
}

export interface ReleaseVitalsRevenueReport {
  windowDays: number;
  vitalsSummary: RumWebVitalsSummary;
  releaseDiff: ReleaseVitalsDiff;
  totalRevenueCents: number;
  currency: string;
  estimatedDailyLostRevenueCents: number;
  routeImpact: RouteRevenueImpactRow[];
  attributionChain: SearchToRevenueChainRow[];
}

export function normalizeRoutePath(raw?: string | null): string {
  const s = (raw || "/").trim();
  if (!s) return "/";
  try {
    if (s.startsWith("http://") || s.startsWith("https://")) {
      return new URL(s).pathname || "/";
    }
  } catch {
    // keep raw fallback
  }
  const qIdx = s.indexOf("?");
  const noQuery = qIdx >= 0 ? s.slice(0, qIdx) : s;
  const normalized = noQuery.startsWith("/") ? noQuery : `/${noQuery}`;
  return normalized.length > 1 && normalized.endsWith("/") ? normalized.slice(0, -1) : normalized;
}

function isConversionEventName(eventName: string): boolean {
  const lower = eventName.toLowerCase();
  return (
    lower.includes("checkout") ||
    lower.includes("purchase") ||
    lower.includes("subscribe") ||
    lower.includes("signup") ||
    lower.includes("upgrade") ||
    lower.includes("paid")
  );
}

export function computeReleaseVitalsRevenueImpact(input: {
  windowDays?: number;
  vitalSamples: RawWebVitalSample[];
  pageviews: Array<{
    path: string;
    appVersion?: string | null;
    sessionId?: string | null;
    eventName?: string | null;
    referrer?: string | null;
  }>;
  acquisitions: Array<{
    userHash: string;
    source?: string | null;
    medium?: string | null;
    referrer?: string | null;
    landingPath?: string | null;
  }>;
  payments: Array<{
    amountCents: number;
    currency?: string | null;
    appUserHash?: string | null;
  }>;
  gscPages?: GscPageRow[];
  gscQueries?: GscRankRow[];
}): ReleaseVitalsRevenueReport {
  const windowDays = Math.max(1, input.windowDays ?? 30);
  const vitalsSummary = aggregateWebVitals(input.vitalSamples);

  // 1. Release-over-release Web Vitals diff
  const byRelease = vitalsSummary.byRelease.filter((r) => r.key && r.key !== "unreleased");
  const latestRel = byRelease[0] || vitalsSummary.byRelease[0] || null;
  const baselineRel = byRelease[1] || vitalsSummary.byRelease[1] || null;

  const lcpDeltaMs =
    latestRel?.lcpP75 != null && baselineRel?.lcpP75 != null
      ? Math.round(latestRel.lcpP75 - baselineRel.lcpP75)
      : null;
  const inpDeltaMs =
    latestRel?.inpP75 != null && baselineRel?.inpP75 != null
      ? Math.round(latestRel.inpP75 - baselineRel.inpP75)
      : null;
  const clsDelta =
    latestRel?.clsP75 != null && baselineRel?.clsP75 != null
      ? Math.round((latestRel.clsP75 - baselineRel.clsP75) * 1000) / 1000
      : null;

  const regressionDetected = Boolean(
    (lcpDeltaMs !== null && lcpDeltaMs >= 400) ||
      (inpDeltaMs !== null && inpDeltaMs >= 60) ||
      (latestRel?.lcpP75 != null &&
        latestRel.lcpP75 > 2500 &&
        (baselineRel?.lcpP75 == null || baselineRel.lcpP75 <= 2500))
  );

  const releaseDiff: ReleaseVitalsDiff = {
    latestRelease: latestRel?.key ?? null,
    baselineRelease: baselineRel?.key ?? null,
    latestLcpP75: latestRel?.lcpP75 ?? null,
    baselineLcpP75: baselineRel?.lcpP75 ?? null,
    lcpDeltaMs,
    latestInpP75: latestRel?.inpP75 ?? null,
    baselineInpP75: baselineRel?.inpP75 ?? null,
    inpDeltaMs,
    latestClsP75: latestRel?.clsP75 ?? null,
    baselineClsP75: baselineRel?.clsP75 ?? null,
    clsDelta,
    regressionDetected,
  };

  // 2. Map acquisitions & billing revenue to landing routes and sources
  const acqByHash = new Map<string, { source: string; landingPath: string }>();
  for (const a of input.acquisitions) {
    acqByHash.set(a.userHash, {
      source: a.source || a.referrer || "direct",
      landingPath: normalizeRoutePath(a.landingPath || "/"),
    });
  }

  let totalRevenueCents = 0;
  let primaryCurrency = "USD";
  const revByRoute = new Map<string, { cents: number; paidCount: number }>();
  const revBySourceLanding = new Map<string, { cents: number; paidCount: number }>();

  for (const p of input.payments) {
    const amt = Math.max(0, Math.round(Number(p.amountCents || 0)));
    if (amt <= 0) continue;
    totalRevenueCents += amt;
    if (p.currency) primaryCurrency = p.currency.toUpperCase();

    const acq = p.appUserHash ? acqByHash.get(p.appUserHash) : undefined;
    const landing = acq?.landingPath || "/";
    const source = acq?.source || "direct";

    const curR = revByRoute.get(landing) || { cents: 0, paidCount: 0 };
    curR.cents += amt;
    curR.paidCount++;
    revByRoute.set(landing, curR);

    const slKey = `${source}|${landing}`;
    const curSl = revBySourceLanding.get(slKey) || { cents: 0, paidCount: 0 };
    curSl.cents += amt;
    curSl.paidCount++;
    revBySourceLanding.set(slKey, curSl);
  }

  // 3. Aggregate human sessions & funnel conversions by route
  const sessionsByRoute = new Map<string, Set<string>>();
  const convSessionsByRoute = new Map<string, Set<string>>();
  const sessionsBySourceLanding = new Map<string, Set<string>>();
  const convBySourceLanding = new Map<string, Set<string>>();

  let idxCounter = 0;
  for (const pv of input.pageviews) {
    const route = normalizeRoutePath(pv.path);
    const sid = pv.sessionId || `anon_${idxCounter++}`;
    const source = pv.referrer || "direct";

    if (!sessionsByRoute.has(route)) sessionsByRoute.set(route, new Set());
    sessionsByRoute.get(route)!.add(sid);

    const slKey = `${source}|${route}`;
    if (!sessionsBySourceLanding.has(slKey)) sessionsBySourceLanding.set(slKey, new Set());
    sessionsBySourceLanding.get(slKey)!.add(sid);

    if (pv.eventName && isConversionEventName(pv.eventName)) {
      if (!convSessionsByRoute.has(route)) convSessionsByRoute.set(route, new Set());
      convSessionsByRoute.get(route)!.add(sid);
      if (!convBySourceLanding.has(slKey)) convBySourceLanding.set(slKey, new Set());
      convBySourceLanding.get(slKey)!.add(sid);
    }
  }

  const totalSessionsAll = Array.from(sessionsByRoute.values()).reduce((acc, s) => acc + s.size, 0);
  const vitalsByRouteMap = new Map(
    vitalsSummary.byRoute.map((r) => [normalizeRoutePath(r.key), r])
  );

  // Baseline revenue per session from healthy routes (fallback to site-wide ARPU/session)
  let healthySessions = 0;
  let healthyRevenueCents = 0;
  for (const [route, sess] of sessionsByRoute.entries()) {
    const vr = vitalsByRouteMap.get(route);
    const rating = vr?.lcpP75 != null ? rateWebVital("LCP", vr.lcpP75) : "good";
    if (rating === "good") {
      healthySessions += sess.size;
      healthyRevenueCents += revByRoute.get(route)?.cents || 0;
    }
  }
  const fallbackArpuCents =
    healthySessions > 0 && healthyRevenueCents > 0
      ? healthyRevenueCents / healthySessions
      : totalSessionsAll > 0 && totalRevenueCents > 0
      ? totalRevenueCents / totalSessionsAll
      : 0;

  const allRoutes = new Set<string>([
    ...sessionsByRoute.keys(),
    ...vitalsByRouteMap.keys(),
    ...revByRoute.keys(),
  ]);

  const routeImpact: RouteRevenueImpactRow[] = [];
  let totalDailyLostCents = 0;

  for (const route of allRoutes) {
    const sessCount = sessionsByRoute.get(route)?.size || 0;
    const revInfo = revByRoute.get(route);
    const conversions = Math.max(convSessionsByRoute.get(route)?.size || 0, revInfo?.paidCount || 0);
    const revCents = revInfo?.cents || 0;
    const vr = vitalsByRouteMap.get(route);
    const lcp = vr?.lcpP75 ?? null;
    const inp = vr?.inpP75 ?? null;
    const cls = vr?.clsP75 ?? null;
    const vitalRating: VitalRating | "unknown" =
      lcp != null
        ? rateWebVital("LCP", lcp)
        : inp != null
        ? rateWebVital("INP", inp)
        : cls != null
        ? rateWebVital("CLS", cls)
        : "unknown";

    let dailyLostCents = 0;
    if (vitalRating === "needs_improvement" || vitalRating === "poor") {
      const lcpPenalty = lcp != null && lcp > 2500 ? ((lcp - 2500) / 2500) * 0.25 : 0;
      const inpPenalty = inp != null && inp > 200 ? ((inp - 200) / 300) * 0.15 : 0;
      const penaltyRatio = Math.min(0.45, Math.max(0.05, lcpPenalty + inpPenalty));
      const dailyBaselineRevCents =
        revCents > 0
          ? revCents / windowDays
          : (Math.max(1, sessCount) * fallbackArpuCents) / windowDays;
      dailyLostCents = Math.round(dailyBaselineRevCents * penaltyRatio);
    }

    totalDailyLostCents += dailyLostCents;
    routeImpact.push({
      route,
      sessions: sessCount,
      conversions,
      conversionRatePct: sessCount > 0 ? Number(((conversions / sessCount) * 100).toFixed(1)) : 0,
      revenueCents: revCents,
      lcpP75: lcp,
      inpP75: inp,
      clsP75: cls,
      vitalRating,
      estimatedDailyLostRevenueCents: dailyLostCents,
    });
  }

  routeImpact.sort(
    (a, b) =>
      b.estimatedDailyLostRevenueCents - a.estimatedDailyLostRevenueCents ||
      b.revenueCents - a.revenueCents ||
      b.sessions - a.sessions
  );

  // 4. Build unified Query -> Landing Page -> Vitals -> Funnel -> Revenue chain
  const gscPageByPath = new Map<string, GscPageRow>();
  for (const gp of input.gscPages || []) {
    const norm = normalizeRoutePath(gp.page);
    if (!gscPageByPath.has(norm)) gscPageByPath.set(norm, gp);
  }
  const topQueryText = input.gscQueries?.[0]?.query || null;
  const routeImpactMap = new Map(routeImpact.map((r) => [r.route, r]));

  const chainKeys = new Set<string>([
    ...revBySourceLanding.keys(),
    ...sessionsBySourceLanding.keys(),
    ...Array.from(gscPageByPath.keys()).map((p) => `google|${p}`),
  ]);

  const attributionChain: SearchToRevenueChainRow[] = [];
  for (const slKey of chainKeys) {
    const [source, landingPath] = slKey.split("|");
    const sess = sessionsBySourceLanding.get(slKey)?.size || 0;
    const revSl = revBySourceLanding.get(slKey);
    const conv = Math.max(convBySourceLanding.get(slKey)?.size || 0, revSl?.paidCount || 0);
    const gscPage = gscPageByPath.get(landingPath);
    const ri = routeImpactMap.get(landingPath);
    if (sess === 0 && (revSl?.cents || 0) === 0 && !gscPage) continue;

    attributionChain.push({
      source,
      landingPath,
      topQuery: source.includes("google") || gscPage ? topQueryText : null,
      gscPosition: gscPage ? Number(gscPage.position.toFixed(1)) : null,
      gscClicks: gscPage?.clicks || 0,
      lcpP75: ri?.lcpP75 ?? null,
      sessions: sess || ri?.sessions || 0,
      conversions: conv,
      conversionRatePct: sess > 0 ? Number(((conv / sess) * 100).toFixed(1)) : 0,
      revenueCents: revSl?.cents || 0,
      estimatedDailyLostRevenueCents: ri?.estimatedDailyLostRevenueCents || 0,
    });
  }

  attributionChain.sort(
    (a, b) => b.revenueCents - a.revenueCents || b.gscClicks - a.gscClicks || b.sessions - a.sessions
  );

  return {
    windowDays,
    vitalsSummary,
    releaseDiff,
    totalRevenueCents,
    currency: primaryCurrency,
    estimatedDailyLostRevenueCents: totalDailyLostCents,
    routeImpact: routeImpact.slice(0, 20),
    attributionChain: attributionChain.slice(0, 20),
  };
}
