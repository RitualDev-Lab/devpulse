import type { client as DefaultClientType } from "@/db";
import { ensureProjectsColumns } from "./ensure-projects-columns";
import { ensurePhase3Schema } from "./ensure-phase3-schema";

let ensured = false;
let inflight: Promise<void> | null = null;

const COLUMN_TABLES = [
  "pageviews",
  "billing_events",
  "user_acquisitions",
  "mcp_tool_calls",
  "telemetry_keys",
  "users",
  "error_events",
  "audit_logs",
] as const;

type ColumnTable = (typeof COLUMN_TABLES)[number];

const COLUMN_MIGRATIONS: ReadonlyArray<readonly [table: ColumnTable, column: string, ddl: string]> = [
  ["pageviews", "trace_id", "TEXT"],
  ["billing_events", "project_id", "TEXT REFERENCES projects(id) ON DELETE SET NULL"],
  ["billing_events", "subscription_id", "TEXT"],
  ["billing_events", "event_kind", "TEXT"],
  ["billing_events", "customer_user_hash", "TEXT"],
  ["billing_events", "app_user_hash", "TEXT"],
  ["user_acquisitions", "landing_path", "TEXT"],
  ["mcp_tool_calls", "trace_id", "TEXT"],
  ["mcp_tool_calls", "model", "TEXT"],
  ["mcp_tool_calls", "input_tokens", "INTEGER NOT NULL DEFAULT 0"],
  ["mcp_tool_calls", "output_tokens", "INTEGER NOT NULL DEFAULT 0"],
  ["mcp_tool_calls", "cost_micro_usd", "INTEGER NOT NULL DEFAULT 0"],
  ["mcp_tool_calls", "attributed_revenue_usd", "INTEGER NOT NULL DEFAULT 0"],
  ["telemetry_keys", "scope", "TEXT NOT NULL DEFAULT 'ingest_only'"],
  ["users", "extra_events_millions", "INTEGER NOT NULL DEFAULT 0"],
  ["error_events", "assigned_to", "TEXT"],
  ["error_events", "attachment_url", "TEXT"],
  ["error_events", "r2_object_key", "TEXT"],
  ["error_events", "payload_size_bytes", "INTEGER NOT NULL DEFAULT 0"],
  ["error_events", "storage_provider", "TEXT NOT NULL DEFAULT 'turso'"],
  ["error_events", "reporter_email", "TEXT"],
  ["error_events", "breadcrumbs_json", "TEXT"],
  ["error_events", "commit_sha", "TEXT"],
  ["error_events", "trace_id", "TEXT"],
  ["error_events", "fingerprint", "TEXT"],
  ["error_events", "ai_group_key", "TEXT"],
  ["error_events", "ai_group_title", "TEXT"],
  ["error_events", "ai_root_cause", "TEXT"],
  ["error_events", "ai_fix_suggestion", "TEXT"],
  ["error_events", "ai_code_snippet", "TEXT"],
  ["error_events", "is_regression", "INTEGER NOT NULL DEFAULT 0"],
  ["error_events", "affected_users_count", "INTEGER NOT NULL DEFAULT 1"],
  ["error_events", "country_code", "TEXT"],
  ["error_events", "route_path", "TEXT"],
  ["error_events", "estimated_lost_revenue_cents", "INTEGER NOT NULL DEFAULT 0"],
  ["error_events", "impact_score", "INTEGER NOT NULL DEFAULT 0"],
  ["error_events", "platform", "TEXT NOT NULL DEFAULT 'web'"],
  ["error_events", "error_category", "TEXT NOT NULL DEFAULT 'exception'"],
  ["error_events", "device_model", "TEXT"],
  ["error_events", "app_build", "TEXT"],
  ["error_events", "flag_key", "TEXT"],
  ["error_events", "flag_variant", "TEXT"],
  ["error_events", "flag_user_hash", "TEXT"],
  ["error_events", "github_issue_number", "INTEGER"],
  ["error_events", "github_issue_url", "TEXT"],
  ["error_events", "github_pr_number", "INTEGER"],
  ["error_events", "github_pr_url", "TEXT"],
  ["error_events", "pending_symbolication", "INTEGER NOT NULL DEFAULT 0"],
  ["error_events", "symbolicated_trace", "TEXT"],
  ["audit_logs", "organization_id", "TEXT"],
  ["audit_logs", "workspace_id", "TEXT"],
  ["audit_logs", "project_id", "TEXT"],
  ["audit_logs", "ip_address", "TEXT"],
  ["audit_logs", "user_agent", "TEXT"],
  ["audit_logs", "metadata_json", "TEXT"],
  ["audit_logs", "seq", "INTEGER NOT NULL DEFAULT 0"],
  ["audit_logs", "prev_hash", "TEXT"],
  ["audit_logs", "entry_hash", "TEXT"],
  ["audit_logs", "chain_version", "INTEGER NOT NULL DEFAULT 0"],
];

