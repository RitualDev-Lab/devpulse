/**
 * Safe Natural-Language to Read-Only SQL Compiler & AST Guardrails.
 * Translates natural analytical prompts into project-scoped parameterized SELECT SQL
 * and enforces structural AST validation via `node-sql-parser` (SQLite dialect).
 */

import { Parser } from "node-sql-parser/build/sqlite";

export interface CompiledNlQuery {
  intentLabel: string;
  sql: string;
  parameterizedSql: string;
  args: string[];
  columns: string[];
  description: string;
}

export interface ValidateSqlOptions {
  expectedProjectId?: string;
  maxLimit?: number;
}

export interface ValidateSqlResult {
  valid: boolean;
  reason?: string;
  limit?: number;
  table?: string;
}

export const DEFAULT_EXPLORE_MAX_LIMIT = 50;
export const DEFAULT_EXPLORE_TIMEOUT_MS = 2500;

/** Detect cross-signal anomaly questions that need the shared time-series service, not SQL. */
export function isAnomalyNlPrompt(prompt: string): boolean {
  return /\b(anomal(?:y|ies)|anomalous|outlier|spike|surge|abnormal(?:ity|ities)?|unusual|unexpected|cross[\s-]?signal)\b/i.test(prompt);
}

/** Only treat an explicitly requested 14–90-day baseline/lookback as an override. */
export function extractAnomalyBaselineDays(prompt: string, defaultDays = 28): number {
  const match = prompt.match(/\b(?:baseline|lookback)(?:\s+of|\s+for)?\s+(\d{1,3})\s*(?:-\s*)?days?\b|\b(\d{1,3})\s*(?:-\s*)?days?\s+(?:baseline|lookback)\b|\b(?:last|past|previous|preceding)\s+(\d{1,3})\s+days?\b/i);
  const requested = Number(match?.[1] ?? match?.[2] ?? match?.[3]);
  return Number.isInteger(requested) && requested >= 14 && requested <= 90 ? requested : defaultDays;
}

const ALLOWED_TELEMETRY_TABLES = new Set([
  "error_events",
  "mcp_tool_calls",
  "deployments",
  "daily_metrics",
  "pageviews",
  "unified_events",
  "otel_spans",
]);

const FORBIDDEN_FUNCTIONS = new Set([
  "load_extension",
  "randomblob",
  "zeroblob",
  "sqlite_version",
  "sqlite_source_id",
  "sqlite_compileoption_get",
  "sqlite_compileoption_used",
  "fts5",
]);

const sqliteParser = new Parser();

interface AstNode {
  type?: string;
  with?: unknown;
  distinct?: unknown;
  into?: unknown;
  for_update?: unknown;
  _next?: unknown;
  set_op?: unknown;
  from?: Array<{
    db?: string | null;
    table?: string | null;
    as?: string | null;
    join?: string | null;
    expr?: unknown;
  }> | null;
  columns?: unknown;
  where?: AstNode | null;
  groupby?: unknown;
  having?: AstNode | null;
  orderby?: unknown;
  limit?: {
    seperator?: string;
    value?: Array<{ type?: string; value?: unknown }>;
  } | null;
  operator?: string;
  left?: AstNode;
  right?: AstNode;
  name?: string | { name?: Array<{ value?: string }> };
  args?: { value?: AstNode[]; expr?: AstNode } | AstNode[];
  column?: string | { expr?: { value?: string } };
  table?: string | null;
  value?: unknown;
  ast?: unknown;
  expr?: AstNode;
}

function getColumnName(node: AstNode | undefined): string | null {
  if (!node || node.type !== "column_ref") return null;
  if (typeof node.column === "string") return node.column.toLowerCase();
  const exprVal = node.column?.expr?.value;
  return typeof exprVal === "string" ? exprVal.toLowerCase() : null;
}

function isStaticProjectScopeValue(
  node: AstNode | undefined,
  expectedProjectId?: string
): boolean {
  if (!node) return false;
  if (node.type === "origin" && node.value === "?") {
    return true;
  }
  if (node.type === "single_quote_string" && typeof node.value === "string") {
    if (!node.value.trim()) return false;
    return expectedProjectId ? node.value === expectedProjectId : true;
  }
  return false;
}

function isTautologyBinary(node: AstNode): boolean {
  if (!node.left || !node.right) return false;
  if (node.left.type === "number" && node.right.type === "number") {
    return true;
  }
  if (
    node.left.type === "single_quote_string" &&
    node.right.type === "single_quote_string" &&
    node.left.value === node.right.value
  ) {
    return true;
  }
  const lCol = getColumnName(node.left);
  const rCol = getColumnName(node.right);
  return Boolean(lCol && rCol && lCol === rCol);
}

