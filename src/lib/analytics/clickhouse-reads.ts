import {
  isClickHouseScaleReadEnabled,
  queryClickHouseReadOnly,
  resolveClickHouseEndpointUrl,
} from "@/db/enterprise-adapter";

export interface ScaleTraceRow {
  id: string;
  traceId: string;
  serviceName: string;
  rootSpanName: string;
  status: "ok" | "error" | "unset";
  spanCount: number;
  durationMs: number;
  startedAt: string;
  httpMethod: string | null;
  httpRoute: string | null;
  httpStatusCode: number | null;
  linkedErrorId: string | null;
}

export async function readScaleTraces(
  params: { organizationId: string; projectId: string; limit?: number },
  env: Record<string, string | undefined> = process.env,
  fetchFn: typeof fetch = fetch,
): Promise<ScaleTraceRow[] | null> {
  if (!isClickHouseScaleReadEnabled(env)) return null;
  const chUrl = resolveClickHouseEndpointUrl(env);
  if (!chUrl) return null;

  const limit = Math.max(1, Math.min(100, params.limit ?? 40));
  const sqlText = `
    SELECT
      trace_id,
      any(service_name) AS service_name,
      any(operation_name) AS root_span_name,
      count() AS span_count,
      max(duration_ms) AS duration_ms,
      min(start_time) AS started_at,
      countIf(status_code = 'ERROR') AS err_count
    FROM otel_spans
    WHERE organization_id = {org_id:String} AND project_id = {project_id:String}
    GROUP BY trace_id
    ORDER BY started_at DESC
    LIMIT ${limit}
    FORMAT JSON
  `;

  const res = await queryClickHouseReadOnly(
    chUrl,
    sqlText,
    { org_id: params.organizationId, project_id: params.projectId },
    fetchFn,
  );
  return (res.data || []).map((row) => ({
    id: `ch_${String(row.trace_id)}`,
    traceId: String(row.trace_id),
    serviceName: String(row.service_name || "service"),
    rootSpanName: String(row.root_span_name || "span"),
    status: Number(row.err_count || 0) > 0 ? "error" : "ok",
    spanCount: Number(row.span_count || 1),
    durationMs: Number(row.duration_ms || 0),
    startedAt: String(row.started_at || new Date().toISOString()),
    httpMethod: null,
    httpRoute: null,
    httpStatusCode: null,
    linkedErrorId: null,
  }));
}

export async function readScaleTraceSpans(
  params: { organizationId: string; projectId: string; traceId: string },
  env: Record<string, string | undefined> = process.env,
  fetchFn: typeof fetch = fetch,
) {
  if (!isClickHouseScaleReadEnabled(env)) return null;
  const chUrl = resolveClickHouseEndpointUrl(env);
  if (!chUrl) return null;

  const sqlText = `
    SELECT
      trace_id, span_id, parent_span_id, service_name,
      operation_name, status_code, duration_ms, start_time
    FROM otel_spans
    WHERE organization_id = {org_id:String}
      AND project_id = {project_id:String}
      AND trace_id = {trace_id:String}
    ORDER BY start_time ASC
    LIMIT 200
    FORMAT JSON
  `;

  const res = await queryClickHouseReadOnly(
    chUrl,
    sqlText,
    {
      org_id: params.organizationId,
      project_id: params.projectId,
      trace_id: params.traceId,
    },
    fetchFn,
  );
  return (res.data || []).map((row, idx) => {
    const startMs = Date.parse(String(row.start_time || "")) || Date.now();
    const durationMs = Number(row.duration_ms || 0);
    return {
      id: `ch_spn_${idx}_${String(row.span_id)}`,
      traceId: String(row.trace_id),
      spanId: String(row.span_id),
      parentSpanId: row.parent_span_id ? String(row.parent_span_id) : null,
      serviceName: String(row.service_name || "service"),
      spanName: String(row.operation_name || "span"),
      kind: "INTERNAL",
      statusCode: String(row.status_code || "UNSET"),
      statusMessage: null,
      startTimeMs: startMs,
      endTimeMs: startMs + durationMs,
      durationMs,
      attributesJson: null,
      eventsJson: null,
    };
  });
}

export async function readScaleLogs(
  params: {
    organizationId: string;
    projectId: string;
    service?: string;
    level?: string;
    limit?: number;
  },
  env: Record<string, string | undefined> = process.env,
  fetchFn: typeof fetch = fetch,
) {
  if (!isClickHouseScaleReadEnabled(env)) return null;
  const chUrl = resolveClickHouseEndpointUrl(env);
  if (!chUrl) return null;

  const limit = Math.max(1, Math.min(200, params.limit ?? 100));
  const extraWhere: string[] = [];
  const chParams: Record<string, string | number> = {
    org_id: params.organizationId,
    project_id: params.projectId,
  };
  if (params.service) {
    extraWhere.push("AND route = {service:String}");
    chParams.service = params.service;
  }
  if (params.level) {
    extraWhere.push("AND currency = {level:String}");
    chParams.level = params.level;
  }

  const sqlText = `
    SELECT event_id, name, route, currency, created_at
    FROM unified_events
    WHERE organization_id = {org_id:String}
      AND project_id = {project_id:String}
      AND kind = 'log'
      ${extraWhere.join(" ")}
    ORDER BY created_at DESC
    LIMIT ${limit}
    FORMAT JSON
  `;

  const res = await queryClickHouseReadOnly(chUrl, sqlText, chParams, fetchFn);
  return (res.data || []).map((row) => {
    const iso = String(row.created_at || new Date().toISOString());
    return {
      id: String(row.event_id),
      projectId: params.projectId,
      level: String(row.currency || "info"),
      serviceName: String(row.route || "app"),
      message: String(row.name || ""),
      labelsJson: null,
      traceId: null,
      timestampMs: Date.parse(iso) || Date.now(),
      timestampIso: iso,
    };
  });
}

export async function readScaleDailyEngagement(
  params: { organizationId: string; projectId: string; cutoffDate: string },
  env: Record<string, string | undefined> = process.env,
  fetchFn: typeof fetch = fetch,
): Promise<Array<{ date: string; sessions: number; events: number }> | null> {
  if (!isClickHouseScaleReadEnabled(env)) return null;
  const chUrl = resolveClickHouseEndpointUrl(env);
  if (!chUrl) return null;

  const sqlText = `
    SELECT
      toString(toDate(created_at)) AS date,
      uniqExact(route) AS sessions,
      count() AS events
    FROM unified_events
    WHERE organization_id = {org_id:String}
      AND project_id = {project_id:String}
      AND kind = 'pageview'
      AND toDate(created_at) >= toDate({cutoff:String})
    GROUP BY date
    ORDER BY date ASC
    FORMAT JSON
  `;

  const res = await queryClickHouseReadOnly(
    chUrl,
    sqlText,
    {
      org_id: params.organizationId,
      project_id: params.projectId,
      cutoff: params.cutoffDate,
    },
    fetchFn,
  );
  return (res.data || []).map((row) => ({
    date: String(row.date),
    sessions: Number(row.sessions || 0),
    events: Number(row.events || 0),
  }));
}
