import test from "node:test";
import assert from "node:assert/strict";
import { NextResponse } from "next/server";
import { applySecurityHeaders, generateCspNonce } from "../src/lib/security/headers";

test("applySecurityHeaders enforces nonce-based CSP, removes Report-Only, and scopes no-store", () => {
  const nonce = generateCspNonce();
  assert.ok(nonce.length >= 16);

  const apiRes = applySecurityHeaders(NextResponse.next(), "/api/v1/event", nonce);
  assert.equal(apiRes.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(apiRes.headers.get("Referrer-Policy"), "strict-origin-when-cross-origin");
  assert.equal(apiRes.headers.get("X-XSS-Protection"), "0");
  assert.match(apiRes.headers.get("Strict-Transport-Security") || "", /max-age=31536000/);

  const csp = apiRes.headers.get("Content-Security-Policy") || "";
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, new RegExp(`'nonce-${nonce.replace(/[+/=]/g, "\\$&")}'`));
  assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/);
  assert.equal(apiRes.headers.get("Content-Security-Policy-Report-Only"), null);
  assert.match(apiRes.headers.get("Cache-Control") || "", /no-store/);

  const embedRes = applySecurityHeaders(NextResponse.next(), "/embed/demo", nonce);
  assert.match(embedRes.headers.get("Content-Security-Policy") || "", /frame-ancestors \*/);
});
