import http from "node:http";
import type net from "node:net";
import crypto from "node:crypto";
import { createClient, type Client, type InArgs, type ResultSet } from "@libsql/client";
import { NextRequest } from "next/server";
import { initDb } from "../../src/db/setup";

function decodeHranaValue(val: unknown): string | number | bigint | Uint8Array | null {
  if (!val || typeof val !== "object") return null;
  const v = val as { type?: string; value?: unknown; base64?: string };
  switch (v.type) {
    case "null":
      return null;
    case "integer": {
      const n = Number(v.value);
      return Number.isSafeInteger(n) ? n : BigInt(String(v.value));
    }
    case "float":
      return Number(v.value);
    case "text":
      return String(v.value ?? "");
    case "blob":
      return v.base64 ? Buffer.from(v.base64, "base64") : new Uint8Array();
    default:
      return null;
  }
}

function encodeHranaValue(val: unknown): Record<string, unknown> {
  if (val === null || val === undefined) return { type: "null" };
  if (typeof val === "bigint") return { type: "integer", value: val.toString() };
  if (typeof val === "number") {
    return Number.isInteger(val)
      ? { type: "integer", value: String(val) }
      : { type: "float", value: val };
  }
  if (typeof val === "boolean") return { type: "integer", value: val ? "1" : "0" };
  if (typeof val === "string") return { type: "text", value: val };
  if (val instanceof Uint8Array) {
    return { type: "blob", base64: Buffer.from(val).toString("base64") };
  }
  return { type: "text", value: String(val) };
}

function toHranaStmtResult(rs: ResultSet) {
  return {
    cols: rs.columns.map((name) => ({ name, decltype: null })),
    rows: rs.rows.map((row) =>
      Array.from({ length: rs.columns.length }, (_, idx) => encodeHranaValue(row[idx]))
    ),
    affected_row_count: rs.rowsAffected ?? 0,
    last_insert_rowid:
      rs.lastInsertRowid !== undefined && rs.lastInsertRowid !== null
        ? rs.lastInsertRowid.toString()
        : null,
  };
}

function buildSqlArgs(stmt: {
  args?: unknown[];
  named_args?: Array<{ name: string; value: unknown }>;
}): InArgs {
  if (Array.isArray(stmt.named_args) && stmt.named_args.length > 0) {
    const out: Record<string, string | number | bigint | Uint8Array | null> = {};
    for (const pair of stmt.named_args) {
      out[pair.name.replace(/^[:@$]/, "")] = decodeHranaValue(pair.value);
    }
    return out;
  }
  if (Array.isArray(stmt.args) && stmt.args.length > 0) {
    return stmt.args.map(decodeHranaValue);
  }
  return [];
}

export interface LocalIngestHarness {
  baseUrl: string;
  projectId: string;
  projectSlug: string;
  apiKey: string;
  dbClient: Client;
  close: () => Promise<void>;
}

