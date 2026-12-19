import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, gte, inArray } from "drizzle-orm";
import { client, db } from "@/db";
import {
  billingEvents,
  dailyMetrics,
  errorEvents,
  pageviews,
  userAcquisitions,
} from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { resolveProjectAccess } from "@/lib/security/rbac";
import { isPublicDemoProject, rejectDemoMutation } from "@/lib/security/demo-project";
import { decryptSecret } from "@/lib/security/crypto";
import { buildBotTrafficSummary } from "@/lib/analytics/bot-classify";
import type { RawWebVitalSample } from "@/lib/analytics/rum-vitals";
import { computeReleaseVitalsRevenueImpact } from "@/lib/analytics/release-vitals-revenue";
import {
  querySearchAnalytics,
  querySearchAnalyticsPages,
  refreshGoogleAccessToken,
  type GscPageRow,
  type GscRankRow,
} from "@/lib/seo/gsc/google";
import { loadSearchConsoleConnection, loadSearchConsoleRefreshToken } from "@/lib/seo/gsc/store";
import { getSeoAuditRun, listSeoAuditRuns } from "@/lib/seo/audit/runs";
import { ISSUE_RULES } from "@/lib/seo/audit/engine";
import { evaluateSeoCrashRankGuard } from "@/lib/seo/crash-rank-guard";
import { dispatchCrashAlerts, resolveDecryptedWebhookConfig } from "@/lib/alerts/webhook";
import { recordAuditEvent } from "@/lib/security/audit";
import { PUBLIC_APP_URL } from "@/lib/config/app-url";

export const dynamic = "force-dynamic";

function buildDemoAttributionResponse(projectId: string) {
  return {
    projectId,
    ingestProxyPath: "/ingest",
    botTraffic: {
      totalBotHits: 1842,
      aiCrawlerHits: 910,
      searchCrawlerHits: 782,
      automatedBotHits: 150,
      humanSessions: 14280,
      humanSharePct: 88.6,
      topBots: [
        { name: "GPTBot", kind: "ai_crawler", hits: 465 },
        { name: "Googlebot", kind: "search_crawler", hits: 540 },
        { name: "ClaudeBot", kind: "ai_crawler", hits: 312 },
        { name: "Bingbot", kind: "search_crawler", hits: 242 },
        { name: "PerplexityBot", kind: "ai_crawler", hits: 133 },
      ],
    },
    revenueAttribution: {
      windowDays: 30,
      releaseDiff: {
        latestRelease: "v2.4.1",
        baselineRelease: "v2.4.0",
        latestLcpP75: 3180,
        baselineLcpP75: 1740,
        lcpDeltaMs: 1440,
        latestInpP75: 235,
        baselineInpP75: 142,
        inpDeltaMs: 93,
        latestClsP75: 0.14,
        baselineClsP75: 0.04,
        clsDelta: 0.1,
        regressionDetected: true,
      },
      totalRevenueCents: 4820000,
      currency: "USD",
      estimatedDailyLostRevenueCents: 41800,
      routeImpact: [
        {
          route: "/pricing",
          sessions: 4120,
          conversions: 86,
          conversionRatePct: 2.1,
          revenueCents: 2150000,
          lcpP75: 3420,
          inpP75: 240,
          clsP75: 0.12,
          vitalRating: "needs_improvement",
          estimatedDailyLostRevenueCents: 24800,
        },
        {
          route: "/dashboard",
          sessions: 6200,
          conversions: 94,
          conversionRatePct: 1.5,
          revenueCents: 1840000,
          lcpP75: 1680,
          inpP75: 118,
          clsP75: 0.03,
          vitalRating: "good",
          estimatedDailyLostRevenueCents: 0,
        },
        {
          route: "/ossinsight-alternative",
          sessions: 2190,
          conversions: 34,
          conversionRatePct: 1.6,
          revenueCents: 830000,
          lcpP75: 2940,
          inpP75: 195,
          clsP75: 0.09,
          vitalRating: "needs_improvement",
          estimatedDailyLostRevenueCents: 17000,
        },
      ],
      attributionChain: [
        {
          source: "google",
          landingPath: "/pricing",
          topQuery: "sentry alternative open source",
          gscPosition: 4.2,
          gscClicks: 1340,
          lcpP75: 3420,
          sessions: 2410,
          conversions: 58,
          conversionRatePct: 2.4,
          revenueCents: 1680000,
          estimatedDailyLostRevenueCents: 24800,
        },
        {
          source: "google",
          landingPath: "/ossinsight-alternative",
          topQuery: "ossinsight alternative github analytics",
          gscPosition: 2.8,
          gscClicks: 980,
          lcpP75: 2940,
          sessions: 1480,
          conversions: 28,
          conversionRatePct: 1.9,
          revenueCents: 740000,
          estimatedDailyLostRevenueCents: 17000,
        },
        {
          source: "github",
          landingPath: "/docs",
          topQuery: null,
          gscPosition: null,
          gscClicks: 0,
          lcpP75: 1490,
          sessions: 3120,
          conversions: 46,
          conversionRatePct: 1.5,
          revenueCents: 1120000,
          estimatedDailyLostRevenueCents: 0,
        },
      ],
    },
    seoGuard: {
      checkedAt: new Date().toISOString(),
      pagesEvaluated: 3,
      atRiskCount: 2,
      criticalCount: 1,
      highCount: 1,
      alerts: [
        {
          id: "seo_guard:/pricing",
          pagePath: "/pricing",
          severity: "CRITICAL",
          gscPosition: 4.2,
          gscClicks: 1340,
          gscImpressions: 28400,
          topQueries: ["sentry alternative open source", "socket.dev alternative"],
          lcpP75: 3420,
          inpP75: 240,
          clsP75: 0.12,
          crashCount: 5,
          unresolvedCrashCount: 2,
          seoIssueCount: 0,
          estimatedRevenueAtRiskCents: 744000,
          reasons: [
            "2 unresolved runtime/5xx crash(es) on ranking path (CheckoutHydrationError)",
            "LCP regressed to 3420ms p75 (> 2,500ms budget)",
          ],
          recommendedAction: "Investigate & rollback release breaking /pricing before Google recrawls.",
        },
        {
          id: "seo_guard:/ossinsight-alternative",
          pagePath: "/ossinsight-alternative",
          severity: "HIGH",
          gscPosition: 2.8,
          gscClicks: 980,
          gscImpressions: 19200,
          topQueries: ["ossinsight alternative github analytics"],
          lcpP75: 2940,
          inpP75: 195,
          clsP75: 0.09,
          crashCount: 0,
          unresolvedCrashCount: 0,
          seoIssueCount: 1,
          estimatedRevenueAtRiskCents: 0,
          reasons: ["LCP regressed to 2940ms p75 (> 2,500ms budget)", "1 technical SEO issue(s) flagged on crawl"],
          recommendedAction: "Optimize LCP/hydration & remove crawl blockers on /ossinsight-alternative.",
        },
      ],
    },
  };
}