/** Recursively inspects SQLite AST expressions for subqueries, OR bypasses, dangerous calls, and tautologies. */
function inspectExpressionAst(node: unknown, depth = 0): string | null {
  if (!node || typeof node !== "object") return null;
  if (depth > 25) return "SQL expression exceeds maximum AST depth";

  if (Array.isArray(node)) {
    for (const item of node) {
      const err = inspectExpressionAst(item, depth + 1);
      if (err) return err;
    }
    return null;
  }

  const ast = node as AstNode;
  if (ast.type === "select" || ast.ast) {
    return "Subqueries are not allowed in read-only explorer queries";
  }
  if (ast.type === "binary_expr") {
    const op = String(ast.operator || "").toUpperCase();
    if (op === "OR" || op === "||") {
      return "Boolean OR predicates are not allowed in scoped explorer queries";
    }
    if (op === "=" && isTautologyBinary(ast)) {
      return "Constant or self-referential tautologies are rejected";
    }
  }
  if (ast.type === "function" || ast.type === "aggr_func") {
    const fnNameRaw =
      typeof ast.name === "string"
        ? ast.name
        : ast.name?.name?.[0]?.value || "";
    const fnName = fnNameRaw.toLowerCase();
    if (fnName && FORBIDDEN_FUNCTIONS.has(fnName)) {
      return `Disallowed SQL function '${fnName}'`;
    }
  }

  for (const val of Object.values(ast)) {
    if (val && typeof val === "object") {
      const err = inspectExpressionAst(val, depth + 1);
      if (err) return err;
    }
  }
  return null;
}

/** Confirms that top-level conjunctive WHERE predicates pin `project_id` to a static value or `?`. */
function hasConjunctiveProjectScope(
  whereNode: AstNode | null | undefined,
  expectedProjectId?: string
): boolean {
  if (!whereNode) return false;
  if (whereNode.type === "binary_expr") {
    const op = String(whereNode.operator || "").toUpperCase();
    if (op === "AND") {
      return (
        hasConjunctiveProjectScope(whereNode.left, expectedProjectId) ||
        hasConjunctiveProjectScope(whereNode.right, expectedProjectId)
      );
    }
    if (op === "=") {
      const leftIsProj = getColumnName(whereNode.left) === "project_id";
      const rightIsProj = getColumnName(whereNode.right) === "project_id";
      if (leftIsProj && isStaticProjectScopeValue(whereNode.right, expectedProjectId)) {
        return true;
      }
      if (rightIsProj && isStaticProjectScopeValue(whereNode.left, expectedProjectId)) {
        return true;
      }
    }
  }
  return false;
}

function validateAstLimit(
  limitNode: AstNode["limit"],
  maxLimit: number
): { ok: true; limit: number } | { ok: false; reason: string } {
  const values = limitNode?.value;
  if (!limitNode || !Array.isArray(values) || values.length === 0) {
    return { ok: false, reason: `Read-only explorer queries must specify an explicit LIMIT <= ${maxLimit}` };
  }
  if (values.length > 2) {
    return { ok: false, reason: "Invalid LIMIT clause" };
  }
  // Support `LIMIT <count>` or `LIMIT <offset>, <count>` or `LIMIT <count> OFFSET <offset>`
  let countNode = values[0];
  let offsetNode: { type?: string; value?: unknown } | undefined;
  if (values.length === 2) {
    const sep = String(limitNode.seperator || "").trim().toLowerCase();
    if (sep === "offset") {
      countNode = values[0];
      offsetNode = values[1];
    } else {
      offsetNode = values[0];
      countNode = values[1];
    }
  }
  if (countNode?.type !== "number" || typeof countNode.value !== "number" || !Number.isInteger(countNode.value)) {
    return { ok: false, reason: "LIMIT must be a static positive integer" };
  }
  if (countNode.value < 1 || countNode.value > maxLimit) {
    return { ok: false, reason: `LIMIT must be between 1 and ${maxLimit}` };
  }
  if (offsetNode) {
    if (
      offsetNode.type !== "number" ||
      typeof offsetNode.value !== "number" ||
      !Number.isInteger(offsetNode.value) ||
      offsetNode.value < 0 ||
      offsetNode.value > 1000
    ) {
      return { ok: false, reason: "OFFSET must be an integer between 0 and 1000" };
    }
  }
  return { ok: true, limit: countNode.value };
}

/**
 * Parses and validates read-only analytics SQL using SQLite AST inspection
 * (single SELECT statement, allowlisted table, conjunctive tenant `project_id` scope, bounded LIMIT).
 */
