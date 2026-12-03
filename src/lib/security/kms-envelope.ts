/**
 * Envelope Encryption Helper for DevPulse using AES-256-GCM DEK wrapped by
 * AWS KMS, GCP KMS, HashiCorp Vault Transit, or SECRET_ENCRYPTION_KEY (local-wrap).
 * Built purely on WebCrypto + fetch so it runs identically on Node.js and Cloudflare Workers.
 */

export type DevPulseKmsProvider = "aws-kms" | "gcp-kms" | "vault" | "local-wrap";

export interface DevPulseKmsConfig {
  provider: DevPulseKmsProvider;
  keyId: string;
  keyVersion?: string;
  endpoint?: string;
  authToken?: string;
  namespace?: string;
  masterWrapSecret?: string;
}

export interface DevPulseEnvelopeRecord {
  v: 1;
  provider: DevPulseKmsProvider;
  keyId: string;
  keyVersion: string;
  wrappedDek: string;
  iv: string;
  tag?: string;
  ciphertext: string;
  aad?: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(b64, "base64"));
  }
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function toArrayBuffer(view: Uint8Array): ArrayBuffer {
  const buf = new ArrayBuffer(view.byteLength);
  new Uint8Array(buf).set(view);
  return buf;
}

async function deriveLocalKek(secret: string, version: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${secret}:${version}`)
  );
  return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export async function wrapDekWithKms(dek: Uint8Array, kms: DevPulseKmsConfig): Promise<string> {
  const keyVersion = kms.keyVersion || "v1";
  const dekB64 = bytesToBase64(dek);

  if (kms.provider === "vault" && kms.endpoint) {
    const url = `${kms.endpoint.replace(/\/+$/, "")}/v1/transit/encrypt/${encodeURIComponent(kms.keyId)}`;
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(kms.authToken ? { "X-Vault-Token": kms.authToken } : {}),
        ...(kms.namespace ? { "X-Vault-Namespace": kms.namespace } : {}),
      },
      body: JSON.stringify({ plaintext: dekB64 }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`Vault transit encrypt failed (${res.status})`);
    const json = (await res.json()) as { data?: { ciphertext?: string } };
    if (!json.data?.ciphertext) throw new Error("Vault transit response missing ciphertext");
    return json.data.ciphertext;
  }

  if (kms.provider === "aws-kms" && kms.endpoint) {
    const res = await fetch(kms.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-amz-json-1.1",
        "X-Amz-Target": "TrentService.Encrypt",
        ...(kms.authToken ? { Authorization: `Bearer ${kms.authToken}` } : {}),
      },
      body: JSON.stringify({ KeyId: kms.keyId, Plaintext: dekB64 }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`AWS KMS Encrypt failed (${res.status})`);
    const json = (await res.json()) as { CiphertextBlob?: string };
    if (!json.CiphertextBlob) throw new Error("AWS KMS missing CiphertextBlob");
    return json.CiphertextBlob;
  }

  if (kms.provider === "gcp-kms" && kms.endpoint) {
    const url = `${kms.endpoint.replace(/\/+$/, "")}/${kms.keyId}:encrypt`;
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(kms.authToken ? { Authorization: `Bearer ${kms.authToken}` } : {}),
      },
      body: JSON.stringify({ plaintext: dekB64 }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`GCP KMS encrypt failed (${res.status})`);
    const json = (await res.json()) as { ciphertext?: string };
    if (!json.ciphertext) throw new Error("GCP KMS missing ciphertext");
    return json.ciphertext;
  }

  const secret =
    kms.masterWrapSecret?.trim() ||
    process.env.SECRET_ENCRYPTION_KEY?.trim() ||
    process.env.ENCRYPTION_MASTER_KEY?.trim();
  if (!secret) {
    throw new Error(
      `KMS provider '${kms.provider}' requires endpoint or SECRET_ENCRYPTION_KEY / masterWrapSecret`
    );
  }
  const kek = await deriveLocalKek(secret, keyVersion);
  const wrapIv = crypto.getRandomValues(new Uint8Array(12));
  const wrappedBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: toArrayBuffer(wrapIv) },
    kek,
    toArrayBuffer(dek)
  );
  return `${keyVersion}:${bytesToBase64(wrapIv)}:${bytesToBase64(new Uint8Array(wrappedBuf))}`;
}

export async function unwrapDekWithKms(
  wrappedDek: string,
  kms: DevPulseKmsConfig,
  fallbackVersion = "v1"
): Promise<Uint8Array> {
  if (kms.provider === "vault" && kms.endpoint) {
    const url = `${kms.endpoint.replace(/\/+$/, "")}/v1/transit/decrypt/${encodeURIComponent(kms.keyId)}`;
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(kms.authToken ? { "X-Vault-Token": kms.authToken } : {}),
        ...(kms.namespace ? { "X-Vault-Namespace": kms.namespace } : {}),
      },
      body: JSON.stringify({ ciphertext: wrappedDek }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`Vault transit decrypt failed (${res.status})`);
    const json = (await res.json()) as { data?: { plaintext?: string } };
    if (!json.data?.plaintext) throw new Error("Vault decrypt missing plaintext");
    return base64ToBytes(json.data.plaintext);
  }

  if (kms.provider === "aws-kms" && kms.endpoint) {
    const res = await fetch(kms.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-amz-json-1.1",
        "X-Amz-Target": "TrentService.Decrypt",
        ...(kms.authToken ? { Authorization: `Bearer ${kms.authToken}` } : {}),
      },
      body: JSON.stringify({ CiphertextBlob: wrappedDek, KeyId: kms.keyId }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`AWS KMS Decrypt failed (${res.status})`);
    const json = (await res.json()) as { Plaintext?: string };
    if (!json.Plaintext) throw new Error("AWS KMS Decrypt missing Plaintext");
    return base64ToBytes(json.Plaintext);
  }

  if (kms.provider === "gcp-kms" && kms.endpoint) {
    const url = `${kms.endpoint.replace(/\/+$/, "")}/${kms.keyId}:decrypt`;
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(kms.authToken ? { Authorization: `Bearer ${kms.authToken}` } : {}),
      },
      body: JSON.stringify({ ciphertext: wrappedDek }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`GCP KMS decrypt failed (${res.status})`);
    const json = (await res.json()) as { plaintext?: string };
    if (!json.plaintext) throw new Error("GCP KMS decrypt missing plaintext");
    return base64ToBytes(json.plaintext);
  }

  const secret =
    kms.masterWrapSecret?.trim() ||
    process.env.SECRET_ENCRYPTION_KEY?.trim() ||
    process.env.ENCRYPTION_MASTER_KEY?.trim();
  if (!secret) throw new Error("Missing SECRET_ENCRYPTION_KEY / masterWrapSecret");

  const [ver, wrapIvB64, wrappedB64] = wrappedDek.split(":");
  if (!wrapIvB64 || !wrappedB64) throw new Error("Malformed wrapped DEK format");
  const kek = await deriveLocalKek(secret, ver || fallbackVersion);
  const dekBuf = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: toArrayBuffer(base64ToBytes(wrapIvB64)) },
    kek,
    toArrayBuffer(base64ToBytes(wrappedB64))
  );
  return new Uint8Array(dekBuf);
}

export async function encryptWithKmsEnvelope(
  plaintext: string,
  kms: DevPulseKmsConfig,
  aad?: string
): Promise<DevPulseEnvelopeRecord> {
  const dek = crypto.getRandomValues(new Uint8Array(32));
  const keyVersion = kms.keyVersion || "v1";
  const wrappedDek = await wrapDekWithKms(dek, kms);

  const aesKey = await crypto.subtle.importKey(
    "raw",
    toArrayBuffer(dek),
    { name: "AES-GCM" },
    false,
    ["encrypt"]
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encBuf = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv: toArrayBuffer(iv),
      ...(aad ? { additionalData: toArrayBuffer(new TextEncoder().encode(aad)) } : {}),
    },
    aesKey,
    toArrayBuffer(new TextEncoder().encode(plaintext))
  );

  return {
    v: 1,
    provider: kms.provider,
    keyId: kms.keyId,
    keyVersion,
    wrappedDek,
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encBuf)),
    ...(aad ? { aad } : {}),
  };
}

export async function decryptWithKmsEnvelope(
  envelope: DevPulseEnvelopeRecord,
  kms: DevPulseKmsConfig
): Promise<string> {
  const dek = await unwrapDekWithKms(envelope.wrappedDek, kms, envelope.keyVersion);
  const aesKey = await crypto.subtle.importKey(
    "raw",
    toArrayBuffer(dek),
    { name: "AES-GCM" },
    false,
    ["decrypt"]
  );
  const plainBuf = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: toArrayBuffer(base64ToBytes(envelope.iv)),
      ...(envelope.aad
        ? { additionalData: toArrayBuffer(new TextEncoder().encode(envelope.aad)) }
        : {}),
    },
    aesKey,
    toArrayBuffer(base64ToBytes(envelope.ciphertext))
  );
  return new TextDecoder().decode(plainBuf);
}

export async function rotateKmsEnvelope(
  envelope: DevPulseEnvelopeRecord,
  oldKms: DevPulseKmsConfig,
  newKms: DevPulseKmsConfig
): Promise<DevPulseEnvelopeRecord> {
  const plaintext = await decryptWithKmsEnvelope(envelope, oldKms);
  return encryptWithKmsEnvelope(plaintext, newKms, envelope.aad);
}
