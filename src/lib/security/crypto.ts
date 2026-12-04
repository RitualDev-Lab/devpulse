/**
 * Envelope Encryption Helper (AES-256-GCM + External KMS Envelope) with Versioned Key Support
 * Encrypts sensitive user tokens & provider credentials at rest in Turso
 * using SECRET_ENCRYPTION_KEY (or ENCRYPTION_MASTER_KEY) stored in server env, OR delegates
 * DEK wrapping to AWS KMS / GCP KMS / HashiCorp Vault Transit when DEVPULSE_KMS_PROVIDER is set.
 *
 * Ciphertext formats:
 *  - `enc:<keyVersion>:<12-byte-iv-base64>:<ciphertext+tag-base64>`
 *  - `kms:v1:<base64(DevPulseEnvelopeRecord)>`
 */

import {
  decryptWithKmsEnvelope,
  encryptWithKmsEnvelope,
  type DevPulseEnvelopeRecord,
  type DevPulseKmsConfig,
  type DevPulseKmsProvider,
} from "@/lib/security/kms-envelope";

const CURRENT_KEY_VERSION = (
  process.env.SECRET_ENCRYPTION_KEY_VERSION?.trim() || "v1"
).replace(/[^a-zA-Z0-9_-]/g, "");

const KMS_ENVELOPE_PREFIX = "kms:v1:";

function prefixForVersion(version: string): string {
  return `enc:${version}:`;
}

