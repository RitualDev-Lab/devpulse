import { NextRequest, NextResponse } from "next/server";
import { db, client } from "@/db";
import { ensurePhase4Schema } from "@/db/ensure-phase4-schema";
import { projects, pageviews, dailyMetrics, metricsHourly } from "@/db/schema";
import { eq, or, sql } from "drizzle-orm";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { verifyScopedTelemetryApiKey } from "@/lib/security/api-keys";
import { scrubTelemetryText } from "@/lib/security/ingest-scrub";
import { buildVisitorId } from "@/lib/analytics/visitor";
import { getCurrentUser } from "@/lib/auth";
import { resolveProjectAccess } from "@/lib/security/rbac";
import { buildFunnelResults, parseFunnelSteps } from "@/lib/analytics/engagement";
import { corsJsonResponse, corsPreflightResponse } from "@/lib/security/cors";
import { enforceMonthlyEventQuota } from "@/lib/billing/meter";
import { extractTraceIdFromHeadersOrBody } from "@/lib/traces/traceparent";
import { validateUnifiedEvent } from "@/lib/events/contract";
import { insertUnifiedEvents } from "@/lib/events/store";
import { normalizeAttribution } from "@/lib/revenue/attribution";
import { isClickHouseScaleReadEnabled } from "@/db/enterprise-adapter";
import { readScaleDailyEngagement } from "@/lib/analytics/clickhouse-reads";
import { buildBotTrafficSummary, classifyUserAgent } from "@/lib/analytics/bot-classify";

export const dynamic = "force-dynamic";

export async function OPTIONS() {
  return corsPreflightResponse("GET, POST, OPTIONS");
}

function detectBrowser(userAgent: string): string {
  const ua = userAgent.toLowerCase();
  if (ua.includes("electron")) return "electron";
  if (ua.includes("tauri")) return "tauri";
  if (ua.includes("firefox")) return "firefox";
  if (ua.includes("edg")) return "edge";
  if (ua.includes("chrome")) return "chrome";
  if (ua.includes("safari")) return "safari";
  return "other";
}

function detectOs(userAgent: string, explicitOs?: string): string {
  if (explicitOs && explicitOs.trim()) return explicitOs.trim().slice(0, 40);
  const ua = userAgent.toLowerCase();
  if (ua.includes("windows")) return "Windows";
  if (ua.includes("mac os") || ua.includes("darwin")) return "macOS";
  if (ua.includes("android")) return "Android";
  if (ua.includes("iphone") || ua.includes("ipad") || ua.includes("ios")) return "iOS";
  if (ua.includes("linux")) return "Linux";
  return "Unknown";
}