const TABLE_CREATES: ReadonlyArray<readonly [table: string, statements: readonly string[]]> = [
  [
    "user_acquisitions",
    [
      `CREATE TABLE IF NOT EXISTS user_acquisitions (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        user_hash TEXT NOT NULL,
        source TEXT,
        medium TEXT,
        campaign TEXT,
        referrer TEXT,
        landing_path TEXT,
        created_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
        UNIQUE (project_id, user_hash)
      )`,
    ],
  ],
  [
    "ingest_idempotency",
    [
      `CREATE TABLE IF NOT EXISTS ingest_idempotency (
        idempotency_key TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        event_id TEXT,
        created_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP)
      )`,
    ],
  ],
  [
    "ingest_dead_letters",
    [
      `CREATE TABLE IF NOT EXISTS ingest_dead_letters (
        id TEXT PRIMARY KEY,
        queue_name TEXT NOT NULL,
        message_id TEXT,
        kind TEXT NOT NULL,
        project_id TEXT,
        r2_archive_key TEXT,
        payload_bytes INTEGER NOT NULL DEFAULT 0,
        summary TEXT,
        received_at TEXT,
        created_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP)
      )`,
    ],
  ],
  [
    "ai_autofix_drafts",
    [
      `CREATE TABLE IF NOT EXISTS ai_autofix_drafts (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        error_id TEXT NOT NULL REFERENCES error_events(id) ON DELETE CASCADE,
        branch_name TEXT NOT NULL,
        title TEXT NOT NULL,
        target_file TEXT NOT NULL,
        unified_diff TEXT NOT NULL,
        sandbox_status TEXT NOT NULL DEFAULT 'passed',
        redactions_count INTEGER NOT NULL DEFAULT 0,
        approval_status TEXT NOT NULL DEFAULT 'pending_human_approval',
        approved_by_user_id TEXT,
        github_pr_number INTEGER,
        github_pr_url TEXT,
        trace_id TEXT,
        created_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
        updated_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP)
      )`,
    ],
  ],
  [
    "unified_events",
    [
      `CREATE TABLE IF NOT EXISTS unified_events (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        occurred_at TEXT NOT NULL,
        visitor_id TEXT,
        path TEXT,
        release TEXT,
        environment TEXT,
        amount_minor INTEGER,
        currency TEXT,
        properties_json TEXT DEFAULT '{}' NOT NULL,
        received_at TEXT DEFAULT (CURRENT_TIMESTAMP) NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_unified_events_project_kind_occurred ON unified_events(project_id, kind, occurred_at)`,
    ],
  ],
  [
    "tenant_databases",
    [
      `CREATE TABLE IF NOT EXISTS tenant_databases (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL UNIQUE REFERENCES organizations(id) ON DELETE CASCADE,
        isolation_mode TEXT NOT NULL DEFAULT 'shared',
        turso_database_name TEXT,
        turso_database_url TEXT,
        turso_auth_token_encrypted TEXT,
        turso_region TEXT DEFAULT 'iad',
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
        updated_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP)
      )`,
    ],
  ],
  [
    "package_version_snapshots",
    [
      `CREATE TABLE IF NOT EXISTS package_version_snapshots (
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        source TEXT NOT NULL,
        package_name TEXT NOT NULL,
        version TEXT NOT NULL,
        snapshot_date TEXT NOT NULL,
        downloads_total INTEGER,
        downloads_day INTEGER,
        fetched_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
        PRIMARY KEY (project_id, source, package_name, version, snapshot_date)
      )`,
    ],
  ],
  [
    "fleet_enrollment_tokens",
    [
      `CREATE TABLE IF NOT EXISTS fleet_enrollment_tokens (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        created_by_user_id TEXT NOT NULL,
        label TEXT NOT NULL DEFAULT 'MDM Fleet Enrollment',
        token_prefix TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'active',
        max_devices INTEGER NOT NULL DEFAULT 1000,
        expires_at TEXT,
        last_used_at TEXT,
        created_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP)
      )`,
    ],
  ],
  [
    "fleet_devices",
    [
      `CREATE TABLE IF NOT EXISTS fleet_devices (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        enrollment_token_id TEXT REFERENCES fleet_enrollment_tokens(id) ON DELETE SET NULL,
        telemetry_key_id TEXT,
        hostname TEXT NOT NULL,
        os_platform TEXT NOT NULL,
        os_version TEXT,
        arch TEXT,
        cli_version TEXT NOT NULL DEFAULT '1.0.2',
        sdk_version TEXT,
        username TEXT,
        machine_fingerprint TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        revoked_at TEXT,
        revoked_by_user_id TEXT,
        last_seen_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
        enrolled_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_fleet_devices_org_status ON fleet_devices(organization_id, status, last_seen_at)`,
    ],
  ],
  [
    "org_policies",
    [
      `CREATE TABLE IF NOT EXISTS org_policies (
        organization_id TEXT PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
        enforce_pii_scrubbing INTEGER NOT NULL DEFAULT 1,
        approved_preset TEXT NOT NULL DEFAULT 'saas',
        approved_modules_json TEXT,
        mcp_allowed_tools_json TEXT,
        auto_sync_github_org INTEGER NOT NULL DEFAULT 0,
        github_org_login TEXT,
        updated_by_user_id TEXT,
        updated_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP)
      )`,
    ],
  ],
  [
    "project_dependency_nodes",
    [
      `CREATE TABLE IF NOT EXISTS project_dependency_nodes (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        ecosystem TEXT NOT NULL,
        package_name TEXT NOT NULL,
        version TEXT,
        relation TEXT NOT NULL DEFAULT 'transitive',
        edge_kind TEXT NOT NULL DEFAULT 'indirect',
        parent_package TEXT,
        source_file TEXT NOT NULL,
        license TEXT NOT NULL DEFAULT 'UNKNOWN',
        spdx_compliant INTEGER NOT NULL DEFAULT 0,
        advisory_count INTEGER NOT NULL DEFAULT 0,
        critical_count INTEGER NOT NULL DEFAULT 0,
        high_count INTEGER NOT NULL DEFAULT 0,
        medium_count INTEGER NOT NULL DEFAULT 0,
        low_count INTEGER NOT NULL DEFAULT 0,
        risk_score INTEGER NOT NULL DEFAULT 0,
        scorecard_overall_tenths INTEGER,
        source_repo TEXT,
        vulnerabilities_json TEXT,
        watchdog_json TEXT,
        last_scanned_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
        created_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_proj_dep_nodes_proj_risk ON project_dependency_nodes(project_id, risk_score, ecosystem)`,
    ],
  ],
  [
    "project_dependency_edges",
    [
      `CREATE TABLE IF NOT EXISTS project_dependency_edges (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        ecosystem TEXT NOT NULL,
        from_package TEXT NOT NULL,
        to_package TEXT NOT NULL,
        to_version TEXT,
        edge_kind TEXT NOT NULL DEFAULT 'transitive',
        source_file TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_proj_dep_edges_proj_from ON project_dependency_edges(project_id, from_package)`,
    ],
  ],
];