async function computeLiveAttribution(projectId: string, days: number) {
  const cutoffIso = new Date(Date.now() - days * 86400_000).toISOString();
  const cutoffDate = cutoffIso.slice(0, 10);

  const [pvRows, acqRows, billRows, metricRows, errRows, botHourlyRes, botEventsRes, gscConn, auditRuns] =
    await Promise.all([
      db
        .select({
          path: pageviews.path,
          appVersion: pageviews.appVersion,
          sessionId: pageviews.sessionId,
          eventName: pageviews.eventName,
          referrer: pageviews.referrer,
        })
        .from(pageviews)
        .where(and(eq(pageviews.projectId, projectId), gte(pageviews.createdAt, cutoffDate)))
        .limit(1500),
      db
        .select({
          userHash: userAcquisitions.userHash,
          source: userAcquisitions.source,
          medium: userAcquisitions.medium,
          referrer: userAcquisitions.referrer,
          landingPath: userAcquisitions.landingPath,
        })
        .from(userAcquisitions)
        .where(eq(userAcquisitions.projectId, projectId))
        .limit(1000),
      db
        .select({
          amountCents: billingEvents.amountCents,
          currency: billingEvents.currency,
          appUserHash: billingEvents.appUserHash,
        })
        .from(billingEvents)
        .where(
          and(
            eq(billingEvents.projectId, projectId),
            inArray(billingEvents.eventKind, ["subscription_payment", "one_time_payment"])
          )
        )
        .limit(1000),
      db
        .select({ value: dailyMetrics.value, metadataJson: dailyMetrics.metadataJson })
        .from(dailyMetrics)
        .where(and(eq(dailyMetrics.projectId, projectId), gte(dailyMetrics.date, cutoffDate)))
        .limit(1000),
      db
        .select({
          id: errorEvents.id,
          errorName: errorEvents.errorName,
          status: errorEvents.status,
          routePath: errorEvents.routePath,
          stackTrace: errorEvents.stackTrace,
          estimatedLostRevenueCents: errorEvents.estimatedLostRevenueCents,
        })
        .from(errorEvents)
        .where(eq(errorEvents.projectId, projectId))
        .orderBy(desc(errorEvents.createdAt))
        .limit(400),
      client
        .execute({
          sql: `SELECT source_type, SUM(hits) AS hits FROM metrics_hourly
            WHERE project_id = ? AND source_type IN ('ai_crawler', 'search_crawler', 'automated_bot')
              AND substr(hour_bucket, 1, 10) >= ?
            GROUP BY source_type`,
          args: [projectId, cutoffDate],
        })
        .catch(() => ({ rows: [] as Array<Record<string, unknown>> })),
      client
        .execute({
          sql: `SELECT name, json_extract(properties_json, '$.botKind') AS bot_kind, COUNT(*) AS cnt
            FROM unified_events
            WHERE project_id = ? AND kind = 'custom' AND name LIKE 'bot_crawl:%'
              AND substr(occurred_at, 1, 10) >= ?
            GROUP BY name, bot_kind ORDER BY cnt DESC LIMIT 12`,
          args: [projectId, cutoffDate],
        })
        .catch(() => ({ rows: [] as Array<Record<string, unknown>> })),
      loadSearchConsoleConnection(client, projectId).catch(() => null),
      listSeoAuditRuns(client, projectId, 3).catch(() => []),
    ]);

  const vitalSamples: RawWebVitalSample[] = [];
  for (const m of metricRows) {
    if (!m.metadataJson) continue;
    try {
      const meta = JSON.parse(m.metadataJson) as Record<string, unknown>;
      if (meta?.kind === "web_vital" && meta.vitalMetric) {
        const metric = String(meta.vitalMetric).toUpperCase();
        if (metric === "LCP" || metric === "INP" || metric === "CLS" || metric === "TTFB") {
          vitalSamples.push({
            metric,
            value: Number(meta.vitalValue ?? m.value),
            route: typeof meta.route === "string" ? meta.route : "/",
            country: typeof meta.country === "string" ? meta.country : "Global",
            browser: typeof meta.browser === "string" ? meta.browser : "other",
            release: typeof meta.release === "string" ? meta.release : "unreleased",
          });
        }
      }
    } catch {
      // ignore invalid JSON
    }
  }

  let gscQueries: GscRankRow[] = [];
  let gscPages: GscPageRow[] = [];
  if (gscConn?.siteUrl) {
    try {
      const sealed = await loadSearchConsoleRefreshToken(client, projectId);
      const refresh = sealed ? await decryptSecret(sealed) : null;
      const token = refresh ? await refreshGoogleAccessToken(refresh) : null;
      if (token) {
        const endMs = Date.now() - 2 * 86_400_000;
        const range = {
          startDate: new Date(endMs - 27 * 86_400_000).toISOString().slice(0, 10),
          endDate: new Date(endMs).toISOString().slice(0, 10),
        };
        const [qRes, pRes] = await Promise.all([
          querySearchAnalytics(token, gscConn.siteUrl, range).catch(() => ({ rows: [] as GscRankRow[] })),
          querySearchAnalyticsPages(token, gscConn.siteUrl, range).catch(() => [] as GscPageRow[]),
        ]);
        gscQueries = qRes.rows || [];
        gscPages = pRes || [];
      }
    } catch {
      // degrade gracefully without failing attribution report
    }
  }

  const latestDoneAudit = auditRuns.find((r) => r.status === "done");
  const auditDetail = latestDoneAudit
    ? await getSeoAuditRun(client, latestDoneAudit.id, projectId).catch(() => null)
    : null;
  const seoAuditIssues =
    auditDetail?.report?.issues?.map((i) => ({
      url: i.url,
      ruleId: i.code,
      severity: i.severity,
      title: ISSUE_RULES[i.code]?.title || i.code,
    })) || [];

  const revenueAttribution = computeReleaseVitalsRevenueImpact({
    windowDays: days,
    vitalSamples,
    pageviews: pvRows,
    acquisitions: acqRows,
    payments: billRows,
    gscPages,
    gscQueries,
  });

  const seoGuard = evaluateSeoCrashRankGuard({
    gscPages,
    gscQueries,
    rumByRoute: revenueAttribution.vitalsSummary.byRoute,
    errorRows: errRows,
    seoAuditIssues,
  });

  const uniqueSessions = new Set(pvRows.map((p) => p.sessionId).filter(Boolean)).size || pvRows.length;
  const botTraffic = buildBotTrafficSummary({
    humanSessions: uniqueSessions,
    hourlyBotRows: botHourlyRes.rows.map((r) => ({
      sourceType: String(r.source_type || ""),
      hits: Number(r.hits || 0),
    })),
    botCrawlEventRows: botEventsRes.rows.map((r) => ({
      name: String(r.name || ""),
      botKind: typeof r.bot_kind === "string" ? r.bot_kind : null,
      count: Number(r.cnt || 0),
    })),
  });

  return {
    projectId,
    ingestProxyPath: "/ingest",
    botTraffic,
    revenueAttribution,
    seoGuard,
  };
}

