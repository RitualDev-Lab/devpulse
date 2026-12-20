export const DEVPULSE_MCP_TOOLS = [
  "list_crashes",
  "triage_crash",
  "get_incident_timeline",
  "list_traces",
  "check_uptime",
  "get_feedback",
  "get_analytics",
  "get_anomalies",
] as const;
export type DevPulseMcpTool = (typeof DEVPULSE_MCP_TOOLS)[number];

const MCP_TOOL_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/;

/**
 * Validates and normalizes any MCP tool name (built-in DevPulse tools or external repo custom tools).
 */
export function normalizeMcpToolName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!MCP_TOOL_NAME_PATTERN.test(trimmed)) return null;
  return trimmed;
}

export function isBuiltinDevPulseMcpTool(toolName: string): toolName is DevPulseMcpTool {
  return DEVPULSE_MCP_TOOLS.includes(toolName as DevPulseMcpTool);
}

/**
 * Validates an `allowedTools` update payload from API callers (null = allow all, string[] = explicit allowlist).
 */
export function sanitizeMcpAllowedToolsInput(
  raw: unknown,
  options?: { allowCustom?: boolean }
): string[] | null | "invalid" {
  if (raw === null) return null;
  if (!Array.isArray(raw) || raw.length > 200) return "invalid";
  const allowCustom = options?.allowCustom === true;
  const normalized: string[] = [];
  for (const item of raw) {
    const clean = normalizeMcpToolName(item);
    if (!clean) return "invalid";
    if (!allowCustom && !isBuiltinDevPulseMcpTool(clean)) return "invalid";
    normalized.push(clean);
  }
  return Array.from(new Set(normalized));
}

export function parseMcpToolAllowlist(
  raw: string | null,
  options?: { allowCustom?: boolean }
): string[] | null {
  if (raw === null) return null;
  const allowCustom = options?.allowCustom === true;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    for (const value of parsed) {
      const clean = normalizeMcpToolName(value);
      if (!clean) continue;
      if (!allowCustom && !isBuiltinDevPulseMcpTool(clean)) continue;
      seen.add(clean);
    }
    return Array.from(seen);
  } catch {
    return [];
  }
}