export async function GET(req: NextRequest) {
  try {
    const apiKey = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();
    let projectId = req.nextUrl.searchParams.get("projectId")?.trim() || "";
    let organizationId = "default";
    if (apiKey) {
      const scoped = await verifyScopedTelemetryApiKey(apiKey, "read");
      if (!scoped.ok) {
        return NextResponse.json({ error: scoped.reason, code: scoped.code }, { status: scoped.status });
      }
      projectId = scoped.project.id;
      organizationId = scoped.project.organizationId || "default";
    } else {
      if (!projectId) return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
      const user = await getCurrentUser();
      if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      const access = await resolveProjectAccess(projectId, user);
      if (!access) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      organizationId = access.project.organizationId || "default";
    }

    const daysInput = Number(req.nextUrl.searchParams.get("days") || 30);
    const days = Number.isFinite(daysInput) ? Math.max(1, Math.min(90, Math.floor(daysInput))) : 30;
    const cutoff = new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);
    const events = parseFunnelSteps(req.nextUrl.searchParams.get("funnel"));
    const params: Array<string | number> = [];
    const ctes: string[] = [];
    const countQueries: string[] = [];

    for (let i = 0; i < events.length; i++) {
      const nameParam = `event_${i}`;
      const prior = `event_${i - 1}`;
      if (i === 0) {
        ctes.push(`${nameParam} AS (
          SELECT session_id, MIN(julianday(created_at)) AS step_at
          FROM pageviews WHERE project_id = ? AND date(created_at) >= ? AND event_name = ? AND session_id IS NOT NULL
          GROUP BY session_id
        )`);
      } else {
        ctes.push(`${nameParam} AS (
          SELECT e.session_id, MIN(julianday(e.created_at)) AS step_at
          FROM pageviews e JOIN ${prior} p ON p.session_id = e.session_id
          WHERE e.project_id = ? AND date(e.created_at) >= ? AND e.event_name = ? AND julianday(e.created_at) > p.step_at
          GROUP BY e.session_id
        )`);
      }
      params.push(projectId, cutoff, events[i]);
      countQueries.push(`(SELECT COUNT(*) FROM ${nameParam}) AS step_${i}`);
    }

    const [chEngagement, engagementRes, sessionTotalsRes, retentionRes, funnelRes, botHourlyRes, botEventsRes] =
      await Promise.all([
        isClickHouseScaleReadEnabled()
          ? readScaleDailyEngagement({ organizationId, projectId, cutoffDate: cutoff }).catch(() => null)
          : Promise.resolve(null),
        client.execute({
          sql: `SELECT date(created_at) AS date, COUNT(DISTINCT session_id) AS sessions, COUNT(*) AS events
            FROM pageviews WHERE project_id = ? AND date(created_at) >= ? AND session_id IS NOT NULL
            GROUP BY date(created_at) ORDER BY date ASC`,
          args: [projectId, cutoff],
        }),
        client.execute({
          sql: `SELECT COUNT(DISTINCT session_id) AS total_sessions FROM pageviews
            WHERE project_id = ? AND date(created_at) >= ? AND session_id IS NOT NULL`,
          args: [projectId, cutoff],
        }),
        client.execute({
          sql: `WITH cohort AS (
              SELECT visitor_id, MIN(date(created_at)) AS cohort_day
              FROM pageviews WHERE project_id = ? AND visitor_id IS NOT NULL
                AND date(created_at) >= date('now', '-37 days')
              GROUP BY visitor_id
            ), mature AS (
              SELECT visitor_id, cohort_day FROM cohort WHERE cohort_day <= date('now', '-7 days')
            ), retained AS (
              SELECT DISTINCT m.visitor_id FROM mature m JOIN pageviews p
                ON p.project_id = ? AND p.visitor_id = m.visitor_id
                AND date(p.created_at) > m.cohort_day
                AND date(p.created_at) <= date(m.cohort_day, '+7 days')
            )
            SELECT (SELECT COUNT(*) FROM mature) AS cohort_users,
              (SELECT COUNT(*) FROM retained) AS retained_users`,
          args: [projectId, projectId],
        }),
        events.length > 0
          ? client.execute({
              sql: `WITH ${ctes.join(", ")} SELECT ${countQueries.join(", ")}`,
              args: params,
            })
          : Promise.resolve({ rows: [] as Array<Record<string, unknown>> }),
        client
          .execute({
            sql: `SELECT source_type, SUM(hits) AS hits FROM metrics_hourly
              WHERE project_id = ? AND source_type IN ('ai_crawler', 'search_crawler', 'automated_bot')
                AND substr(hour_bucket, 1, 10) >= ?
              GROUP BY source_type`,
            args: [projectId, cutoff],
          })
          .catch(() => ({ rows: [] as Array<Record<string, unknown>> })),
        client
          .execute({
            sql: `SELECT name, json_extract(properties_json, '$.botKind') AS bot_kind, COUNT(*) AS cnt
              FROM unified_events
              WHERE project_id = ? AND kind = 'custom' AND name LIKE 'bot_crawl:%'
                AND substr(occurred_at, 1, 10) >= ?
              GROUP BY name, bot_kind ORDER BY cnt DESC LIMIT 12`,
            args: [projectId, cutoff],
          })
          .catch(() => ({ rows: [] as Array<Record<string, unknown>> })),
      ]);

    const totalSessions = Number(sessionTotalsRes.rows[0]?.total_sessions || 0);
    const botTraffic = buildBotTrafficSummary({
      humanSessions: totalSessions,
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

    const retention = (retentionRes.rows[0] || {}) as Record<string, unknown>;
    const cohortUsers = Number(retention.cohort_users || 0);
    const retainedUsers = Number(retention.retained_users || 0);
    const counts = events.map((_, index) => Number((funnelRes.rows[0] as Record<string, unknown> | undefined)?.[`step_${index}`] || 0));
    const sessionsByDay =
      chEngagement && chEngagement.length > 0
        ? chEngagement
        : engagementRes.rows.map((row) => ({
            date: String(row.date),
            sessions: Number(row.sessions || 0),
            events: Number(row.events || 0),
          }));

    return NextResponse.json({
      days,
      totalSessions,
      botTraffic,
      storageEngine: chEngagement && chEngagement.length > 0 ? "clickhouse" : "oltp",
      sessionsByDay,
      retention7d: {
        cohortUsers,
        retainedUsers,
        ratePercent: cohortUsers ? Number(((retainedUsers / cohortUsers) * 100).toFixed(1)) : null,
        note: "Uses privacy-preserving monthly visitor IDs; cross-month returns may be undercounted.",
      },
      funnel: buildFunnelResults(events, counts),
    });
  } catch (err) {
    console.error("Analytics report error:", err);
    return NextResponse.json({ error: "Failed to load analytics report" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req.headers);
    const userAgent = req.headers.get("user-agent") || "";

    // 1. Per-IP sharded Rate Limit (120 beacons/min) to stop spam/flood abuse without 1k RPS DO cap
    const rl = await checkRateLimit({
      key: `analytics:${ip}`,
      limit: 120,
      windowSeconds: 60,
      shards: 8,
      shardSeed: ip,
    });
    if (!rl.allowed) {
      return corsJsonResponse(
        { error: "Analytics rate limit exceeded", retryAfterSeconds: rl.retryAfterSeconds },
        429,
        { "Retry-After": String(rl.retryAfterSeconds) }
      );
    }

    let body: Record<string, unknown> = {};
    try {
      const rawText = await req.text();
      const parsed: unknown = rawText ? JSON.parse(rawText) : {};
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return corsJsonResponse({ error: "Invalid JSON" }, 400);
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return corsJsonResponse({ error: "Invalid JSON" }, 400);
    }

    const sourceType = ["web", "app", "desktop", "cli"].includes(String(body.sourceType || body.source_type))
      ? String(body.sourceType || body.source_type)
      : "web";

    const uaClass = sourceType === "web" ? classifyUserAgent(userAgent) : { kind: "human" as const, botName: null };

    // Prefer dedicated frontend read-only `writeKey` (`dp_pub_*`), with slug/id/legacy apiKey compat
    const projectIdentifier =
      body.writeKey || body.publicWriteKey || body.project || body.projectId || body.apiKey;
    if (!projectIdentifier) {
      return corsJsonResponse({ error: "Missing writeKey or project identifier" }, 400);
    }

    const idStr = String(projectIdentifier).trim();
    const [project] = await db
      .select({ id: projects.id, userId: projects.userId, workspaceId: projects.workspaceId })
      .from(projects)
      .where(
        or(
          eq(projects.publicWriteKey, idStr),
          eq(projects.id, idStr),
          eq(projects.slug, idStr),
          eq(projects.telemetryApiKey, idStr)
        )
      )
      .limit(1);

    if (!project) {
      return corsJsonResponse({ error: "Project not found" }, 404);
    }

    // 2. Separate AI crawlers (GPTBot, ClaudeBot) & search bots cleanly without polluting human funnels
    if (uaClass.kind !== "human") {
      const botNowIso = new Date().toISOString();
      const botHourBucket = botNowIso.slice(0, 13);
      const botHourlyId = `mh_${project.id}_${botHourBucket}_${uaClass.kind}`;
      const botPath = String(body.path || "/").slice(0, 255);
      await ensurePhase4Schema().catch(() => {});
      await db
        .insert(metricsHourly)
        .values({
          id: botHourlyId,
          projectId: project.id,
          hourBucket: botHourBucket,
          sourceType: uaClass.kind,
          hits: 1,
          updatedAt: botNowIso,
        })
        .onConflictDoUpdate({
          target: metricsHourly.id,
          set: {
            hits: sql`${metricsHourly.hits} + 1`,
            updatedAt: botNowIso,
          },
        })
        .catch(() => {});

      const botUnified = validateUnifiedEvent({
        id: `bot_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        kind: "custom",
        name: `bot_crawl:${uaClass.botName || uaClass.kind}`,
        occurredAt: botNowIso,
        path: botPath,
        properties: {
          botKind: uaClass.kind,
          botName: uaClass.botName || uaClass.kind,
        },
      });
      if (botUnified.ok) {
        await insertUnifiedEvents(client, project.id, [botUnified.event]).catch(() => {});
      }

      return corsJsonResponse(
        {
          success: true,
          accepted: false,
          filtered: uaClass.kind,
          botName: uaClass.botName,
        },
        202
      );
    }

    const quota = await enforceMonthlyEventQuota({
      projectId: project.id,
      userId: project.userId,
      workspaceId: project.workspaceId,
      units: 1,
    });
    if (!quota.allowed) {
      return corsJsonResponse(
        {
          error: quota.error || "Monthly event envelope exceeded",
          code: quota.code || "PLAN_EVENT_ENVELOPE_EXCEEDED",
        },
        429
      );
    }

    const path = String(body.path || body.screen || "/").slice(0, 255);
    const rawReferrer = String(body.referrer || "direct").slice(0, 255);
    const referrer = rawReferrer.replace(/^https?:\/\//i, "").replace(/\/.*$/, "") || "direct";
    const device = body.device === "mobile" || body.device === "tablet" ? body.device : "desktop";
    const eventName = String(body.eventName || body.event_name || "pageview").slice(0, 64);
    const appVersion =
      body.appVersion || body.app_version || body.version
        ? String(body.appVersion || body.app_version || body.version).slice(0, 40)
        : null;

    const country = req.headers.get("cf-ipcountry") || "Global";
    const browser = detectBrowser(userAgent);
    const os = detectOs(userAgent, typeof body.os === "string" ? body.os : undefined);

    const hitId = `pv_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const rawSessionId = typeof body.sessionId === "string" ? body.sessionId.trim().slice(0, 160) : "";
    const sessionId = rawSessionId
      ? Array.from(
          new Uint8Array(
            await crypto.subtle.digest(
              "SHA-256",
              new TextEncoder().encode(`${project.id}|${rawSessionId}`)
            )
          )
        ).map((b) => b.toString(16).padStart(2, "0")).join("")
      : null;
    const visitorId = await buildVisitorId({
      secret: process.env.ANALYTICS_HASH_SECRET || "",
      projectId: project.id,
      ip,
      userAgent,
      now: new Date(),
    });

    const rawMetricName = body.metricName || body.metric_name;
    const rawMetricValue = body.metricValue ?? body.metric_value;
    const hasCustomMetric =
      typeof rawMetricName === "string" &&
      rawMetricName.trim().length > 0 &&
      typeof rawMetricValue === "number" &&
      Number.isFinite(rawMetricValue);

    const finalEventName = hasCustomMetric
      ? `metric:${rawMetricName.trim().slice(0, 56)}`
      : eventName;
    const finalPath = hasCustomMetric ? String(rawMetricValue) : path;
    const nowIso = new Date().toISOString();
    const todayStr = nowIso.slice(0, 10);
    const hourBucket = nowIso.slice(0, 13); // YYYY-MM-DDTHH
    const hourlyId = `mh_${project.id}_${hourBucket}_${sourceType}`;
    const traceId = extractTraceIdFromHeadersOrBody(req.headers, body);
    await ensurePhase4Schema();

    await db.batch([
      db.insert(pageviews).values({
        id: hitId,
        projectId: project.id,
        path: scrubTelemetryText(finalPath),
        referrer,
        country,
        device,
        browser,
        sourceType,
        eventName: finalEventName,
        os,
        appVersion,
        visitorId,
        sessionId,
        traceId,
        createdAt: nowIso.replace("T", " ").slice(0, 19),
      }),
      db
        .insert(metricsHourly)
        .values({
          id: hourlyId,
          projectId: project.id,
          hourBucket,
          sourceType,
          hits: 1,
          updatedAt: nowIso,
        })
        .onConflictDoUpdate({
          target: metricsHourly.id,
          set: {
            hits: sql`${metricsHourly.hits} + 1`,
            updatedAt: nowIso,
          },
        }),
    ]);

    // Dual-write to the unified data plane. The legacy write above still feeds existing dashboards.
    // The quota above already counted this beacon, so no second quota check here.
    // UTM from the tracker lands in unified properties only (no new pageviews column).
    const utm = normalizeAttribution(body.utm);
    const unified = validateUnifiedEvent({
      id: hitId,
      kind: hasCustomMetric ? "custom" : "pageview",
      name: finalEventName,
      occurredAt: nowIso,
      visitorId: visitorId ?? undefined,
      path,
      release: appVersion || undefined,
      properties: {
        referrer,
        device,
        browser,
        sourceType,
        ...(utm.source ? { utm_source: utm.source } : {}),
        ...(utm.medium ? { utm_medium: utm.medium } : {}),
        ...(utm.campaign ? { utm_campaign: utm.campaign } : {}),
        ...(hasCustomMetric ? { value: rawMetricValue as number } : {}),
      },
    });
    if (unified.ok) {
      try {
        await insertUnifiedEvents(client, project.id, [unified.event]);
      } catch (err) {
        console.error("unified_events dual-write failed", err);
      }
    } else {
      console.warn("unified_events dual-write skipped", unified.error);
    }

    if (hasCustomMetric) {
      const normalizedVitalMatch = rawMetricName.trim().toUpperCase().match(/^(?:WEB_VITAL_)?(LCP|INP|CLS|TTFB)$/);
      const props = (body.properties && typeof body.properties === "object" ? body.properties : {}) as Record<string, unknown>;
      const vitalMetric = normalizedVitalMatch?.[1] || (typeof props.metric === "string" && ["LCP", "INP", "CLS", "TTFB"].includes(props.metric.toUpperCase()) ? props.metric.toUpperCase() : null);
      const metricId = `dm_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
      await db.insert(dailyMetrics).values({
        id: metricId,
        projectId: project.id,
        source: "web",
        metricType: "pageviews",
        date: todayStr,
        value: Math.round(rawMetricValue),
        metadataJson: JSON.stringify({
          kind: vitalMetric ? "web_vital" : "custom_metric",
          ...(vitalMetric
            ? {
                vitalMetric,
                vitalValue: rawMetricValue,
                route: typeof props.path === "string" ? props.path : path,
                country,
                browser,
                release: appVersion || "unreleased",
              }
            : {}),
          metricName: rawMetricName.trim().slice(0, 64),
          metricValue: rawMetricValue,
          properties: body.properties || null,
          sourceType,
          os,
        }),
      });
    } else if (finalEventName === "pageview") {
      // Atomic SQL daily rollup counter so daily traffic aggregates without raw row scans
      const rollupId = `met_web_${project.id}_${todayStr}`;
      await db
        .insert(dailyMetrics)
        .values({
          id: rollupId,
          projectId: project.id,
          source: "web",
          metricType: "pageviews",
          date: todayStr,
          value: 1,
        })
        .onConflictDoUpdate({
          target: dailyMetrics.id,
          set: { value: sql`${dailyMetrics.value} + 1` },
        })
        .catch(() => {});
    }

    return corsJsonResponse(
      {
        success: true,
        hitId,
        ...(hasCustomMetric ? { metricName: rawMetricName.trim(), metricValue: rawMetricValue } : {}),
      },
      201
    );
  } catch (err) {
    console.error("Analytics ingest error:", err);
    return corsJsonResponse({ error: "Internal Server Error" }, 500);
  }
}