export async function startLocalIngestHarness(): Promise<LocalIngestHarness> {
  const dbClient = createClient({ url: ":memory:" });
  await initDb(dbClient as never);

  const projectId = "prj_phase3_e2e";
  const projectSlug = "phase3-e2e";
  const apiKey = `dp_live_${crypto.randomBytes(12).toString("hex")}`;
  const keyHash = crypto.createHash("sha256").update(apiKey).digest("hex");

  await dbClient.execute({
    sql: `INSERT INTO users (id, github_username, name) VALUES (?, ?, ?)`,
    args: ["usr_phase3_e2e", "ritualdev-e2e", "Phase 3 E2E"],
  });
  await dbClient.execute({
    sql: `INSERT INTO projects (id, user_id, name, slug, telemetry_api_key, public_write_key, is_public) VALUES (?, ?, ?, ?, ?, ?, 1)`,
    args: [projectId, "usr_phase3_e2e", "Phase 3 E2E Project", projectSlug, apiKey, "dp_pub_phase3_e2e"],
  });
  await dbClient.execute({
    sql: `INSERT INTO telemetry_keys (id, project_id, created_by_user_id, name, key_prefix, key_hash, status) VALUES (?, ?, ?, ?, ?, ?, 'active')`,
    args: [
      "key_phase3_e2e",
      projectId,
      "usr_phase3_e2e",
      "Phase 3 E2E Key",
      apiKey.slice(0, 12),
      keyHash,
    ],
  });
  await dbClient.execute({
    sql: `INSERT INTO feature_flags (id, project_id, key, is_enabled, rollout_percent) VALUES (?, ?, ?, 1, 100)`,
    args: ["flg_phase3_1", projectId, "checkout_v2"],
  });
  await dbClient.execute({
    sql: `INSERT INTO feature_requests (id, project_id, title, description, category, status, vote_count) VALUES (?, ?, ?, ?, 'feature', 'open', 5)`,
    args: ["fb_phase3_1", projectId, "OTel Collector Parity", "Native OTLP/HTTP + Sentry Envelope", ],
  });

  const sqlStore = new Map<number, string>();
  const dbServer = http.createServer(async (req, res) => {
    if (req.method === "GET" && req.url?.startsWith("/v3")) {
      res.writeHead(404);
      res.end("Not supported; fallback to /v2");
      return;
    }
    if (req.method === "POST" && req.url?.startsWith("/v2/pipeline")) {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
          requests?: Array<{
            type: string;
            stmt?: { sql?: string; sql_id?: number; args?: unknown[]; named_args?: Array<{ name: string; value: unknown }> };
            batch?: { steps?: Array<{ stmt: { sql?: string; sql_id?: number; args?: unknown[]; named_args?: Array<{ name: string; value: unknown }> } }> };
            sql_id?: number;
            sql?: string;
          }>;
        };
        const results: Array<Record<string, unknown>> = [];
        for (const item of body.requests || []) {
          if (item.type === "close") {
            results.push({ type: "ok", response: { type: "close" } });
          } else if (item.type === "store_sql" && typeof item.sql_id === "number" && item.sql) {
            sqlStore.set(item.sql_id, item.sql);
            results.push({ type: "ok", response: { type: "store_sql" } });
          } else if (item.type === "close_sql" && typeof item.sql_id === "number") {
            sqlStore.delete(item.sql_id);
            results.push({ type: "ok", response: { type: "close_sql" } });
          } else if (item.type === "execute" && item.stmt) {
            const sqlText = item.stmt.sql ?? (typeof item.stmt.sql_id === "number" ? sqlStore.get(item.stmt.sql_id) : undefined) ?? "";
            try {
              const rs = await dbClient.execute({ sql: sqlText, args: buildSqlArgs(item.stmt) });
              results.push({
                type: "ok",
                response: { type: "execute", result: toHranaStmtResult(rs) },
              });
            } catch (err) {
              results.push({
                type: "error",
                error: {
                  message: err instanceof Error ? err.message : String(err),
                  code: "SQLITE_ERROR",
                },
              });
            }
          } else if (item.type === "batch" && item.batch) {
            const stepResults: Array<Record<string, unknown> | null> = [];
            const stepErrors: Array<Record<string, unknown> | null> = [];
            for (const step of item.batch.steps || []) {
              const sqlText = step.stmt.sql ?? (typeof step.stmt.sql_id === "number" ? sqlStore.get(step.stmt.sql_id) : undefined) ?? "";
              try {
                const rs = await dbClient.execute({ sql: sqlText, args: buildSqlArgs(step.stmt) });
                stepResults.push(toHranaStmtResult(rs));
                stepErrors.push(null);
              } catch (err) {
                stepResults.push(null);
                stepErrors.push({
                  message: err instanceof Error ? err.message : String(err),
                  code: "SQLITE_ERROR",
                });
              }
            }
            results.push({
              type: "ok",
              response: { type: "batch", result: { step_results: stepResults, step_errors: stepErrors } },
            });
          } else {
            results.push({ type: "ok", response: { type: item.type } });
          }
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ baton: null, base_url: null, results }));
      } catch (err) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: String(err) }));
      }
      return;
    }
    res.writeHead(404);
    res.end("Not found");
  });

  await new Promise<void>((resolve) => dbServer.listen(0, "127.0.0.1", resolve));
  const dbPort = (dbServer.address() as net.AddressInfo).port;

  // Point @/db strictly to our isolated in-memory Hrana HTTP bridge BEFORE importing routes
  process.env.TURSO_DATABASE_URL = `http://127.0.0.1:${dbPort}`;
  process.env.TURSO_AUTH_TOKEN = "local-e2e-token";

  const [envelopeMod, otlpMod, lokiMod, flagsMod, feedbackMod, schemaMod] = await Promise.all([
    import("../../src/app/api/v1/sentry/[projectId]/envelope/route"),
    import("../../src/app/api/v1/ingest/otlp/traces/route"),
    import("../../src/app/api/v1/loki/api/v1/push/route"),
    import("../../src/app/api/v1/flags/evaluate/route"),
    import("../../src/app/api/v1/feedback/route"),
    import("../../src/db/ensure-phase4-schema"),
  ]);
  await schemaMod.ensurePhase4Schema();

  let apiPort = 0;
  const apiServer = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url || "/", `http://127.0.0.1:${apiPort}`);
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      const bodyBuf = Buffer.concat(chunks);

      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (Array.isArray(v)) {
          v.forEach((item) => headers.append(k, item));
        } else if (typeof v === "string") {
          headers.set(k, v);
        }
      }

      const nextReq = new NextRequest(reqUrl.toString(), {
        method: req.method || "GET",
        headers,
        body: req.method !== "GET" && req.method !== "HEAD" ? bodyBuf : undefined,
      });

      let response: Response;
      const sentryMatch = reqUrl.pathname.match(/^\/api\/v1\/sentry\/([^/]+)\/envelope$/);
      if (sentryMatch && req.method === "POST") {
        response = await envelopeMod.POST(nextReq, {
          params: Promise.resolve({ projectId: decodeURIComponent(sentryMatch[1]) }),
        });
      } else if (reqUrl.pathname === "/api/v1/ingest/otlp/traces" && req.method === "POST") {
        response = await otlpMod.POST(nextReq);
      } else if (reqUrl.pathname === "/api/v1/loki/api/v1/push" && req.method === "POST") {
        response = await lokiMod.POST(nextReq);
      } else if (reqUrl.pathname === "/api/v1/flags/evaluate" && req.method === "GET") {
        response = await flagsMod.GET(nextReq);
      } else if (reqUrl.pathname === "/api/v1/feedback" && req.method === "GET") {
        response = await feedbackMod.GET(nextReq);
      } else {
        response = new Response(JSON.stringify({ error: "Route not found in test harness" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        });
      }

      const respBuf = Buffer.from(await response.arrayBuffer());
      const outHeaders: Record<string, string> = {};
      response.headers.forEach((val, key) => {
        outHeaders[key] = val;
      });
      res.writeHead(response.status, outHeaders);
      res.end(respBuf);
    } catch (err) {
      console.error("[local-ingest-harness 500]", err);
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
    }
  });

  await new Promise<void>((resolve) => apiServer.listen(0, "127.0.0.1", resolve));
  apiPort = (apiServer.address() as net.AddressInfo).port;

  return {
    baseUrl: `http://127.0.0.1:${apiPort}`,
    projectId,
    projectSlug,
    apiKey,
    dbClient,
    close: async () => {
      await new Promise<void>((resolve) => apiServer.close(() => resolve()));
      await new Promise<void>((resolve) => dbServer.close(() => resolve()));
      dbClient.close();
    },
  };
}