async function executeStatementsSafely(
  resolvedClient: typeof DefaultClientType,
  statements: string[]
): Promise<void> {
  if (statements.length === 0) return;
  if (typeof resolvedClient.batch === "function") {
    try {
      await resolvedClient.batch(statements, "write");
      return;
    } catch {
      // Fall back per statement so already-existing objects never abort remaining DDL
    }
  }
  for (const stmt of statements) {
    try {
      await resolvedClient.execute(stmt);
    } catch {
      // Ignore duplicate column / already exists errors cleanly
    }
  }
}

/**
 * Idempotently ensures Phase 4 columns and tables exist on live Turso/libSQL instances
 * using batched metadata inspection (<= 3 subrequests) to stay well within Cloudflare Workers limits.
 */
export async function ensurePhase4Schema(targetClient?: typeof DefaultClientType): Promise<void> {
  const isDefaultClient = !targetClient;
  if (isDefaultClient && ensured) return;
  if (isDefaultClient && inflight) return inflight;
  const run = (async () => {
    try {
      const resolvedClient = targetClient ?? (await import("@/db")).client;

      // Inspect existing tables, columns, and audit_logs indexes in a single HTTP roundtrip
      const inspectSql = [
        "SELECT 'table' AS kind, name AS tbl, '' AS col FROM sqlite_master WHERE type = 'table'",
        "SELECT 'idx' AS kind, name AS tbl, COALESCE(sql, '') AS col FROM sqlite_master WHERE type = 'index' AND tbl_name = 'audit_logs'",
        ...COLUMN_TABLES.map(
          (tbl) => `SELECT 'col' AS kind, '${tbl}' AS tbl, name AS col FROM pragma_table_info('${tbl}')`
        ),
      ].join(" UNION ALL ");

      const inspected = await resolvedClient.execute(inspectSql);

      const existingTables = new Set<string>();
      const existingAuditIndexes = new Map<string, string>();
      const existingColumns = new Map<string, Set<string>>();
      for (const tbl of COLUMN_TABLES) {
        existingColumns.set(tbl, new Set<string>());
      }

      for (const row of inspected.rows) {
        const kind = String(row.kind);
        const tbl = String(row.tbl);
        const col = String(row.col);
        if (kind === "table") {
          existingTables.add(tbl);
        } else if (kind === "idx") {
          existingAuditIndexes.set(tbl, col);
        } else if (kind === "col" && col) {
          existingColumns.get(tbl)?.add(col);
        }
      }

      const missingStatements: string[] = [];

      for (const [tbl, stmts] of TABLE_CREATES) {
        if (!existingTables.has(tbl)) {
          missingStatements.push(...stmts);
        }
      }

      let addedBillingCols = false;
      for (const [tbl, col, ddl] of COLUMN_MIGRATIONS) {
        const cols = existingColumns.get(tbl);
        if (cols && cols.size > 0 && !cols.has(col)) {
          missingStatements.push(`ALTER TABLE ${tbl} ADD COLUMN ${col} ${ddl}`);
          if (tbl === "billing_events") addedBillingCols = true;
        }
      }
      if (addedBillingCols) {
        missingStatements.push(
          `CREATE INDEX IF NOT EXISTS idx_billing_events_project_kind ON billing_events(project_id, event_kind, created_at)`,
          `CREATE INDEX IF NOT EXISTS idx_billing_events_app_user_hash ON billing_events(project_id, app_user_hash)`
        );
      }

      // Upgrade legacy audit_logs_user_seq_chain_idx (which lacked `AND organization_id IS NULL`)
      // so org-scoped audit chains starting at seq=1 never collide with a user's personal chain.
      if (existingTables.has("audit_logs")) {
        const userSeqIdxSql = existingAuditIndexes.get("audit_logs_user_seq_chain_idx");
        if (!userSeqIdxSql || !/organization_id\s+is\s+null/i.test(userSeqIdxSql)) {
          if (userSeqIdxSql !== undefined) {
            missingStatements.push(`DROP INDEX IF EXISTS audit_logs_user_seq_chain_idx`);
          }
          missingStatements.push(
            `CREATE UNIQUE INDEX IF NOT EXISTS audit_logs_user_seq_chain_idx ON audit_logs (user_id, seq) WHERE chain_version > 0 AND organization_id IS NULL`
          );
        }
        if (!existingAuditIndexes.has("audit_logs_org_seq_chain_idx")) {
          missingStatements.push(
            `CREATE UNIQUE INDEX IF NOT EXISTS audit_logs_org_seq_chain_idx ON audit_logs (organization_id, seq) WHERE chain_version > 0 AND organization_id IS NOT NULL`
          );
        }
      }

      if (missingStatements.length > 0) {
        await executeStatementsSafely(resolvedClient, missingStatements);
      }

      await ensureProjectsColumns(targetClient);
      await ensurePhase3Schema(targetClient);
      if (isDefaultClient) ensured = true;
    } finally {
      if (isDefaultClient) inflight = null;
    }
  })();
  if (isDefaultClient) inflight = run;
  return run;
}