export function validateReadOnlySelectSql(
  sql: string,
  options: ValidateSqlOptions = {}
): ValidateSqlResult {
  const trimmed = sql.trim();
  if (!trimmed) return { valid: false, reason: "Empty SQL query" };

  const maxLimit = options.maxLimit ?? DEFAULT_EXPLORE_MAX_LIMIT;
  const withoutTrailingSemi = trimmed.replace(/;+$/, "");
  if (withoutTrailingSemi.includes(";")) {
    return { valid: false, reason: "Multiple SQL statements are not allowed" };
  }
  if (/--|\/\*/.test(withoutTrailingSemi)) {
    return { valid: false, reason: "SQL comments are rejected in read-only explorer queries" };
  }

  let parsedAst: unknown;
  try {
    parsedAst = sqliteParser.astify(withoutTrailingSemi, { database: "sqlite" });
  } catch {
    return { valid: false, reason: "SQL failed strict SQLite AST parsing" };
  }

  if (Array.isArray(parsedAst)) {
    if (parsedAst.length !== 1) {
      return { valid: false, reason: "Multiple SQL statements are not allowed" };
    }
    parsedAst = parsedAst[0];
  }

  const ast = parsedAst as AstNode | null;
  if (!ast || typeof ast !== "object" || ast.type !== "select") {
    return { valid: false, reason: "Only read-only SELECT queries are permitted" };
  }
  if (ast._next || ast.set_op) {
    return { valid: false, reason: "Set operations (UNION/INTERSECT/EXCEPT) are not allowed" };
  }
  if (ast.with) {
    return { valid: false, reason: "CTEs (WITH clauses) are not allowed in explorer queries" };
  }
  if (ast.into || ast.for_update) {
    return { valid: false, reason: "SELECT INTO and locking clauses are not allowed" };
  }
  if (!Array.isArray(ast.from) || ast.from.length !== 1) {
    return { valid: false, reason: "Query must target a single allowlisted telemetry table" };
  }

  const fromEntry = ast.from[0];
  if (fromEntry.join || fromEntry.expr || fromEntry.db) {
    return { valid: false, reason: "Joins, subqueries, and cross-database qualifiers are not allowed" };
  }

  const tableName = String(fromEntry.table || "").toLowerCase();
  if (!ALLOWED_TELEMETRY_TABLES.has(tableName)) {
    return {
      valid: false,
      reason: "Query must target a single allowlisted telemetry table",
    };
  }

  // Reject top-level wildcard `SELECT *` / `table.*` while preserving aggregate `COUNT(*)`
  const hasTopLevelWildcard =
    ast.columns === "*" ||
    (Array.isArray(ast.columns) &&
      ast.columns.some(
        (c) =>
          c &&
          typeof c === "object" &&
          (c as { expr?: AstNode }).expr?.type === "column_ref" &&
          getColumnName((c as { expr?: AstNode }).expr) === "*"
      ));
  if (hasTopLevelWildcard) {
    return { valid: false, reason: "Wildcard SELECT * is not allowed; select explicit columns" };
  }

  const colErr = inspectExpressionAst(ast.columns);
  if (colErr) return { valid: false, reason: colErr };

  const whereErr = inspectExpressionAst(ast.where);
  if (whereErr) return { valid: false, reason: whereErr };

  const groupErr = inspectExpressionAst(ast.groupby);
  if (groupErr) return { valid: false, reason: groupErr };

  const havingErr = inspectExpressionAst(ast.having);
  if (havingErr) return { valid: false, reason: havingErr };

  const orderErr = inspectExpressionAst(ast.orderby);
  if (orderErr) return { valid: false, reason: orderErr };

  if (!hasConjunctiveProjectScope(ast.where, options.expectedProjectId)) {
    return { valid: false, reason: "All workspace queries must include project_id tenant scoping" };
  }

  const limitCheck = validateAstLimit(ast.limit, maxLimit);
  if (!limitCheck.ok) {
    return { valid: false, reason: limitCheck.reason };
  }

  return { valid: true, limit: limitCheck.limit, table: tableName };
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

/**
 * Validates and parameterizes user-authored read-only SQL through the SQLite AST guard
 * (enforces single SELECT, allowlisted telemetry table, conjunctive `project_id = '<id>'`, and LIMIT <= maxLimit).
 */
export function compileSandboxedCustomSql(
  rawSql: string,
  projectId: string,
  maxLimit = 100,
): {
  ok: true;
  sql: string;
  parameterizedSql: string;
  args: string[];
  table: string;
} | {
  ok: false;
  error: string;
} {
  const cleanProjectId = projectId.replace(/[^a-zA-Z0-9_-]/g, "");
  const trimmed = rawSql.trim().replace(/;+$/, "");
  const check = validateReadOnlySelectSql(trimmed, {
    expectedProjectId: cleanProjectId,
    maxLimit,
  });
  if (!check.valid || !check.table) {
    return { ok: false, error: check.reason || "Custom SQL rejected by AST read-only guard" };
  }

  // Bind the verified project_id literal into a positional placeholder so execution uses bound parameters
  const escapedId = cleanProjectId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const scopedRegex = new RegExp(`project_id\\s*=\\s*(['"])${escapedId}\\1`, "i");
  if (!scopedRegex.test(trimmed)) {
    return { ok: false, error: `Query must filter with project_id = '${cleanProjectId}'` };
  }
  const parameterizedSql = trimmed.replace(scopedRegex, "project_id = ?");
  const paramCheck = validateReadOnlySelectSql(parameterizedSql, { maxLimit });
  if (!paramCheck.valid) {
    return { ok: false, error: paramCheck.reason || "Parameterized SQL failed AST verification" };
  }

  return {
    ok: true,
    sql: trimmed,
    parameterizedSql,
    args: [cleanProjectId],
    table: check.table,
  };
}
