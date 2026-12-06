import type { Client } from "@libsql/client";
import { runSiteAudit, type SiteAuditReport } from "./engine";
import type { PageFetcher } from "./fetcher";
import { loadPageTraffic, TRAFFIC_WINDOW_DAYS } from "./traffic";

/** A claimed run whose worker stopped before finishing can be claimed again after this long. */
export const SEO_AUDIT_STALE_MS = 15 * 60_000;

/** Stored in place of the raw error so the API never exposes internal failure details. */
export const SEO_AUDIT_FAILURE_MESSAGE = "The audit could not complete. Try again later.";

export type SeoAuditRunStatus = "queued" | "running" | "done" | "failed";

export type SeoAuditRun = {
  id: string;
  projectId: string;
  startUrl: string;
  maxPages: number;
  status: SeoAuditRunStatus;
  requestedBy: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
};

export type SeoAuditRunWithReport = SeoAuditRun & { report: SiteAuditReport | null };

export type ExecuteOutcome = "done" | "failed" | "skipped";

const schemaByClient = new WeakMap<Client, Promise<void>>();

/** Creates `seo_audit_runs` if missing. Same DDL as the production table; idempotent. */
export function ensureSeoAuditSchema(client: Client): Promise<void> {
  let pending = schemaByClient.get(client);
  if (!pending) {
    pending = (async () => {
      await client.execute(`CREATE TABLE IF NOT EXISTS seo_audit_runs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        start_url TEXT,
        max_pages INTEGER,
        status TEXT,
        requested_by TEXT,
        created_at TEXT DEFAULT (CURRENT_TIMESTAMP),
        started_at TEXT,
        finished_at TEXT,
        report_json TEXT,
        error TEXT
      )`);
      await client.execute(
        `CREATE INDEX IF NOT EXISTS idx_seo_audit_runs_project_created ON seo_audit_runs(project_id, created_at)`
      );
    })();
    schemaByClient.set(client, pending);
    pending.catch(() => schemaByClient.delete(client));
  }
  return pending;
}

function sqlTime(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19).replace("T", " ");
}

function nullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

function toRun(row: Record<string, unknown>): SeoAuditRun {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    startUrl: String(row.start_url ?? ""),
    maxPages: Number(row.max_pages ?? 0),
    status: String(row.status ?? "queued") as SeoAuditRunStatus,
    requestedBy: nullableString(row.requested_by),
    createdAt: String(row.created_at ?? ""),
    startedAt: nullableString(row.started_at),
    finishedAt: nullableString(row.finished_at),
    error: nullableString(row.error),
  };
}

function parseReport(json: unknown): SiteAuditReport | null {
  if (typeof json !== "string" || json.length === 0) return null;
  try {
    return JSON.parse(json) as SiteAuditReport;
  } catch {
    return null;
  }
}

export async function createSeoAuditRun(
  client: Client,
  input: { id: string; projectId: string; startUrl: string; maxPages: number; requestedBy: string | null; now?: number }
): Promise<SeoAuditRun> {
  await ensureSeoAuditSchema(client);
  const createdAt = sqlTime(input.now ?? Date.now());
  await client.execute({
    sql: `INSERT INTO seo_audit_runs (id, project_id, start_url, max_pages, status, requested_by, created_at)
          VALUES (?, ?, ?, ?, 'queued', ?, ?)`,
    args: [input.id, input.projectId, input.startUrl, input.maxPages, input.requestedBy, createdAt],
  });
  return {
    id: input.id,
    projectId: input.projectId,
    startUrl: input.startUrl,
    maxPages: input.maxPages,
    status: "queued",
    requestedBy: input.requestedBy,
    createdAt,
    startedAt: null,
    finishedAt: null,
    error: null,
  };
}

/** Moves a queued run to running. Returns false when another worker holds a fresh claim or the run is finished. */
export async function claimSeoAuditRun(client: Client, runId: string, now: number = Date.now()): Promise<boolean> {
  const res = await client.execute({
    sql: `UPDATE seo_audit_runs SET status = 'running', started_at = ?, finished_at = NULL, error = NULL
          WHERE id = ? AND (status = 'queued' OR (status = 'running' AND started_at < ?))`,
    args: [sqlTime(now), runId, sqlTime(now - SEO_AUDIT_STALE_MS)],
  });
  return res.rowsAffected === 1;
}

export async function readSeoAuditRun(client: Client, runId: string): Promise<SeoAuditRun | null> {
  await ensureSeoAuditSchema(client);
  const res = await client.execute({ sql: `SELECT * FROM seo_audit_runs WHERE id = ?`, args: [runId] });
  const row = res.rows[0];
  return row ? toRun(row as unknown as Record<string, unknown>) : null;
}

/** Full run including the report, scoped to one project. Null when the run belongs to another project. */
export async function getSeoAuditRun(
  client: Client,
  runId: string,
  projectId: string
): Promise<SeoAuditRunWithReport | null> {
  await ensureSeoAuditSchema(client);
  const res = await client.execute({
    sql: `SELECT * FROM seo_audit_runs WHERE id = ? AND project_id = ?`,
    args: [runId, projectId],
  });
  const row = res.rows[0] as unknown as Record<string, unknown> | undefined;
  if (!row) return null;
  return { ...toRun(row), report: parseReport(row.report_json) };
}

/** Recent runs for a project, newest first. Reports are omitted from the list. */
export async function listSeoAuditRuns(client: Client, projectId: string, limit = 10): Promise<SeoAuditRun[]> {
  await ensureSeoAuditSchema(client);
  const res = await client.execute({
    sql: `SELECT * FROM seo_audit_runs WHERE project_id = ? ORDER BY created_at DESC LIMIT ?`,
    args: [projectId, limit],
  });
  return res.rows.map((row) => toRun(row as unknown as Record<string, unknown>));
}

/**
 * Runs one queued audit: claims it, crawls the start URL's site, and stores the report. Any failure
 * marks the run failed with a generic message and is logged here, so callers can ack the queue message.
 */
export async function executeSeoAuditRun(
  client: Client,
  runId: string,
  fetchPage: PageFetcher,
  now: number = Date.now()
): Promise<ExecuteOutcome> {
  const run = await readSeoAuditRun(client, runId);
  if (!run) return "skipped";
  if (!(await claimSeoAuditRun(client, runId, now))) return "skipped";

  try {
    const trafficByPath = await loadPageTraffic(client, run.projectId, TRAFFIC_WINDOW_DAYS);
    const report = await runSiteAudit({
      startUrl: run.startUrl,
      fetchPage,
      trafficByPath,
      maxPages: run.maxPages,
    });
    await client.execute({
      sql: `UPDATE seo_audit_runs SET status = 'done', finished_at = ?, report_json = ?, error = NULL
            WHERE id = ? AND status = 'running'`,
      args: [sqlTime(Date.now()), JSON.stringify(report), runId],
    });
    return "done";
  } catch (err) {
    console.error(`SEO audit run ${runId} failed:`, err);
    await client.execute({
      sql: `UPDATE seo_audit_runs SET status = 'failed', finished_at = ?, error = ?
            WHERE id = ? AND status = 'running'`,
      args: [sqlTime(Date.now()), SEO_AUDIT_FAILURE_MESSAGE, runId],
    });
    return "failed";
  }
}
