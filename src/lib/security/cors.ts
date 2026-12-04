import { NextResponse } from "next/server";

/**
 * Shared wildcard CORS baseline for public SDK, telemetry, analytics, and webhook ingest routes.
 */
export const PUBLIC_INGEST_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-DevPulse-Key, X-Sentry-Auth, X-Request-Id",
  "Access-Control-Max-Age": "86400",
};

/**
 * Returns a standard 204 preflight response with CORS headers.
 */
export function corsPreflightResponse(
  methods = "GET, POST, OPTIONS",
  extraHeaders: Record<string, string> = {}
): NextResponse {
  return new NextResponse(null, {
    status: 204,
    headers: {
      ...PUBLIC_INGEST_CORS_HEADERS,
      "Access-Control-Allow-Methods": methods,
      ...extraHeaders,
    },
  });
}

/**
 * Returns a JSON response guaranteed to carry CORS headers (including 4xx/5xx errors).
 */
export function corsJsonResponse(
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {}
): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: {
      ...PUBLIC_INGEST_CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

/**
 * Clones or mutates an arbitrary NextResponse (redirect, text, 204, error) to attach CORS headers.
 */
export function withCorsHeaders(
  response: NextResponse,
  extraHeaders: Record<string, string> = {}
): NextResponse {
  for (const [key, value] of Object.entries({ ...PUBLIC_INGEST_CORS_HEADERS, ...extraHeaders })) {
    response.headers.set(key, value);
  }
  return response;
}
