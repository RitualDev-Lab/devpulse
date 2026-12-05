/**
 * Unified event contract (v1): one validated envelope for every signal DevPulse stores in
 * the unified data plane — errors, pageviews, downloads, revenue and custom events.
 *
 * Privacy rules enforced here, not left to callers:
 * - No IP address field exists. Unknown top-level fields are rejected, so an IP or email
 *   cannot be stored by accident.
 * - `visitorId` must be a pseudonymous id supplied by the client (e.g. a hashed id); it is never derived from raw network data here.
 * - Paths are reduced to their pathname; query strings and fragments (which often carry tokens) are dropped.
 * - Free text is passed through the telemetry scrubber before it is stored.
 */
import { SENSITIVE_KEY_RE, scrubTelemetryText } from "../security/ingest-scrub";

export const UNIFIED_EVENT_KINDS = ["error", "pageview", "download", "revenue", "custom"] as const;
export type UnifiedEventKind = (typeof UNIFIED_EVENT_KINDS)[number];

export interface UnifiedEvent {
  id: string;
  kind: UnifiedEventKind;
  name: string;
  occurredAt: string;
  visitorId: string | null;
  path: string | null;
  release: string | null;
  environment: string | null;
  /** Revenue only: integer minor units (e.g. cents). */
  amountMinor: number | null;
  /** Revenue only: ISO 4217 code. */
  currency: string | null;
  properties: Record<string, string | number | boolean>;
}

export type UnifiedEventResult = { ok: true; event: UnifiedEvent } | { ok: false; error: string };

export const MAX_BATCH_EVENTS = 100;
export const MAX_BACKDATE_DAYS = 90;
export const MAX_FUTURE_SKEW_MS = 5 * 60_000;
const MAX_NAME_LENGTH = 128;
const MAX_PATH_LENGTH = 512;
const MAX_PROPERTY_KEYS = 20;
const MAX_PROPERTY_STRING_LENGTH = 256;
const MAX_PROPERTIES_JSON_BYTES = 4096;
const MAX_AMOUNT_MINOR = 1_000_000_000_000;

const ALLOWED_FIELDS = new Set([
  "id",
  "kind",
  "name",
  "occurredAt",
  "visitorId",
  "path",
  "release",
  "environment",
  "amountMinor",
  "currency",
  "properties",
]);

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const PROPERTY_KEY_RE = /^[A-Za-z0-9_.-]{1,64}$/;
const CURRENCY_RE = /^[A-Z]{3}$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalString(
  value: unknown,
  field: string,
  maxLength: number,
  pattern?: RegExp
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (value === undefined || value === null || value === "") return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false, error: `${field} must be a string` };
  const trimmed = value.trim();
  if (trimmed.length > maxLength) return { ok: false, error: `${field} exceeds ${maxLength} characters` };
  if (pattern && !pattern.test(trimmed)) return { ok: false, error: `${field} has an invalid format` };
  return { ok: true, value: trimmed };
}

