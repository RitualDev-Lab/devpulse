export interface RetentionCohortRow {
  cohortDate: string;
  users: number;
  offsets: Array<{ dayOffset: number; retained: number; pct: number }>;
}

export interface BehavioralCohortSummary {
  id: string;
  name: string;
  description: string;
  userCount: number;
  sharePct: number;
  sqlTemplate: string;
}

export interface RetentionCohortReport {
  dayOffsets: number[];
  retentionMatrix: RetentionCohortRow[];
  behavioralCohorts: BehavioralCohortSummary[];
}

export const RETENTION_DAY_OFFSETS = [0, 1, 3, 7, 14, 30] as const;

export function buildExplorerSqlTemplates(projectId: string): Array<{
  id: string;
  label: string;
  description: string;
  sql: string;
}> {
  const pid = projectId.replace(/[^a-zA-Z0-9_-]/g, "") || "demo";
  return [
    {
      id: "retention_daily",
      label: "N-Day Retention Cohort Activity",
      description: "Groups distinct visitors per day for retention matrix computation.",
      sql: `SELECT substr(created_at, 1, 10) AS day, visitor_id, COUNT(*) AS events\nFROM pageviews\nWHERE project_id = '${pid}' AND visitor_id IS NOT NULL\nGROUP BY day, visitor_id\nORDER BY day DESC\nLIMIT 100`,
    },
    {
      id: "power_users",
      label: "Behavioral Cohort: Power Users",
      description: "Finds visitors with highest engagement and distinct routes.",
      sql: `SELECT visitor_id, COUNT(*) AS total_events, COUNT(DISTINCT path) AS unique_paths\nFROM pageviews\nWHERE project_id = '${pid}' AND visitor_id IS NOT NULL\nGROUP BY visitor_id\nORDER BY total_events DESC\nLIMIT 25`,
    },
    {
      id: "revenue_events",
      label: "Unified Revenue Events",
      description: "Queries revenue conversions from unified_events.",
      sql: `SELECT substr(occurred_at, 1, 10) AS day, name, currency, SUM(amount_minor) AS total_minor, COUNT(*) AS orders\nFROM unified_events\nWHERE project_id = '${pid}' AND kind = 'revenue'\nGROUP BY day, name, currency\nORDER BY day DESC\nLIMIT 30`,
    },
    {
      id: "slow_spans",
      label: "Slowest OTLP Spans",
      description: "Inspects slowest distributed trace spans by service.",
      sql: `SELECT service_name, span_name, ROUND(AVG(duration_ms), 1) AS avg_ms, MAX(duration_ms) AS max_ms, COUNT(*) AS spans\nFROM otel_spans\nWHERE project_id = '${pid}'\nGROUP BY service_name, span_name\nORDER BY max_ms DESC\nLIMIT 25`,
    },
  ];
}

/**
 * Computes an N-day cohort retention matrix (D0, D1, D3, D7, D14, D30) from visitor-day observations.
 */
export function computeRetentionMatrix(
  observations: Array<{ visitorId: string; date: string }>,
  offsets: readonly number[] = RETENTION_DAY_OFFSETS,
): RetentionCohortRow[] {
  const daysByVisitor = new Map<string, Set<string>>();
  for (const obs of observations) {
    if (!obs.visitorId || !obs.date) continue;
    const d = obs.date.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
    const set = daysByVisitor.get(obs.visitorId) ?? new Set<string>();
    set.add(d);
    daysByVisitor.set(obs.visitorId, set);
  }

  const cohorts = new Map<string, Set<string>>();
  const firstDayByVisitor = new Map<string, string>();
  for (const [visitorId, dates] of daysByVisitor.entries()) {
    const sorted = Array.from(dates).sort();
    const firstDay = sorted[0];
    firstDayByVisitor.set(visitorId, firstDay);
    const members = cohorts.get(firstDay) ?? new Set<string>();
    members.add(visitorId);
    cohorts.set(firstDay, members);
  }

  const cohortDates = Array.from(cohorts.keys()).sort().slice(-10);
  const addDays = (isoDate: string, delta: number) => {
    const ms = Date.parse(`${isoDate}T00:00:00Z`) + delta * 86_400_000;
    return new Date(ms).toISOString().slice(0, 10);
  };

  return cohortDates.map((cohortDate) => {
    const members = cohorts.get(cohortDate)!;
    const total = members.size;
    return {
      cohortDate,
      users: total,
      offsets: offsets.map((dayOffset) => {
        if (dayOffset === 0) {
          return { dayOffset, retained: total, pct: total > 0 ? 100 : 0 };
        }
        const targetDate = addDays(cohortDate, dayOffset);
        let retained = 0;
        for (const visitorId of members) {
          if (daysByVisitor.get(visitorId)?.has(targetDate)) {
            retained++;
          }
        }
        return {
          dayOffset,
          retained,
          pct: total > 0 ? Number(((retained / total) * 100).toFixed(1)) : 0,
        };
      }),
    };
  });
}

/**
 * Segments visitors into behavioral cohorts (Power Users, Checkout Converters, Returning Visitors, Crash-Impacted).
 */
