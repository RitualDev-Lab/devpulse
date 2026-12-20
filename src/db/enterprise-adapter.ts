/**
 * Enterprise Dual-Mode Storage Adapter & Real Data-Plane Connectors
 * Supports:
 * - "edge": Managed Cloud / Turso libSQL + R2 (default DevPulse SaaS)
 * - "lean": Single-VPC PostgreSQL 16 (RLS) + TimescaleDB hypertables + S3/MinIO + optional Valkey/OpenFGA
 * - "scale": High-throughput PostgreSQL 16 (RLS) + ClickHouse OLAP analytics + Valkey/Redis + OpenFGA
 */

import { queryWithTenantRls, type PgPoolLike } from "./postgres-rls";

export type EnterpriseStorageMode = "edge" | "lean" | "scale";

export interface DualStorageConfig {
  mode: EnterpriseStorageMode;
  postgresUrl?: string;
  clickhouseUrl?: string;
  redisUrl?: string;
  openfgaEnabled: boolean;
  openfgaApiUrl?: string;
  openfgaStoreId?: string;
  timescaleEnabled: boolean;
  enforcePostgresRls: boolean;
  airgappedZeroEgress: boolean;
}

export function resolveEnterpriseStorageConfig(
  env: Record<string, string | undefined> = process.env,
): DualStorageConfig {
  const rawMode = (env.DEVPULSE_STORAGE_MODE || "edge").toLowerCase();
  const mode: EnterpriseStorageMode =
    rawMode === "lean" || rawMode === "scale" ? rawMode : "edge";

  return {
    mode,
    postgresUrl: env.POSTGRES_DATABASE_URL?.trim() || undefined,
    clickhouseUrl: env.CLICKHOUSE_URL?.trim() || undefined,
    redisUrl: env.VALKEY_URL?.trim() || env.REDIS_URL?.trim() || undefined,
    openfgaEnabled: env.DEVPULSE_OPENFGA_ENABLED === "true",
    openfgaApiUrl: env.OPENFGA_API_URL?.trim() || undefined,
    openfgaStoreId: env.OPENFGA_STORE_ID?.trim() || undefined,
    timescaleEnabled: mode === "lean",
    enforcePostgresRls:
      env.DEVPULSE_ENFORCE_PG_RLS === "true" || mode === "lean" || mode === "scale",
    airgappedZeroEgress: env.DEVPULSE_AIRGAPPED === "true",
  };
}

export function validateEnterpriseStorageConfig(cfg: DualStorageConfig): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];
  if ((cfg.mode === "lean" || cfg.mode === "scale") && !cfg.postgresUrl) {
    errors.push(`Mode "${cfg.mode}" requires POSTGRES_DATABASE_URL`);
  }
  if (cfg.mode === "scale" && !cfg.clickhouseUrl) {
    errors.push('Mode "scale" requires CLICKHOUSE_URL for analytical queries');
  }
  if ((cfg.mode === "lean" || cfg.mode === "scale") && !cfg.enforcePostgresRls) {
    errors.push("Enterprise VPC modes require PostgreSQL Row-Level Security enabled");
  }
  if (cfg.openfgaEnabled && (!cfg.openfgaApiUrl || !cfg.openfgaStoreId)) {
    errors.push("DEVPULSE_OPENFGA_ENABLED=true requires OPENFGA_API_URL and OPENFGA_STORE_ID");
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Minimal RESP2 Valkey / Redis client over TCP or TLS (uses dynamic Node imports so Edge bundles stay clean).
 */
export async function sendRedisCommand(
  redisUrl: string,
  args: string[],
  timeoutMs = 3000,
): Promise<string | null> {
  const parsed = new URL(redisUrl);
  const useTls = parsed.protocol === "rediss:" || parsed.protocol === "valkeys:";
  const host = parsed.hostname || "127.0.0.1";
  const port = Number(parsed.port || (useTls ? 6380 : 6379));
  const password = parsed.password ? decodeURIComponent(parsed.password) : undefined;
  const dbIndex = parsed.pathname && parsed.pathname.length > 1 ? parsed.pathname.slice(1) : undefined;

  const netModName = useTls ? "node:tls" : "node:net";
  const netMod = (await import(/* webpackIgnore: true */ netModName)) as {
    connect: (opts: { host: string; port: number; servername?: string }) => NodeJS.ReadWriteStream & {
      once: (ev: string, cb: (...a: unknown[]) => void) => void;
      on: (ev: string, cb: (d: Buffer) => void) => void;
      write: (d: string) => void;
      destroy: () => void;
      setTimeout: (ms: number, cb: () => void) => void;
    };
  };

  const encodeCmd = (parts: string[]) =>
    `*${parts.length}\r\n${parts.map((p) => `$${Buffer.byteLength(p, "utf8")}\r\n${p}\r\n`).join("")}`;

  const commands: string[][] = [];
  if (password) commands.push(["AUTH", password]);
  if (dbIndex) commands.push(["SELECT", dbIndex]);
  commands.push(args);

  return new Promise<string | null>((resolve, reject) => {
    const socket = netMod.connect(useTls ? { host, port, servername: host } : { host, port });
    let buffer = "";
    let repliesSeen = 0;

    socket.setTimeout(timeoutMs, () => {
      socket.destroy();
      reject(new Error("Valkey/Redis command timeout"));
    });

    socket.once("error", (err: unknown) => {
      socket.destroy();
      reject(err instanceof Error ? err : new Error(String(err)));
    });

    socket.once("connect", () => {
      socket.write(commands.map(encodeCmd).join(""));
    });

    socket.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      const lines = buffer.split("\r\n");
      while (lines.length > 1) {
        const line = lines.shift()!;
        if (!line) continue;
        if (line.startsWith("-")) {
          socket.destroy();
          reject(new Error(`Valkey/Redis error: ${line.slice(1)}`));
          return;
        }
        if (line.startsWith("+") || line.startsWith(":")) {
          repliesSeen++;
          if (repliesSeen === commands.length) {
            socket.destroy();
            resolve(line.slice(1));
            return;
          }
        } else if (line.startsWith("$-1")) {
          repliesSeen++;
          if (repliesSeen === commands.length) {
            socket.destroy();
            resolve(null);
            return;
          }
        } else if (line.startsWith("$")) {
          const val = lines.shift();
          if (val === undefined) {
            lines.unshift(line);
            break;
          }
          repliesSeen++;
          if (repliesSeen === commands.length) {
            socket.destroy();
            resolve(val);
            return;
          }
        }
      }
      buffer = lines.join("\r\n");
    });
  });
}

