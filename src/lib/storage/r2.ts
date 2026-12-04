/**
 * Zero-Dependency Edge-Compatible S3 / Cloudflare R2 SigV4 Client
 * Uses Web Crypto API (crypto.subtle) so it runs seamlessly on Cloudflare Workers,
 * Next.js Edge/Server runtimes, and Node.js without bundling heavy AWS SDKs.
 */

import { assertSafePublicHttpsUrl } from "@/lib/security/ssrf";
import { hasExactOrSubdomainHost } from "@/lib/utils/strings";
import { getCloudflareEnv, type R2BucketLike } from "@/lib/cloudflare/env";

export interface R2Credentials {
  endpoint: string;
  bucketName: string;
  accessKeyId: string;
  secretAccessKey: string;
  region?: string;
  useNativeBinding?: boolean;
  nativeBucket?: R2BucketLike;
}

const encoder = new TextEncoder();

function toHex(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function sha256Hex(data: string | Uint8Array): Promise<string> {
  const bytes = typeof data === "string" ? encoder.encode(data) : data;
  const hash = await globalThis.crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return toHex(hash);
}

async function hmacSha256(key: Uint8Array | ArrayBuffer, data: string): Promise<ArrayBuffer> {
  const cryptoKey = await globalThis.crypto.subtle.importKey(
    "raw",
    key as BufferSource,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return globalThis.crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(data));
}

async function getSigningKey(
  secretAccessKey: string,
  dateStamp: string,
  region: string,
  service = "s3"
): Promise<ArrayBuffer> {
  const kDate = await hmacSha256(encoder.encode(`AWS4${secretAccessKey}`), dateStamp);
  const kRegion = await hmacSha256(kDate, region);
  const kService = await hmacSha256(kRegion, service);
  return hmacSha256(kService, "aws4_request");
}

function getAmzDates(now = new Date()): { amzDate: string; dateStamp: string } {
  const iso = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return {
    amzDate: iso, // YYYYMMDDTHHMMSSZ
    dateStamp: iso.slice(0, 8), // YYYYMMDD
  };
}

function encodeRfc3986(str: string): string {
  return encodeURIComponent(str).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

function encodeS3Key(key: string): string {
  return key
    .replace(/^\/+/, "")
    .split("/")
    .map((segment) => encodeRfc3986(segment))
    .join("/");
}

function inferRegion(endpoint: string, explicitRegion?: string): string {
  if (explicitRegion) return explicitRegion;
  if (hasExactOrSubdomainHost(endpoint, "r2.cloudflarestorage.com")) return "auto";
  const awsMatch = endpoint.match(/s3[.-]([a-z0-9-]+)\.amazonaws\.com/i);
  if (awsMatch && awsMatch[1]) return awsMatch[1];
  return "us-east-1";
}

export function getHostedR2Credentials(): R2Credentials | null {
  const cfEnv = getCloudflareEnv();
  const nativeBucket = cfEnv?.DEVPULSE_R2;
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID || (cfEnv?.CLOUDFLARE_ACCOUNT_ID as string | undefined);
  const accessKeyId = process.env.R2_ACCESS_KEY_ID || (cfEnv?.R2_ACCESS_KEY_ID as string | undefined) || "";
  const secretAccessKey =
    process.env.R2_SECRET_ACCESS_KEY || (cfEnv?.R2_SECRET_ACCESS_KEY as string | undefined) || "";
  const bucketName =
    process.env.R2_BUCKET_NAME ||
    (typeof cfEnv?.R2_BUCKET_NAME === "string" ? cfEnv.R2_BUCKET_NAME : "") ||
    "devpulse-storage";

  if (nativeBucket) {
    return {
      endpoint: accountId ? `https://${accountId}.r2.cloudflarestorage.com` : "https://r2.cloudflarestorage.com",
      bucketName,
      accessKeyId,
      secretAccessKey,
      region: "auto",
      useNativeBinding: true,
      nativeBucket,
    };
  }

  if (!accountId || !accessKeyId || !secretAccessKey) {
    return null;
  }

  return {
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    bucketName,
    accessKeyId,
    secretAccessKey,
    region: "auto",
  };
}

/**
 * Generates an AWS Signature V4 Presigned URL for PUT or GET directly against R2 or S3.
 */
export async function createPresignedUrl(
  creds: R2Credentials,
  options: {
    method: "GET" | "PUT";
    objectKey: string;
    expiresInSeconds?: number;
  }
): Promise<string> {
  if (!creds.accessKeyId || !creds.secretAccessKey) {
    throw new Error("S3/R2 accessKeyId and secretAccessKey are required to generate presigned URLs.");
  }
  const expires = Math.min(Math.max(options.expiresInSeconds ?? 900, 60), 604800);
  const safeEndpoint = assertSafePublicHttpsUrl(creds.endpoint);
  const cleanEndpoint = safeEndpoint.replace(/\/+$/, "");
  const endpointUrl = new URL(cleanEndpoint);
  const region = inferRegion(cleanEndpoint, creds.region);
  const { amzDate, dateStamp } = getAmzDates();
  const encodedKey = encodeS3Key(options.objectKey);
  const canonicalUri = `${endpointUrl.pathname.replace(/\/+$/, "")}/${encodeRfc3986(creds.bucketName)}/${encodedKey}`;

  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const queryParams: Record<string, string> = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${creds.accessKeyId}/${credentialScope}`,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": String(expires),
    "X-Amz-SignedHeaders": "host",
  };

  const canonicalQuery = Object.keys(queryParams)
    .sort()
    .map((k) => `${encodeRfc3986(k)}=${encodeRfc3986(queryParams[k])}`)
    .join("&");

  const canonicalHeaders = `host:${endpointUrl.host}\n`;
  const canonicalRequest = [
    options.method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    "host",
    "UNSIGNED-PAYLOAD",
  ].join("\n");

  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest),
  ].join("\n");

  const signingKey = await getSigningKey(creds.secretAccessKey, dateStamp, region, "s3");
  const signature = toHex(await hmacSha256(signingKey, stringToSign));

  return `${endpointUrl.origin}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

async function signedFetch(
  creds: R2Credentials,
  method: "GET" | "PUT" | "HEAD" | "DELETE",
  objectKey: string,
  body?: Uint8Array | string,
  contentType?: string
): Promise<Response> {
  const safeEndpoint = assertSafePublicHttpsUrl(creds.endpoint);
  const cleanEndpoint = safeEndpoint.replace(/\/+$/, "");
  const endpointUrl = new URL(cleanEndpoint);
  const region = inferRegion(cleanEndpoint, creds.region);
  const { amzDate, dateStamp } = getAmzDates();

  const encodedKey = objectKey ? encodeS3Key(objectKey) : "";
  const basePath = `${endpointUrl.pathname.replace(/\/+$/, "")}/${encodeRfc3986(creds.bucketName)}`;
  const canonicalUri = encodedKey ? `${basePath}/${encodedKey}` : basePath;

  const payloadBytes =
    body === undefined ? new Uint8Array(0) : typeof body === "string" ? encoder.encode(body) : body;
  const payloadHash = await sha256Hex(payloadBytes);

  const headersMap: Record<string, string> = {
    host: endpointUrl.host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
  };
  if (contentType) {
    headersMap["content-type"] = contentType;
  }

  const sortedHeaderKeys = Object.keys(headersMap).sort();
  const canonicalHeaders = sortedHeaderKeys.map((k) => `${k}:${headersMap[k]}\n`).join("");
  const signedHeaders = sortedHeaderKeys.join(";");

  const canonicalRequest = [
    method,
    canonicalUri,
    "",
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest),
  ].join("\n");

  const signingKey = await getSigningKey(creds.secretAccessKey, dateStamp, region, "s3");
  const signature = toHex(await hmacSha256(signingKey, stringToSign));

  const authorization = `AWS4-HMAC-SHA256 Credential=${creds.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const fetchHeaders: Record<string, string> = {
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
    Authorization: authorization,
  };
  if (contentType) {
    fetchHeaders["Content-Type"] = contentType;
  }

  return fetch(`${endpointUrl.origin}${canonicalUri}`, {
    method,
    headers: fetchHeaders,
    body: method === "PUT" ? (payloadBytes as BodyInit) : undefined,
  });
}

function resolveNativeBucket(creds: R2Credentials): R2BucketLike | null {
  if (creds.nativeBucket) return creds.nativeBucket;
  if (creds.useNativeBinding) {
    return getCloudflareEnv()?.DEVPULSE_R2 ?? null;
  }
  return null;
}

export async function putR2Object(
  creds: R2Credentials,
  objectKey: string,
  body: string | Uint8Array,
  contentType = "text/plain; charset=utf-8"
): Promise<{ ok: boolean; status: number; etag?: string }> {
  const native = resolveNativeBucket(creds);
  if (native) {
    try {
      const normalizedKey = objectKey.replace(/^\/+/, "");
      const obj = await native.put(normalizedKey, body, {
        httpMetadata: { contentType },
      });
      return { ok: true, status: 200, etag: obj?.etag };
    } catch (err) {
      console.error("Native R2 binding put error:", err);
      return { ok: false, status: 500 };
    }
  }
  const res = await signedFetch(creds, "PUT", objectKey, body, contentType);
  return {
    ok: res.ok,
    status: res.status,
    etag: res.headers.get("etag") || undefined,
  };
}

async function readR2RawText(creds: R2Credentials, rawKey: string, isGzip: boolean): Promise<string | null> {
  const native = resolveNativeBucket(creds);
  if (native) {
    try {
      const obj = await native.get(rawKey.replace(/^\/+/, ""));
      if (!obj) return null;
      if (!isGzip) return await obj.text();
      return await gunzipToUtf8(new Uint8Array(await obj.arrayBuffer()));
    } catch {
      return null;
    }
  }
  const res = await signedFetch(creds, "GET", rawKey);
  if (!res.ok) return null;
  if (!isGzip) return res.text();
  return gunzipToUtf8(new Uint8Array(await res.arrayBuffer()));
}

export async function gzipCompressUtf8(text: string): Promise<{ bytes: Uint8Array; gzipped: boolean }> {
  const raw = new TextEncoder().encode(text);
  if (typeof CompressionStream !== "function") {
    return { bytes: raw, gzipped: false };
  }
  const stream = new Blob([raw])
    .stream()
    .pipeThrough(new CompressionStream("gzip") as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);
  const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
  return { bytes: compressed, gzipped: true };
}

export async function gunzipToUtf8(bytes: Uint8Array): Promise<string> {
  if (typeof DecompressionStream !== "function") {
    return new TextDecoder().decode(bytes);
  }
  const ab = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(ab).set(bytes);
  const stream = new Blob([ab])
    .stream()
    .pipeThrough(new DecompressionStream("gzip") as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);
  return new Response(stream).text();
}

export function extractEventPayloadFromNdjson(ndjsonText: string, eventId: string): string | null {
  for (const line of ndjsonText.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line) as { eventId?: string; payload?: string };
      if (row.eventId === eventId && typeof row.payload === "string") {
        return row.payload;
      }
    } catch {
      // Skip malformed line
    }
  }
  return null;
}

export function parseCompactedR2Pointer(
  objectKey: string
): { baseKey: string; eventId: string; isGzip: boolean } | null {
  const match = objectKey.match(/^(.+\.ndjson(\.gz)?)\/ev\/([a-zA-Z0-9._-]+)$/);
  if (!match) return null;
  return {
    baseKey: match[1],
    isGzip: Boolean(match[2]),
    eventId: match[3],
  };
}

export async function getR2ObjectText(
  creds: R2Credentials,
  objectKey: string
): Promise<string | null> {
  const pointer = parseCompactedR2Pointer(objectKey);
  if (pointer) {
    const chunkText = await readR2RawText(creds, pointer.baseKey, pointer.isGzip);
    if (!chunkText) return null;
    return extractEventPayloadFromNdjson(chunkText, pointer.eventId);
  }
  return readR2RawText(creds, objectKey, objectKey.endsWith(".gz"));
}

export async function headR2Bucket(creds: R2Credentials): Promise<boolean> {
  const native = resolveNativeBucket(creds);
  if (native) {
    return true;
  }
  try {
    assertSafePublicHttpsUrl(creds.endpoint);
    const res = await signedFetch(creds, "HEAD", "");
    return res.ok;
  } catch {
    return false;
  }
}

export async function deleteR2Object(creds: R2Credentials, objectKey: string): Promise<boolean> {
  const native = resolveNativeBucket(creds);
  if (native) {
    try {
      await native.delete(objectKey.replace(/^\/+/, ""));
      return true;
    } catch {
      return false;
    }
  }
  try {
    const res = await signedFetch(creds, "DELETE", objectKey);
    return res.ok || res.status === 204;
  } catch {
    return false;
  }
}

export async function putR2BucketLifecycle(
  creds: R2Credentials,
  lifecycleXml: string
): Promise<{ ok: boolean; status: number }> {
  const endpointUrl = new URL(creds.endpoint);
  const region = inferRegion(creds.endpoint, creds.region);
  const { amzDate, dateStamp } = getAmzDates();
  const payloadHash = await sha256Hex(lifecycleXml);
  const canonicalUri = `/${creds.bucketName}`;
  const canonicalQuerystring = "lifecycle=";
  const headersToSign: Record<string, string> = {
    host: endpointUrl.host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
  };
  const sortedKeys = Object.keys(headersToSign).sort();
  const canonicalHeaders = sortedKeys.map((k) => `${k}:${headersToSign[k]}\n`).join("");
  const signedHeaders = sortedKeys.join(";");
  const canonicalRequest = [
    "PUT",
    canonicalUri,
    canonicalQuerystring,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");
  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest),
  ].join("\n");
  const signingKey = await getSigningKey(creds.secretAccessKey, dateStamp, region, "s3");
  const signature = toHex(await hmacSha256(signingKey, stringToSign));

  const res = await fetch(`${endpointUrl.origin}${canonicalUri}?${canonicalQuerystring}`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/xml",
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
      Authorization: `AWS4-HMAC-SHA256 Credential=${creds.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
    body: lifecycleXml,
  });
  return { ok: res.ok, status: res.status };
}