export function buildBehavioralCohortSummary(params: {
  projectId: string;
  pageviews: Array<{ visitorId: string; path: string; date: string }>;
  crashAffectedUsers?: number;
}): BehavioralCohortSummary[] {
  const pid = params.projectId.replace(/[^a-zA-Z0-9_-]/g, "") || "demo";
  const byVisitor = new Map<string, { events: number; dates: Set<string>; hitCheckout: boolean }>();

  for (const pv of params.pageviews) {
    if (!pv.visitorId) continue;
    const cur = byVisitor.get(pv.visitorId) ?? { events: 0, dates: new Set<string>(), hitCheckout: false };
    cur.events += 1;
    if (pv.date) cur.dates.add(pv.date.slice(0, 10));
    if (/checkout|pricing|billing|upgrade/i.test(pv.path)) cur.hitCheckout = true;
    byVisitor.set(pv.visitorId, cur);
  }

  const totalVisitors = Math.max(1, byVisitor.size);
  let powerUsers = 0;
  let returningUsers = 0;
  let checkoutUsers = 0;
  for (const info of byVisitor.values()) {
    if (info.events >= 5) powerUsers++;
    if (info.dates.size >= 2) returningUsers++;
    if (info.hitCheckout) checkoutUsers++;
  }

  const pct = (n: number) => (byVisitor.size === 0 ? 0 : Number(((n / totalVisitors) * 100).toFixed(1)));
  const crashImpacted = Math.max(0, params.crashAffectedUsers ?? 0);

  return [
    {
      id: "power_users",
      name: "Power Users (5+ Events)",
      description: "Visitors triggering 5 or more telemetry interactions in the active window.",
      userCount: powerUsers,
      sharePct: pct(powerUsers),
      sqlTemplate: `SELECT visitor_id, COUNT(*) AS hits FROM pageviews WHERE project_id = '${pid}' AND visitor_id IS NOT NULL GROUP BY visitor_id ORDER BY hits DESC LIMIT 25`,
    },
    {
      id: "returning_visitors",
      name: "Multi-Day Returning",
      description: "Distinct users active across 2+ separate UTC calendar days.",
      userCount: returningUsers,
      sharePct: pct(returningUsers),
      sqlTemplate: `SELECT visitor_id, COUNT(DISTINCT substr(created_at, 1, 10)) AS active_days FROM pageviews WHERE project_id = '${pid}' AND visitor_id IS NOT NULL GROUP BY visitor_id ORDER BY active_days DESC LIMIT 25`,
    },
    {
      id: "checkout_intent",
      name: "High-Intent Checkout / Pricing",
      description: "Users reaching /pricing, /checkout, or /billing funnel stages.",
      userCount: checkoutUsers,
      sharePct: pct(checkoutUsers),
      sqlTemplate: `SELECT path, COUNT(DISTINCT visitor_id) AS visitors FROM pageviews WHERE project_id = '${pid}' AND path LIKE '%checkout%' GROUP BY path LIMIT 25`,
    },
    {
      id: "crash_impacted",
      name: "Crash-Impacted Sessions",
      description: "Estimated users encountering unresolved runtime errors.",
      userCount: crashImpacted,
      sharePct: pct(Math.min(totalVisitors, crashImpacted)),
      sqlTemplate: `SELECT error_name, route_path, SUM(affected_users_count) AS impacted FROM error_events WHERE project_id = '${pid}' GROUP BY error_name, route_path ORDER BY impacted DESC LIMIT 25`,
    },
  ];
}

export function buildDemoRetentionCohortReport(projectId = "demo", nowMs = Date.now()): RetentionCohortReport {
  const dayIso = (daysAgo: number) => new Date(nowMs - daysAgo * 86_400_000).toISOString().slice(0, 10);
  const observations: Array<{ visitorId: string; path: string; date: string }> = [];

  for (let cohortAge = 14; cohortAge >= 1; cohortAge -= 3) {
    const cohortSize = 20 + cohortAge;
    for (let u = 0; u < cohortSize; u++) {
      const vid = `v_${cohortAge}_${u}`;
      observations.push({ visitorId: vid, path: "/", date: dayIso(cohortAge) });
      if (u % 2 === 0 && cohortAge >= 1) {
        observations.push({ visitorId: vid, path: "/dashboard", date: dayIso(cohortAge - 1) });
      }
      if (u % 3 === 0 && cohortAge >= 3) {
        observations.push({ visitorId: vid, path: "/pricing", date: dayIso(cohortAge - 3) });
      }
      if (u % 4 === 0 && cohortAge >= 7) {
        observations.push({ visitorId: vid, path: "/checkout", date: dayIso(cohortAge - 7) });
      }
      if (u % 5 === 0) {
        for (let k = 0; k < 4; k++) {
          observations.push({ visitorId: vid, path: "/docs", date: dayIso(cohortAge) });
        }
      }
    }
  }

  return {
    dayOffsets: [...RETENTION_DAY_OFFSETS],
    retentionMatrix: computeRetentionMatrix(
      observations.map((o) => ({ visitorId: o.visitorId, date: o.date })),
    ),
    behavioralCohorts: buildBehavioralCohortSummary({
      projectId,
      pageviews: observations,
      crashAffectedUsers: 18,
    }),
  };
}