function encodeUtf8Base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function decodeUtf8Base64(b64: string): string {
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function resolveActiveKmsConfigFromEnv(): DevPulseKmsConfig | null {
  const rawProvider = process.env.DEVPULSE_KMS_PROVIDER?.trim() as DevPulseKmsProvider | undefined;
  if (!rawProvider) return null;

  if (
    rawProvider !== "aws-kms" &&
    rawProvider !== "gcp-kms" &&
    rawProvider !== "vault" &&
    rawProvider !== "local-wrap"
  ) {
    return null;
  }

  const keyId = process.env.DEVPULSE_KMS_KEY_ID?.trim() || "devpulse-primary";
  const keyVersion = CURRENT_KEY_VERSION;
  const endpoint = process.env.DEVPULSE_KMS_ENDPOINT?.trim();
  const authToken = process.env.DEVPULSE_KMS_AUTH_TOKEN?.trim();
  const namespace = process.env.DEVPULSE_KMS_NAMESPACE?.trim();
  const masterWrapSecret =
    process.env.SECRET_ENCRYPTION_KEY?.trim() || process.env.ENCRYPTION_MASTER_KEY?.trim();

  if (rawProvider !== "local-wrap" && !endpoint) {
    return null;
  }
  if (rawProvider === "local-wrap" && !masterWrapSecret) {
    return null;
  }

  return {
    provider: rawProvider,
    keyId,
    keyVersion,
    endpoint,
    authToken,
    namespace,
    masterWrapSecret,
  };
}

function decodeKeyBytes(raw: string): Uint8Array {
  const trimmed = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    const out = new Uint8Array(32);
    for (let i = 0; i < 32; i++) {
      out[i] = parseInt(trimmed.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
  }
  try {
    const bin = atob(trimmed);
    if (bin.length === 32) {
      return Uint8Array.from(bin, (c) => c.charCodeAt(0));
    }
  } catch {
    // fall through to SHA-256 KDF
  }
  throw new Error("Encryption key must be a 32-byte base64 or 64-char hex string.");
}

async function importAesKeyFromString(raw: string): Promise<CryptoKey> {
  let keyBytes: Uint8Array;
  try {
    keyBytes = decodeKeyBytes(raw);
  } catch {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
    keyBytes = new Uint8Array(digest);
  }
  return crypto.subtle.importKey(
    "raw",
    new Uint8Array(keyBytes),
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"]
  );
}

function getPrimaryKeyMaterial(): string {
  const raw =
    process.env.SECRET_ENCRYPTION_KEY?.trim() ||
    process.env.ENCRYPTION_MASTER_KEY?.trim();
  if (!raw) {
    throw new Error(
      "SECRET_ENCRYPTION_KEY or ENCRYPTION_MASTER_KEY must be configured in server environment."
    );
  }
  return raw;
}

function getCandidateKeyMaterials(version?: string): string[] {
  const candidates: string[] = [];
  if (version) {
    const versionSpecific = process.env[`SECRET_ENCRYPTION_KEY_${version.toUpperCase()}`]?.trim();
    if (versionSpecific) candidates.push(versionSpecific);
  }
  const secretKey = process.env.SECRET_ENCRYPTION_KEY?.trim();
  const masterKey = process.env.ENCRYPTION_MASTER_KEY?.trim();
  const prevKey = process.env.SECRET_ENCRYPTION_KEY_PREVIOUS?.trim();

  for (const k of [secretKey, masterKey, prevKey]) {
    if (k && !candidates.includes(k)) candidates.push(k);
  }
  if (candidates.length === 0) {
    throw new Error(
      "SECRET_ENCRYPTION_KEY or ENCRYPTION_MASTER_KEY must be configured in server environment."
    );
  }
  return candidates;
}

export function isEncryptedValue(val?: string | null): boolean {
  return Boolean(
    val && (/^enc:[a-zA-Z0-9_-]+:/.test(val) || val.startsWith(KMS_ENVELOPE_PREFIX))
  );
}

export async function encryptSecret(plaintext?: string | null): Promise<string | null> {
  if (!plaintext) return null;
  const trimmed = plaintext.trim();
  if (!trimmed) return null;

  const kmsCfg = resolveActiveKmsConfigFromEnv();
  if (kmsCfg) {
    if (trimmed.startsWith(KMS_ENVELOPE_PREFIX)) {
      const existingRaw = JSON.parse(decodeUtf8Base64(trimmed.slice(KMS_ENVELOPE_PREFIX.length))) as DevPulseEnvelopeRecord;
      if (existingRaw.keyVersion === kmsCfg.keyVersion && existingRaw.provider === kmsCfg.provider) {
        return trimmed;
      }
    }
    const rawPlain = isEncryptedValue(trimmed) ? await decryptSecret(trimmed) : trimmed;
    if (!rawPlain) return null;
    const envelope = await encryptWithKmsEnvelope(rawPlain, kmsCfg, "devpulse-secret");
    return `${KMS_ENVELOPE_PREFIX}${encodeUtf8Base64(JSON.stringify(envelope))}`;
  }

  const targetPrefix = prefixForVersion(CURRENT_KEY_VERSION);
  if (trimmed.startsWith(targetPrefix)) return trimmed;

  // If re-encrypting an older envelope version, decrypt first and re-wrap under active key version
  const rawPlain = isEncryptedValue(trimmed) ? await decryptSecret(trimmed) : trimmed;
  if (!rawPlain) return null;

  const key = await importAesKeyFromString(getPrimaryKeyMaterial());
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(rawPlain);

  const cipherBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    encoded
  );

  const ivB64 = btoa(String.fromCharCode(...iv));
  const ctB64 = btoa(String.fromCharCode(...new Uint8Array(cipherBuf)));
  return `${targetPrefix}${ivB64}:${ctB64}`;
}

export async function decryptSecret(stored?: string | null): Promise<string | null> {
  if (!stored) return null;
  const trimmed = stored.trim();
  if (!trimmed) return null;

  // Backward compatibility for legacy pre-encryption records
  if (!isEncryptedValue(trimmed)) {
    return trimmed;
  }

  if (trimmed.startsWith(KMS_ENVELOPE_PREFIX)) {
    const envelope = JSON.parse(
      decodeUtf8Base64(trimmed.slice(KMS_ENVELOPE_PREFIX.length))
    ) as DevPulseEnvelopeRecord;
    const envKms = resolveActiveKmsConfigFromEnv();
    const kmsCfg: DevPulseKmsConfig =
      envKms && envKms.provider === envelope.provider
        ? { ...envKms, keyId: envelope.keyId, keyVersion: envelope.keyVersion }
        : {
            provider: envelope.provider,
            keyId: envelope.keyId,
            keyVersion: envelope.keyVersion,
            endpoint: process.env.DEVPULSE_KMS_ENDPOINT?.trim(),
            authToken: process.env.DEVPULSE_KMS_AUTH_TOKEN?.trim(),
            namespace: process.env.DEVPULSE_KMS_NAMESPACE?.trim(),
            masterWrapSecret:
              process.env.SECRET_ENCRYPTION_KEY?.trim() ||
              process.env.ENCRYPTION_MASTER_KEY?.trim() ||
              process.env.SECRET_ENCRYPTION_KEY_PREVIOUS?.trim(),
          };
    return decryptWithKmsEnvelope(envelope, kmsCfg);
  }

  const match = trimmed.match(/^enc:([a-zA-Z0-9_-]+):([^:]+):([^:]+)$/);
  if (!match) {
    throw new Error("Malformed encrypted secret envelope.");
  }

  const [, version, ivB64, ctB64] = match;
  const iv = Uint8Array.from(atob(ivB64), (c) => c.charCodeAt(0));
  const cipherBytes = Uint8Array.from(atob(ctB64), (c) => c.charCodeAt(0));

  const candidates = getCandidateKeyMaterials(version);
  let lastError: unknown = null;
  for (const rawKey of candidates) {
    try {
      const key = await importAesKeyFromString(rawKey);
      const plainBuf = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv },
        key,
        cipherBytes
      );
      return new TextDecoder().decode(plainBuf);
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Failed to decrypt secret with available encryption keys.");
}

/**
 * Re-encrypts a legacy or prior-version encrypted secret under CURRENT_KEY_VERSION.
 */
export async function rotateSecretCiphertext(stored?: string | null): Promise<string | null> {
  if (!stored) return null;
  const trimmed = stored.trim();
  if (!trimmed) return null;
  const plain = await decryptSecret(trimmed);
  if (!plain) return null;
  return encryptSecret(plain);
}
