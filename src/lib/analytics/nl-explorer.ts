/**
 * Safe Natural-Language to Read-Only SQL Compiler & Guardrails
 * Translates natural analytical prompts into project-scoped parameterized SELECT SQL
 * and strictly blocks mutating, tautological, or cross-tenant SQL injection attempts.
 */

export interface CompiledNlQuery {
  intentLabel: string;
  sql: string;
  parameterizedSql: string;
  args: string[];
  columns: string[];
  description: string;
}

const ALLOWED_TELEMETRY_TABLES = new Set([
  "error_events",
  "mcp_tool_calls",
  "deployments",
  "daily_metrics",
  "pageviews",
]);

const FORBIDDEN_SQL_RE =
  /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|REPLACE|TRUNCATE|ATTACH|DETACH|PRAGMA|VACUUM|REINDEX|EXEC|EXECUTE|GRANT|REVOKE|MERGE|UNION|INTERSECT|EXCEPT|JOIN)\b/i;

function stripSingleQuotedLiterals(sql: string): string {
  return sql.replace(/'(?:''|[^'])*'/g, "''");
}

export function validateReadOnlySelectSql(sql: string): { valid: boolean; reason?: string } {
  const trimmed = sql.trim();
  if (!trimmed) return { valid: false, reason: "Empty SQL query" };
  // Strip single trailing semicolon for validation; forbid mid-query semicolons or SQL comments
  const withoutTrailingSemi = trimmed.replace(/;+$/, "");
  if (withoutTrailingSemi.includes(";")) {
    return { valid: false, reason: "Multiple SQL statements are not allowed" };
  }
  if (/--|\/\*/.test(withoutTrailingSemi)) {
    return { valid: false, reason: "SQL comments are rejected in read-only explorer queries" };
  }
  if (!/^SELECT\b/i.test(withoutTrailingSemi)) {
    return { valid: false, reason: "Only read-only SELECT queries are permitted" };
  }
  const structureOnly = stripSingleQuotedLiterals(withoutTrailingSemi);
  if (FORBIDDEN_SQL_RE.test(structureOnly)) {
    return { valid: false, reason: "Forbidden mutating or administrative SQL keyword detected" };
  }
  if (/\(\s*SELECT\b/i.test(structureOnly)) {
    return { valid: false, reason: "Subqueries are not allowed in read-only explorer queries" };
  }
  const fromMatch = structureOnly.match(/\bFROM\s+([a-zA-Z_][a-zA-Z0-9_]*)\b/i);
  if (!fromMatch || !ALLOWED_TELEMETRY_TABLES.has(fromMatch[1].toLowerCase())) {
    return {
      valid: false,
      reason: "Query must target a single allowlisted telemetry table",
    };
  }
  // Ensure project_id equality appears outside string literals and without OR bypasses
  if (!/\bWHERE\b[\s\S]*\bproject_id\s*=\s*(?:''|\?)/i.test(structureOnly)) {
    return { valid: false, reason: "All workspace queries must include project_id tenant scoping" };
  }
  if (/\bOR\b/i.test(structureOnly)) {
    return { valid: false, reason: "Boolean OR predicates are not allowed in scoped explorer queries" };
  }
  return { valid: true };
}

export function compileNlToSafeSql(prompt: string, projectId: string): CompiledNlQuery {
  const p = prompt.toLowerCase();
  const cleanProjectId = projectId.replace(/[^a-zA-Z0-9_-]/g, "");
  const safeProjLiteral = `'${cleanProjectId}'`;

  if (p.includes("crash") || p.includes("error") || p.includes("bug") || p.includes("route")) {
    const body = (whereExpr: string) =>
      `SELECT error_name, route_path, COUNT(*) AS hits, MAX(created_at) AS last_seen\nFROM error_events\nWHERE ${whereExpr}\nGROUP BY error_name, route_path\nORDER BY hits DESC\nLIMIT 15`;
    return {
      intentLabel: "Top Error Routes & Unresolved Crashes",
      sql: body(`project_id = ${safeProjLiteral}`),
      parameterizedSql: body("project_id = ?"),
      args: [cleanProjectId],
      columns: ["error_name", "route_path", "hits", "last_seen"],
      description: "Groups runtime crashes and route impact sorted by frequency.",
    };
  }

  if (p.includes("mcp") || p.includes("agent") || p.includes("ai") || p.includes("cost") || p.includes("token")) {
    const body = (whereExpr: string) =>
      `SELECT tool_name, outcome, COUNT(*) AS total_calls, ROUND(AVG(duration_ms), 2) AS avg_duration_ms\nFROM mcp_tool_calls\nWHERE ${whereExpr}\nGROUP BY tool_name, outcome\nORDER BY total_calls DESC\nLIMIT 15`;
    return {
      intentLabel: "MCP AI Agent Tool Usage & Latency",
      sql: body(`project_id = ${safeProjLiteral}`),
      parameterizedSql: body("project_id = ?"),
      args: [cleanProjectId],
      columns: ["tool_name", "outcome", "total_calls", "avg_duration_ms"],
      description: "Aggregates MCP tool invocation velocity and average execution latency.",
    };
  }

  if (p.includes("deploy") || p.includes("dora") || p.includes("release") || p.includes("rollback")) {
    const body = (whereExpr: string) =>
      `SELECT version, environment, status, commit_sha, created_at\nFROM deployments\nWHERE ${whereExpr}\nORDER BY created_at DESC\nLIMIT 20`;
    return {
      intentLabel: "Deployment Velocity & Stability",
      sql: body(`project_id = ${safeProjLiteral}`),
      parameterizedSql: body("project_id = ?"),
      args: [cleanProjectId],
      columns: ["version", "environment", "status", "commit_sha", "created_at"],
      description: "Lists recent deployments and release health status for DORA tracking.",
    };
  }

  if (p.includes("package") || p.includes("download") || p.includes("npm") || p.includes("pypi")) {
    const body = (whereExpr: string) =>
      `SELECT date, source, metric_type, SUM(value) AS downloads\nFROM daily_metrics\nWHERE ${whereExpr}\nGROUP BY date, source, metric_type\nORDER BY date DESC\nLIMIT 30`;
    return {
      intentLabel: "Package Registry Daily Downloads",
      sql: body(`project_id = ${safeProjLiteral}`),
      parameterizedSql: body("project_id = ?"),
      args: [cleanProjectId],
      columns: ["date", "source", "metric_type", "downloads"],
      description: "Daily download velocity snapshots across connected package ecosystems.",
    };
  }

  const body = (whereExpr: string) =>
    `SELECT substr(created_at, 1, 10) AS day, country, COUNT(*) AS events, COUNT(DISTINCT visitor_id) AS unique_users\nFROM pageviews\nWHERE ${whereExpr}\nGROUP BY day, country\nORDER BY day DESC, events DESC\nLIMIT 25`;
  return {
    intentLabel: "Daily Active Sessions & Geographic Traffic",
    sql: body(`project_id = ${safeProjLiteral}`),
    parameterizedSql: body("project_id = ?"),
    args: [cleanProjectId],
    columns: ["day", "country", "events", "unique_users"],
    description: "Privacy-safe DAU, country distribution, and pageview breakdown.",
  };
}