export async function GET(req: NextRequest) {
  try {
    const projectId = req.nextUrl.searchParams.get("projectId")?.trim() || "";
    const isDemo = req.nextUrl.searchParams.get("demo") === "1";
    const daysRaw = Number(req.nextUrl.searchParams.get("days") || 30);
    const days = Number.isFinite(daysRaw) ? Math.max(1, Math.min(90, Math.floor(daysRaw))) : 30;

    if (isDemo && (!projectId || isPublicDemoProject(projectId))) {
      return NextResponse.json(buildDemoAttributionResponse(projectId || "demo"));
    }

    if (!projectId) {
      return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
    }

    if (!isPublicDemoProject(projectId)) {
      const user = await getCurrentUser();
      if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      const access = await resolveProjectAccess(projectId, user);
      if (!access) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const report = await computeLiveAttribution(projectId, days);
    return NextResponse.json(report);
  } catch (err) {
    console.error("GET /api/v1/analytics/attribution error:", err);
    return NextResponse.json({ error: "Failed to build attribution report" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const projectId = typeof body?.projectId === "string" ? body.projectId.trim() : "";
    if (!projectId) {
      return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
    }
    const rejected = rejectDemoMutation(projectId);
    if (rejected) return rejected;

    const access = await resolveProjectAccess(projectId, user);
    if (!access || !access.canWrite) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const proj = access.project;
    const report = await computeLiveAttribution(proj.id, 30);

    let alertsDispatched = false;
    const topAlert = report.seoGuard.alerts.find(
      (a) => a.severity === "CRITICAL" || a.severity === "HIGH"
    );

    if (topAlert && body?.dispatchAlerts !== false) {
      const webhookCfg = await resolveDecryptedWebhookConfig(proj);
      await dispatchCrashAlerts(webhookCfg, {
        projectId: proj.id,
        projectName: proj.name,
        projectSlug: proj.slug,
        errorName: `SEOGuardRegression: ${topAlert.pagePath} (Rank #${topAlert.gscPosition ?? "?"})`,
        message: topAlert.reasons.join("; "),
        runtime: "web",
        environment: "production",
        dashboardUrl: `${PUBLIC_APP_URL}/dashboard/analytics?project=${encodeURIComponent(proj.slug)}`,
      }).catch(() => {});
      alertsDispatched = true;

      await recordAuditEvent({
        userId: user.id,
        actorUsername: user.githubUsername,
        organizationId: proj.organizationId,
        workspaceId: proj.workspaceId,
        projectId: proj.id,
        action: "seo_guard.alert_dispatched",
        resourceType: "seo_guard",
        resourceId: topAlert.pagePath,
        headers: req.headers,
        metadata: {
          severity: topAlert.severity,
          gscPosition: topAlert.gscPosition,
          lcpP75: topAlert.lcpP75,
          crashCount: topAlert.crashCount,
          reasons: topAlert.reasons,
        },
      });
    }

    return NextResponse.json({
      success: true,
      alertsDispatched,
      ...report,
    });
  } catch (err) {
    console.error("POST /api/v1/analytics/attribution error:", err);
    return NextResponse.json({ error: "Failed to run SEO Guard check" }, { status: 500 });
  }
}