export async function queryClickHouse(
  clickhouseUrl: string,
  sqlText: string,
  params: Record<string, string | number> = {},
  fetchFn: typeof fetch = fetch,
): Promise<{ data: Array<Record<string, unknown>> }> {
  const url = new URL(clickhouseUrl);
  url.searchParams.set("default_format", "JSON");
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(`param_${k}`, String(v));
  }
  const headers: Record<string, string> = {
    "Content-Type": "text/plain; charset=utf-8",
  };
  if (url.username || url.password) {
    headers.Authorization = `Basic ${btoa(`${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`)}`;
    url.username = "";
    url.password = "";
  }
  const res = await fetchFn(url.toString(), {
    method: "POST",
    headers,
    body: sqlText,
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new Error(`ClickHouse query failed (${res.status})`);
  }
  return (await res.json()) as { data: Array<Record<string, unknown>> };
}

export async function insertClickHouseJsonEachRow(
  clickhouseUrl: string,
  table: string,
  rows: Array<Record<string, unknown>>,
  fetchFn: typeof fetch = fetch,
): Promise<{ inserted: number }> {
  if (rows.length === 0) return { inserted: 0 };
  if (!/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/.test(table)) {
    throw new Error("Invalid ClickHouse table name");
  }
  const url = new URL(clickhouseUrl);
  url.searchParams.set("query", `INSERT INTO ${table} FORMAT JSONEachRow`);

  const headers: Record<string, string> = {
    "Content-Type": "application/x-ndjson; charset=utf-8",
  };
  if (url.username || url.password) {
    headers.Authorization = `Basic ${btoa(`${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`)}`;
    url.username = "";
    url.password = "";
  }

  const ndjson = rows.map((r) => JSON.stringify(r)).join("\n") + "\n";
  const res = await fetchFn(url.toString(), {
    method: "POST",
    headers,
    body: ndjson,
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new Error(`ClickHouse insert failed (${res.status})`);
  }
  return { inserted: rows.length };
}

export class EnterpriseDataPlane {
  public readonly config: DualStorageConfig;

  constructor(
    env: Record<string, string | undefined> = process.env,
    private readonly pgPoolOverride?: PgPoolLike,
    private readonly fetchFn: typeof fetch = fetch,
  ) {
    this.config = resolveEnterpriseStorageConfig(env);
  }

  async queryTenantPostgres(
    orgId: string,
    sqlText: string,
    params: unknown[] = [],
  ): Promise<{ rows: Array<Record<string, unknown>> }> {
    return queryWithTenantRls(orgId, sqlText, params, this.config.postgresUrl, this.pgPoolOverride);
  }

  async insertAnalyticsRows(
    table: string,
    rows: Array<Record<string, unknown>>,
  ): Promise<{ inserted: number }> {
    if (this.config.mode !== "scale" || !this.config.clickhouseUrl) {
      return { inserted: 0 };
    }
    return insertClickHouseJsonEachRow(this.config.clickhouseUrl, table, rows, this.fetchFn);
  }

  async queryAnalytics(
    orgId: string,
    sqlText: string,
    params: Record<string, string | number> = {},
  ): Promise<{ rows: Array<Record<string, unknown>> }> {
    if (this.config.mode === "scale" && this.config.clickhouseUrl) {
      const ch = await queryClickHouse(
        this.config.clickhouseUrl,
        sqlText,
        { org_id: orgId, ...params },
        this.fetchFn,
      );
      return { rows: ch.data || [] };
    }
    if (this.config.postgresUrl || this.pgPoolOverride) {
      return this.queryTenantPostgres(orgId, sqlText, Object.values(params));
    }
    throw new Error("No enterprise PostgreSQL or ClickHouse backend configured");
  }
}

export function getEnterpriseDataPlane(
  env: Record<string, string | undefined> = process.env,
  pgPoolOverride?: PgPoolLike,
  fetchFn: typeof fetch = fetch,
): EnterpriseDataPlane {
  return new EnterpriseDataPlane(env, pgPoolOverride, fetchFn);
}

/**
 * Dual-writes unified telemetry events into ClickHouse `unified_events` when `DEVPULSE_STORAGE_MODE=scale`
 * and `CLICKHOUSE_URL` are configured. No-ops cleanly in `edge` and `lean` modes.
 */
export async function mirrorUnifiedEventsToClickHouse(
  params: {
    organizationId: string;
    projectId: string;
    events: Array<{
      id: string;
      kind: string;
      name: string;
      path?: string | null;
      amountMinor?: number | null;
      currency?: string | null;
      occurredAt: string;
    }>;
  },
  env: Record<string, string | undefined> = process.env,
  fetchFn: typeof fetch = fetch,
): Promise<{ inserted: number }> {
  const cfg = resolveEnterpriseStorageConfig(env);
  if (cfg.mode !== "scale" || !cfg.clickhouseUrl || params.events.length === 0) {
    return { inserted: 0 };
  }
  const chUrlObj = new URL(cfg.clickhouseUrl);
  if (!chUrlObj.username && env.CLICKHOUSE_USER?.trim()) {
    chUrlObj.username = env.CLICKHOUSE_USER.trim();
  }
  if (!chUrlObj.password && env.CLICKHOUSE_PASSWORD?.trim()) {
    chUrlObj.password = env.CLICKHOUSE_PASSWORD.trim();
  }
  const rows = params.events.map((ev) => ({
    organization_id: params.organizationId,
    project_id: params.projectId,
    event_id: ev.id,
    kind: ev.kind,
    name: ev.name,
    route: ev.path ?? "",
    country: "XX",
    duration_ms: 0,
    amount_minor: typeof ev.amountMinor === "number" ? ev.amountMinor : 0,
    currency: ev.currency ?? "",
    created_at: ev.occurredAt.replace("T", " ").replace(/Z$/, ""),
  }));
  return insertClickHouseJsonEachRow(chUrlObj.toString(), "unified_events", rows, fetchFn);
}

export function resolveClickHouseEndpointUrl(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const cfg = resolveEnterpriseStorageConfig(env);
  if (!cfg.clickhouseUrl) return null;
  const chUrlObj = new URL(cfg.clickhouseUrl);
  if (!chUrlObj.username && env.CLICKHOUSE_USER?.trim()) {
    chUrlObj.username = env.CLICKHOUSE_USER.trim();
  }
  if (!chUrlObj.password && env.CLICKHOUSE_PASSWORD?.trim()) {
    chUrlObj.password = env.CLICKHOUSE_PASSWORD.trim();
  }
  return chUrlObj.toString();
}

export function isClickHouseScaleReadEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const cfg = resolveEnterpriseStorageConfig(env);
  return cfg.mode === "scale" && Boolean(cfg.clickhouseUrl);
}

/**
 * Executes a parameterized SELECT query against ClickHouse HTTP with server-enforced `readonly=1`.
 */
export async function queryClickHouseReadOnly(
  clickhouseUrl: string,
  sqlText: string,
  params: Record<string, string | number> = {},
  fetchFn: typeof fetch = fetch,
): Promise<{ data: Array<Record<string, unknown>> }> {
  const url = new URL(clickhouseUrl);
  url.searchParams.set("readonly", "1");
  url.searchParams.set("default_format", "JSON");
  return queryClickHouse(url.toString(), sqlText, params, fetchFn);
}

export async function mirrorErrorEventsToClickHouse(
  params: {
    organizationId: string;
    projectId: string;
    events: Array<{
      id: string;
      errorName: string;
      message: string;
      runtime: string;
      environment?: string | null;
      version?: string | null;
      countryCode?: string | null;
      impactScore?: number | null;
      createdAt: string;
    }>;
  },
  env: Record<string, string | undefined> = process.env,
  fetchFn: typeof fetch = fetch,
): Promise<{ inserted: number }> {
  if (!isClickHouseScaleReadEnabled(env) || params.events.length === 0) {
    return { inserted: 0 };
  }
  const chUrl = resolveClickHouseEndpointUrl(env);
  if (!chUrl) return { inserted: 0 };
  const rows = params.events.map((ev) => ({
    organization_id: params.organizationId,
    project_id: params.projectId,
    id: ev.id,
    error_name: ev.errorName,
    message: ev.message,
    runtime: ev.runtime,
    environment: ev.environment ?? "production",
    version: ev.version ?? "1.0.0",
    country_code: ev.countryCode ?? "",
    impact_score: typeof ev.impactScore === "number" ? ev.impactScore : 0,
    created_at: ev.createdAt.replace("T", " ").replace(/Z$/, ""),
  }));
  return insertClickHouseJsonEachRow(chUrl, "error_events", rows, fetchFn);
}

export async function mirrorOtelSpansToClickHouse(
  params: {
    organizationId: string;
    projectId: string;
    spans: Array<{
      traceId: string;
      spanId: string;
      parentSpanId?: string | null;
      serviceName: string;
      spanName: string;
      statusCode: string;
      durationMs: number;
      startTimeMs: number;
    }>;
  },
  env: Record<string, string | undefined> = process.env,
  fetchFn: typeof fetch = fetch,
): Promise<{ inserted: number }> {
  if (!isClickHouseScaleReadEnabled(env) || params.spans.length === 0) {
    return { inserted: 0 };
  }
  const chUrl = resolveClickHouseEndpointUrl(env);
  if (!chUrl) return { inserted: 0 };
  const rows = params.spans.map((sp) => ({
    organization_id: params.organizationId,
    project_id: params.projectId,
    trace_id: sp.traceId,
    span_id: sp.spanId,
    parent_span_id: sp.parentSpanId ?? "",
    service_name: sp.serviceName,
    operation_name: sp.spanName,
    status_code: sp.statusCode,
    duration_ms: sp.durationMs,
    start_time: new Date(sp.startTimeMs).toISOString().replace("T", " ").replace(/Z$/, ""),
  }));
  return insertClickHouseJsonEachRow(chUrl, "otel_spans", rows, fetchFn);
}

export async function checkEnterpriseStorageHealth(
  env: Record<string, string | undefined> = process.env,
  fetchFn: typeof fetch = fetch,
): Promise<{
  mode: EnterpriseStorageMode;
  clickhouseConfigured: boolean;
  clickhouseHealthy: boolean | null;
}> {
  const cfg = resolveEnterpriseStorageConfig(env);
  const clickhouseConfigured = Boolean(cfg.clickhouseUrl);
  if (cfg.mode !== "scale" || !cfg.clickhouseUrl) {
    return { mode: cfg.mode, clickhouseConfigured, clickhouseHealthy: null };
  }
  try {
    const chUrlObj = new URL(cfg.clickhouseUrl);
    if (!chUrlObj.username && env.CLICKHOUSE_USER?.trim()) {
      chUrlObj.username = env.CLICKHOUSE_USER.trim();
    }
    if (!chUrlObj.password && env.CLICKHOUSE_PASSWORD?.trim()) {
      chUrlObj.password = env.CLICKHOUSE_PASSWORD.trim();
    }
    await queryClickHouse(chUrlObj.toString(), "SELECT 1 AS ok", {}, fetchFn);
    return { mode: cfg.mode, clickhouseConfigured: true, clickhouseHealthy: true };
  } catch {
    return { mode: cfg.mode, clickhouseConfigured: true, clickhouseHealthy: false };
  }
}