function normalizePath(value: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (value === undefined || value === null || value === "") return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false, error: "path must be a string" };
  let pathname: string;
  if (/^https?:\/\//i.test(value.trim())) {
    try {
      pathname = new URL(value.trim()).pathname;
    } catch {
      return { ok: false, error: "path is not a valid URL" };
    }
  } else {
    pathname = value.split(/[?#]/, 1)[0] ?? "";
    if (!pathname.startsWith("/")) return { ok: false, error: "path must start with /" };
  }
  if (!pathname.startsWith("/")) pathname = `/${pathname}`;
  if (pathname.length > MAX_PATH_LENGTH) return { ok: false, error: `path exceeds ${MAX_PATH_LENGTH} characters` };
  return { ok: true, value: pathname };
}

function normalizeOccurredAt(
  value: unknown,
  now: Date
): { ok: true; value: string } | { ok: false; error: string } {
  if (value === undefined || value === null || value === "") return { ok: true, value: now.toISOString() };
  if (typeof value !== "string") return { ok: false, error: "occurredAt must be an ISO-8601 string" };
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return { ok: false, error: "occurredAt is not a valid date" };
  if (parsed.getTime() > now.getTime() + MAX_FUTURE_SKEW_MS) {
    return { ok: false, error: "occurredAt is in the future" };
  }
  if (parsed.getTime() < now.getTime() - MAX_BACKDATE_DAYS * 86_400_000) {
    return { ok: false, error: `occurredAt is older than ${MAX_BACKDATE_DAYS} days` };
  }
  return { ok: true, value: parsed.toISOString() };
}

function normalizeProperties(
  value: unknown
): { ok: true; value: Record<string, string | number | boolean> } | { ok: false; error: string } {
  if (value === undefined || value === null) return { ok: true, value: {} };
  if (!isPlainObject(value)) return { ok: false, error: "properties must be an object" };
  const entries = Object.entries(value);
  if (entries.length > MAX_PROPERTY_KEYS) return { ok: false, error: `properties allows at most ${MAX_PROPERTY_KEYS} keys` };
  const out: Record<string, string | number | boolean> = {};
  for (const [key, raw] of entries) {
    if (!PROPERTY_KEY_RE.test(key)) return { ok: false, error: `property key "${key}" has an invalid format` };
    if (SENSITIVE_KEY_RE.test(key)) {
      out[key] = "[REDACTED]";
      continue;
    }
    if (typeof raw === "string") {
      if (raw.length > MAX_PROPERTY_STRING_LENGTH) {
        return { ok: false, error: `property "${key}" exceeds ${MAX_PROPERTY_STRING_LENGTH} characters` };
      }
      out[key] = scrubTelemetryText(raw);
    } else if (typeof raw === "number") {
      if (!Number.isFinite(raw)) return { ok: false, error: `property "${key}" must be finite` };
      out[key] = raw;
    } else if (typeof raw === "boolean") {
      out[key] = raw;
    } else {
      return { ok: false, error: `property "${key}" must be a string, number or boolean` };
    }
  }
  if (JSON.stringify(out).length > MAX_PROPERTIES_JSON_BYTES) {
    return { ok: false, error: `properties exceed ${MAX_PROPERTIES_JSON_BYTES} bytes` };
  }
  return { ok: true, value: out };
}

/** Validates and normalizes one event. Pure: `now` and `newId` are injected for testability. */
export function validateUnifiedEvent(
  raw: unknown,
  options: { now?: Date; newId?: () => string } = {}
): UnifiedEventResult {
  const now = options.now ?? new Date();
  const newId = options.newId ?? (() => `evt_${crypto.randomUUID().replace(/-/g, "")}`);

  if (!isPlainObject(raw)) return { ok: false, error: "event must be an object" };
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_FIELDS.has(key)) {
      const hint = /ip|email/i.test(key) ? " (personal data is not accepted in events)" : "";
      return { ok: false, error: `unknown field "${key}"${hint}` };
    }
  }

  if (typeof raw.kind !== "string" || !(UNIFIED_EVENT_KINDS as readonly string[]).includes(raw.kind)) {
    return { ok: false, error: `kind must be one of ${UNIFIED_EVENT_KINDS.join(", ")}` };
  }
  const kind = raw.kind as UnifiedEventKind;

  const name = optionalString(raw.name, "name", MAX_NAME_LENGTH);
  if (!name.ok) return name;
  if (!name.value) return { ok: false, error: "name is required" };
  const cleanName = scrubTelemetryText(name.value);

  let id: string;
  if (raw.id === undefined || raw.id === null || raw.id === "") {
    id = newId();
  } else if (typeof raw.id === "string" && ID_RE.test(raw.id)) {
    id = raw.id;
  } else {
    return { ok: false, error: "id must be 1-64 characters of letters, digits, _ or -" };
  }

  const occurredAt = normalizeOccurredAt(raw.occurredAt, now);
  if (!occurredAt.ok) return occurredAt;

  const visitorId = optionalString(raw.visitorId, "visitorId", 64, ID_RE);
  if (!visitorId.ok) return visitorId;

  const path = normalizePath(raw.path);
  if (!path.ok) return path;

  const release = optionalString(raw.release, "release", 64);
  if (!release.ok) return release;
  const environment = optionalString(raw.environment, "environment", 32);
  if (!environment.ok) return environment;

  let amountMinor: number | null = null;
  let currency: string | null = null;
  if (kind === "revenue") {
    if (typeof raw.amountMinor !== "number" || !Number.isInteger(raw.amountMinor)) {
      return { ok: false, error: "amountMinor must be an integer for kind=revenue" };
    }
    if (raw.amountMinor < 0 || raw.amountMinor > MAX_AMOUNT_MINOR) {
      return { ok: false, error: "amountMinor is out of range" };
    }
    if (typeof raw.currency !== "string" || !CURRENCY_RE.test(raw.currency)) {
      return { ok: false, error: "currency must be an uppercase ISO 4217 code for kind=revenue" };
    }
    amountMinor = raw.amountMinor;
    currency = raw.currency;
  } else if (raw.amountMinor !== undefined || raw.currency !== undefined) {
    return { ok: false, error: "amountMinor and currency are only valid for kind=revenue" };
  }

  const properties = normalizeProperties(raw.properties);
  if (!properties.ok) return properties;

  return {
    ok: true,
    event: {
      id,
      kind,
      name: cleanName,
      occurredAt: occurredAt.value,
      visitorId: visitorId.value,
      path: path.value,
      release: release.value ? scrubTelemetryText(release.value) : null,
      environment: environment.value,
      amountMinor,
      currency,
      properties: properties.value,
    },
  };
}

export interface RejectedUnifiedEvent {
  index: number;
  error: string;
}

/** Validates a batch and reports each rejected item with its index, so one bad item never drops the rest. */
export function validateUnifiedBatch(
  events: unknown[],
  options: { now?: Date; newId?: () => string } = {}
): { accepted: UnifiedEvent[]; rejected: RejectedUnifiedEvent[] } {
  const accepted: UnifiedEvent[] = [];
  const rejected: RejectedUnifiedEvent[] = [];
  events.forEach((raw, index) => {
    const result = validateUnifiedEvent(raw, options);
    if (result.ok) accepted.push(result.event);
    else rejected.push({ index, error: result.error });
  });
  return { accepted, rejected };
}
