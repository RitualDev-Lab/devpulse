/**
 * Optional alert scope. `release` matches events whose version equals the value; `issue` matches
 * the crash fingerprint. Null scope means the whole project.
 */
export type AlertScopeType = "release" | "issue";

export interface AlertScope {
  scopeType: AlertScopeType | null;
  scopeValue: string | null;
}

export const ALERT_SCOPE_VALUE_MAX = 200;

/** Only these rule types can be scoped. Other rule types reject a scope at create time. */
export const SCOPABLE_RULE_TYPES: ReadonlySet<string> = new Set(["crash_rate", "session_impact", "affected_users"]);

export function parseAlertScope(input: {
  scopeType?: unknown;
  scopeValue?: unknown;
}): { ok: true; scope: AlertScope } | { ok: false; error: string } {
  const rawType = input.scopeType == null || input.scopeType === "" ? null : String(input.scopeType);
  const rawValue = input.scopeValue == null ? "" : String(input.scopeValue).trim().slice(0, ALERT_SCOPE_VALUE_MAX);
  if (rawType === null) {
    if (rawValue) return { ok: false, error: "scopeValue requires scopeType" };
    return { ok: true, scope: { scopeType: null, scopeValue: null } };
  }
  if (rawType !== "release" && rawType !== "issue") {
    return { ok: false, error: "scopeType must be release or issue" };
  }
  if (!rawValue) return { ok: false, error: "scopeValue is required when scopeType is set" };
  return { ok: true, scope: { scopeType: rawType, scopeValue: rawValue } };
}

export function describeAlertScope(scope: AlertScope): string {
  if (!scope.scopeType || !scope.scopeValue) return "whole project";
  return scope.scopeType === "release"
    ? `release ${scope.scopeValue}`
    : `issue ${scope.scopeValue}`;
}

export function errorMatchesScope(
  event: { version: string | null; fingerprint: string | null },
  scope: AlertScope
): boolean {
  if (!scope.scopeType) return true;
  if (scope.scopeType === "release") return event.version === scope.scopeValue;
  return event.fingerprint === scope.scopeValue;
}
