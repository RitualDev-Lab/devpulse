import type { client as DefaultClientType } from "@/db";
import { ensureProjectsColumns } from "./ensure-projects-columns";
import { ensurePhase3Schema } from "./ensure-phase3-schema";

let ensured = false;
let inflight: Promise<void> | null = null;

const MIGRATION_STATEMENTS = [
  `ALTER TABLE pageviews ADD COLUMN trace_id TEXT`,
  `ALTER TABLE billing_events ADD COLUMN project_id TEXT REFERENCES projects(id) ON DELETE SET NULL`,
  `ALTER TABLE billing_events ADD COLUMN subscription_id TEXT`,
  `ALTER TABLE billing_events ADD COLUMN event_kind TEXT`,
  `CREATE INDEX IF NOT EXISTS idx_billing_events_project_kind ON billing_events(project_id, event_kind, created_at)`,
  `ALTER TABLE billing_events ADD COLUMN customer_user_hash TEXT`,
  `ALTER TABLE billing_events ADD COLUMN app_user_hash TEXT`,
  `CREATE INDEX IF NOT EXISTS idx_billing_events_app_user_hash ON billing_events(project_id, app_user_hash)`,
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
  `ALTER TABLE user_acquisitions ADD COLUMN landing_path TEXT`,
  `ALTER TABLE mcp_tool_calls ADD COLUMN trace_id TEXT`,
  `ALTER TABLE mcp_tool_calls ADD COLUMN model TEXT`,
  `ALTER TABLE mcp_tool_calls ADD COLUMN input_tokens INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE mcp_tool_calls ADD COLUMN output_tokens INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE mcp_tool_calls ADD COLUMN cost_micro_usd INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE mcp_tool_calls ADD COLUMN attributed_revenue_usd INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE telemetry_keys ADD COLUMN scope TEXT NOT NULL DEFAULT 'ingest_only'`,
  `ALTER TABLE users ADD COLUMN extra_events_millions INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE error_events ADD COLUMN trace_id TEXT`,
  `ALTER TABLE error_events ADD COLUMN ai_group_key TEXT`,
  `ALTER TABLE error_events ADD COLUMN ai_group_title TEXT`,
  `ALTER TABLE error_events ADD COLUMN ai_root_cause TEXT`,
  `ALTER TABLE error_events ADD COLUMN ai_fix_suggestion TEXT`,
  `ALTER TABLE error_events ADD COLUMN ai_code_snippet TEXT`,
  `ALTER TABLE error_events ADD COLUMN is_regression INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE error_events ADD COLUMN affected_users_count INTEGER NOT NULL DEFAULT 1`,
  `ALTER TABLE error_events ADD COLUMN country_code TEXT`,
  `ALTER TABLE error_events ADD COLUMN route_path TEXT`,
  `ALTER TABLE error_events ADD COLUMN estimated_lost_revenue_cents INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE error_events ADD COLUMN impact_score INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE error_events ADD COLUMN platform TEXT NOT NULL DEFAULT 'web'`,
  `ALTER TABLE error_events ADD COLUMN error_category TEXT NOT NULL DEFAULT 'exception'`,
  `ALTER TABLE error_events ADD COLUMN device_model TEXT`,
  `ALTER TABLE error_events ADD COLUMN app_build TEXT`,
  `ALTER TABLE error_events ADD COLUMN flag_key TEXT`,
  `ALTER TABLE error_events ADD COLUMN flag_variant TEXT`,
  `ALTER TABLE error_events ADD COLUMN flag_user_hash TEXT`,
  `ALTER TABLE error_events ADD COLUMN github_issue_number INTEGER`,
  `ALTER TABLE error_events ADD COLUMN github_issue_url TEXT`,
  `ALTER TABLE error_events ADD COLUMN github_pr_number INTEGER`,
  `ALTER TABLE error_events ADD COLUMN github_pr_url TEXT`,
  `ALTER TABLE error_events ADD COLUMN pending_symbolication INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE error_events ADD COLUMN symbolicated_trace TEXT`,
  `ALTER TABLE audit_logs ADD COLUMN workspace_id TEXT`,
  `ALTER TABLE audit_logs ADD COLUMN seq INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE audit_logs ADD COLUMN prev_hash TEXT`,
  `ALTER TABLE audit_logs ADD COLUMN entry_hash TEXT`,
  `ALTER TABLE audit_logs ADD COLUMN chain_version INTEGER NOT NULL DEFAULT 0`,
  `CREATE TABLE IF NOT EXISTS ingest_idempotency (
    idempotency_key TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    event_id TEXT,
    created_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP)
  )`,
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
  `DELETE FROM error_events WHERE project_id = 'prj_ritual_core' AND (error_name IN ('VerificationTestError', 'SessionVerificationError') OR message LIKE '%Automated post-deploy%' OR message LIKE '%Simulated telemetry beacon%')`,
  `UPDATE projects SET docker_image = NULL WHERE id = 'prj_ritual_core' AND (docker_image IN ('node', 'alpine', 'python', 'golang', 'rust', 'ubuntu', 'debian', 'nginx') OR docker_image LIKE 'library/%')`,
  `DELETE FROM project_snapshots WHERE project_id = 'prj_ritual_core' AND snapshot_key = 'docker' AND (payload_json LIKE '%"library"%' OR payload_json LIKE '%"node"%' OR payload_json LIKE '%12595292%')`,
];

/**
 * Idempotently ensures Phase 4 columns and tables exist on live Turso/libSQL instances
 * even before a manual `drizzle-kit push` is executed. Runs at most once per Worker isolate.
 */
export async function ensurePhase4Schema(targetClient?: typeof DefaultClientType): Promise<void> {
  const isDefaultClient = !targetClient;
  if (isDefaultClient && ensured) return;
  if (isDefaultClient && inflight) return inflight;
  const run = (async () => {
    try {
      const resolvedClient = targetClient ?? (await import("@/db")).client;
      for (const stmt of MIGRATION_STATEMENTS) {
        try {
          await resolvedClient.execute(stmt);
        } catch {
          // Ignore duplicate column / already exists errors cleanly
        }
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
