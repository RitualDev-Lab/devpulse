export interface ParsedTraceparent {
  version: string;
  traceId: string;
  parentSpanId: string;
  traceFlags: string;
  sampled: boolean;
}

const TRACEPARENT_RE =
  /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/i;
const ZERO_TRACE = "00000000000000000000000000000000";
const ZERO_SPAN = "0000000000000000";

export function parseTraceparent(raw: string | null | undefined): ParsedTraceparent | null {
  if (!raw || typeof raw !== "string") return null;
  const match = raw.trim().match(TRACEPARENT_RE);
  if (!match) return null;
  const version = match[1].toLowerCase();
  const traceId = match[2].toLowerCase();
  const parentSpanId = match[3].toLowerCase();
  const traceFlags = match[4].toLowerCase();
  if (version === "ff" || traceId === ZERO_TRACE || parentSpanId === ZERO_SPAN) {
    return null;
  }
  const sampled = (Number.parseInt(traceFlags, 16) & 0x01) === 1;
  return { version, traceId, parentSpanId, traceFlags, sampled };
}

export function formatTraceparent(traceId: string, spanId: string, sampled = true): string {
  const cleanTrace = traceId.toLowerCase().replace(/[^0-9a-f]/g, "").padStart(32, "0").slice(0, 32);
  const cleanSpan = spanId.toLowerCase().replace(/[^0-9a-f]/g, "").padStart(16, "0").slice(0, 16);
  return `00-${cleanTrace}-${cleanSpan}-${sampled ? "01" : "00"}`;
}

export function extractTraceIdFromHeadersOrBody(
  headers?: Pick<Headers, "get"> | null,
  body?: Record<string, unknown> | null
): string | null {
  const headerTp = headers?.get("traceparent") || headers?.get("x-traceparent");
  const parsedHeader = parseTraceparent(headerTp);
  if (parsedHeader) return parsedHeader.traceId;

  const bodyTp =
    typeof body?.traceparent === "string"
      ? body.traceparent
      : typeof body?.tp === "string"
      ? body.tp
      : null;
  const parsedBody = parseTraceparent(bodyTp);
  if (parsedBody) return parsedBody.traceId;

  const rawId =
    (typeof body?.traceId === "string" && body.traceId) ||
    (typeof body?.trace_id === "string" && body.trace_id) ||
    null;
  if (rawId && /^[0-9a-f-]{8,64}$/i.test(rawId.trim())) {
    return rawId.trim().slice(0, 64);
  }
  return null;
}
