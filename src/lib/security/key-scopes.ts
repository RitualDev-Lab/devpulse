import { NextResponse } from "next/server";

export type ApiKeyScope = "ingest_only" | "read_write" | "defense_write" | "admin";

export type KeyRequiredCapability =
  | "ingest"
  | "read"
  | "defense_write"
  | "explore"
  | "privacy_export"
  | "admin";

export interface MinimalRequestLike {
  headers: Pick<Headers, "get">;
}

/** Extracts a bearer or `x-devpulse-key` header token cleanly from a request. */
export function extractRequestApiKey(req: MinimalRequestLike): string {
  const authHeader = req.headers.get("authorization") || "";
  const bearer = /^Bearer\s+(.+)$/i.exec(authHeader)?.[1]?.trim();
  if (bearer) return bearer;
  const headerKey = req.headers.get("x-devpulse-key")?.trim();
  return headerKey || "";
}

/**
 * Infers the effective key scope from persisted metadata and prefix convention.
 * Browser/CLI telemetry keys (`dp_live_*`, `dp_pub_*`, legacy tokens) strictly default to `ingest_only`.
 */
export function normalizeApiKeyScope(scope?: string | null, rawKey?: string | null): ApiKeyScope {
  const s = (scope || "").trim().toLowerCase();
  if (s === "read_write" || s === "defense_write" || s === "admin" || s === "ingest_only") {
    return s;
  }
  const key = (rawKey || "").trim();
  if (key.startsWith("dp_adm_")) return "admin";
  if (key.startsWith("dp_def_")) return "defense_write";
  if (key.startsWith("dp_rw_")) return "read_write";
  return "ingest_only";
}

/**
 * Evaluates whether an API key with `keyScope` is authorized for `capability`.
 * Write-only ingestion keys (`ingest_only`) are strictly rejected from read, defense, explore, and export capabilities.
 */
export function canKeySatisfyCapability(
  keyScope: ApiKeyScope,
  capability: KeyRequiredCapability
): boolean {
  switch (capability) {
    case "ingest":
      return true;
    case "read":
      return keyScope === "read_write" || keyScope === "admin";
    case "defense_write":
      return keyScope === "defense_write" || keyScope === "admin";
    case "explore":
    case "privacy_export":
      return false;
    case "admin":
      return keyScope === "admin";
    default:
      return false;
  }
}

export function buildWriteOnlyKeyForbiddenResponse(capability: KeyRequiredCapability): NextResponse {
  return NextResponse.json(
    {
      error: `Forbidden: write-only ingestion API keys cannot access '${capability}' endpoints. Use an authenticated workspace session or an appropriately scoped token.`,
      code: "WRITE_ONLY_KEY_FORBIDDEN",
      capability,
    },
    { status: 403 }
  );
}
