/**
 * Pure Web Crypto / Edge-compatible constant-time string comparison helpers.
 * Safe in Cloudflare Workers without importing Node `crypto` on edge bundles.
 */
export function timingSafeEqualStrings(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  const len = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < len; i++) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  const na = String(a || "").trim().toLowerCase();
  const nb = String(b || "").trim().toLowerCase();
  if (!na || na.length !== nb.length) return false;
  return timingSafeEqualStrings(na, nb);
}
