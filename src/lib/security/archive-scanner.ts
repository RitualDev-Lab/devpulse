/**
 * Edge-Safe Archive & Behavioral Capability Scanner (Socket.dev-style)
 * Extracts files from npm .tgz tarballs, PyPI .whl/.tar.gz archives, and Go module .zip bundles
 * using Web Streams (`DecompressionStream`), then scores behavioral capabilities:
 * network access, filesystem writes, shell/eval execution, env harvesting, obfuscated blobs,
 * and unpinned native binaries.
 */

import { inspectSourceAstCapabilities } from "./ast-taint";

export type CapabilityKind =
  | "network_access"
  | "filesystem_access"
  | "shell_exec"
  | "env_read"
  | "obfuscated_code"
  | "native_binary";

export interface CapabilityHit {
  capability: CapabilityKind;
  severity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
  file: string;
  detail: string;
}

export interface PackageCapabilityReport {
  scannedFiles: number;
  capabilities: CapabilityKind[];
  hits: CapabilityHit[];
  hasNativeBinaries: boolean;
  hasObfuscatedCode: boolean;
  packageScripts: Record<string, string>;
}

export interface ArchiveFileEntry {
  path: string;
  content?: string;
  byteLength?: number;
}

const MAX_ARCHIVE_BYTES = 3_500_000;
const MAX_CODE_FILES = 70;
const MAX_TEXT_BYTES_PER_FILE = 120_000;

const CODE_EXT_RE = /\.(?:js|mjs|cjs|ts|tsx|jsx|py|go|sh|bash|ps1)$/i;
const NATIVE_BIN_RE = /\.(?:node|so|dylib|dll|exe)$/i;

const CAPABILITY_RULES: Array<{
  capability: Exclude<CapabilityKind, "obfuscated_code" | "native_binary">;
  severity: CapabilityHit["severity"];
  re: RegExp;
  label: string;
}> = [
  {
    capability: "shell_exec",
    severity: "CRITICAL",
    re: /\b(?:child_process|execSync|execFileSync|subprocess\.(?:run|Popen|call)|os\.system|exec\.Command)\b|(?:new\s+Function|eval)\s*\(\s*(?:Buffer\.from|atob|decodeURIComponent)/i,
    label: "Subprocess shell execution or dynamic payload eval",
  },
  {
    capability: "env_read",
    severity: "HIGH",
    re: /process\.env\.(?:NPM_TOKEN|GITHUB_TOKEN|AWS_SECRET_ACCESS_KEY|STRIPE_SECRET_KEY|DODO_PAYMENTS_API_KEY|TURSO_AUTH_TOKEN)|os\.environ(?:\.get)?\s*\(\s*["'](?:AWS|GITHUB|NPM|SECRET|TOKEN)/i,
    label: "Reads sensitive credential environment variables",
  },
  {
    capability: "env_read",
    severity: "MEDIUM",
    re: /process\.env\[|Object\.keys\(\s*process\.env\s*\)|os\.environ\b/i,
    label: "Enumerates or reads runtime environment variables",
  },
  {
    capability: "filesystem_access",
    severity: "HIGH",
    re: /(?:\.ssh\/|\.npmrc|\.pypirc|\.aws\/credentials|\/etc\/passwd|\/etc\/shadow)/i,
    label: "Targets sensitive local credential or system paths",
  },
  {
    capability: "filesystem_access",
    severity: "MEDIUM",
    re: /(?:(?:\bfs|["'](?:node:)?fs(?:\/promises)?["']\))\.(?:writeFileSync|writeFile|rmSync|rm|unlinkSync|unlink|chmodSync|chmod)|shutil\.rmtree|os\.WriteFile)\b/i,
    label: "Performs filesystem writes or deletions",
  },
  {
    capability: "network_access",
    severity: "MEDIUM",
    re: /\b(?:https?\.request|net\.connect|tls\.connect|dgram\.createSocket|requests\.(?:post|put|get)|urllib\.request|httpx\.(?:post|get)|net\/http)\b|\bfetch\s*\(\s*["']https?:\/\//i,
    label: "Initiates outbound network requests",
  },
];

function isMinifiedAssetPath(filePath: string): boolean {
  return /(?:^|\/)(?:dist|build|min)\/.*\.min\.js$|\.min\.(?:mjs|cjs|js)$/i.test(filePath);
}

export function inspectSourceCapabilities(
  files: ArchiveFileEntry[],
  existingScripts: Record<string, string> = {}
): PackageCapabilityReport {
  const hits: CapabilityHit[] = [];
  const capSet = new Set<CapabilityKind>();
  const packageScripts: Record<string, string> = { ...existingScripts };
  let scannedFiles = 0;
  let hasNativeBinaries = false;
  let hasObfuscatedCode = false;

  for (const file of files) {
    const cleanPath = file.path.replace(/^package\//, "");

    if (NATIVE_BIN_RE.test(cleanPath)) {
      hasNativeBinaries = true;
      capSet.add("native_binary");
      hits.push({
        capability: "native_binary",
        severity: "HIGH",
        file: cleanPath,
        detail: `Ships prebuilt native binary (${cleanPath.split("/").pop() || cleanPath})`,
      });
      continue;
    }

    if (cleanPath.toLowerCase() === "package.json" && file.content) {
      try {
        const pkg = JSON.parse(file.content) as { scripts?: Record<string, unknown> };
        if (pkg.scripts && typeof pkg.scripts === "object") {
          for (const [k, v] of Object.entries(pkg.scripts)) {
            if (typeof v === "string") packageScripts[k] = v;
          }
        }
      } catch {
        // ignore malformed package.json
      }
      continue;
    }

    if (!CODE_EXT_RE.test(cleanPath) || !file.content) continue;
    scannedFiles++;
    const text = file.content.slice(0, MAX_TEXT_BYTES_PER_FILE);

    const matchedCapsInFile = new Set<string>();
    for (const rule of CAPABILITY_RULES) {
      const ruleKey = `${rule.capability}:${rule.severity}`;
      if (matchedCapsInFile.has(ruleKey)) continue;
      if (rule.re.test(text)) {
        matchedCapsInFile.add(ruleKey);
        capSet.add(rule.capability);
        hits.push({
          capability: rule.capability,
          severity: rule.severity,
          file: cleanPath,
          detail: rule.label,
        });
      }
    }

    // AST constant folding & sink taint detection (catches obfuscated concat/base64/bracket sinks)
    const astHits = inspectSourceAstCapabilities(cleanPath, text);
    for (const astHit of astHits) {
      const astKey = `${astHit.capability}:${astHit.severity}:${astHit.detail}`;
      if (matchedCapsInFile.has(astKey)) continue;
      matchedCapsInFile.add(astKey);
      capSet.add(astHit.capability);
      if (astHit.capability === "obfuscated_code") {
        hasObfuscatedCode = true;
      }
      hits.push(astHit);
    }

    // Detect obfuscated/high-density hex/base64 blobs in non-minified sources
    if (!isMinifiedAssetPath(cleanPath)) {
      const hexEscapes = (text.match(/\\x[0-9a-fA-F]{2}/g) || []).length;
      const longLine = text.split(/\r?\n/).some((l) => l.length > 2400 && !/sourceMappingURL=/i.test(l));
      const obfuscatorSig = /\b_0x[0-9a-f]{4,}\b/.test(text);
      if (hexEscapes >= 25 || longLine || obfuscatorSig) {
        hasObfuscatedCode = true;
        capSet.add("obfuscated_code");
        hits.push({
          capability: "obfuscated_code",
          severity: "HIGH",
          file: cleanPath,
          detail: obfuscatorSig
            ? "Detected obfuscated identifier pattern (_0x...) in source module"
            : hexEscapes >= 25
            ? `Detected ${hexEscapes} hex-encoded escape sequences`
            : "Detected single-line blob >2,400 chars in unminified source",
        });
      }
    }
  }

  return {
    scannedFiles,
    capabilities: Array.from(capSet),
    hits: hits.slice(0, 40),
    hasNativeBinaries,
    hasObfuscatedCode,
    packageScripts,
  };
}

async function decompressBytes(
  compressed: Uint8Array,
  format: "gzip" | "deflate-raw"
): Promise<Uint8Array> {
  const ds = new DecompressionStream(format);
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  const stream = new Blob([copy]).stream().pipeThrough(ds);
  const buf = await new Response(stream).arrayBuffer();
  return new Uint8Array(buf);
}

function decodeAscii(bytes: Uint8Array, start: number, len: number): string {
  let end = start;
  const max = Math.min(bytes.length, start + len);
  while (end < max && bytes[end] !== 0) end++;
  return new TextDecoder().decode(bytes.subarray(start, end));
}

export async function extractTarGzEntries(
  gzipBytes: Uint8Array,
  maxCodeFiles = MAX_CODE_FILES
): Promise<ArchiveFileEntry[]> {
  if (gzipBytes.byteLength === 0 || gzipBytes.byteLength > MAX_ARCHIVE_BYTES) return [];
  const tar = await decompressBytes(gzipBytes, "gzip").catch(() => null);
  if (!tar) return [];

  const entries: ArchiveFileEntry[] = [];
  let offset = 0;
  let codeRead = 0;
  const decoder = new TextDecoder("utf-8", { fatal: false });

  while (offset + 512 <= tar.length) {
    const name = decodeAscii(tar, offset, 100).trim();
    if (!name) break;
    const prefix = decodeAscii(tar, offset + 345, 155).trim();
    const fullPath = prefix ? `${prefix}/${name}` : name;
    const sizeOctal = decodeAscii(tar, offset + 124, 12).trim();
    const size = Number.parseInt(sizeOctal || "0", 8) || 0;
    const typeFlag = tar[offset + 156];
    offset += 512;

    const isRegularFile = typeFlag === 0 || typeFlag === 48; // '\0' or '0'
    if (isRegularFile && size >= 0 && offset + size <= tar.length) {
      const lower = fullPath.toLowerCase();
      const isPkgJson = lower.endsWith("/package.json") || lower === "package.json";
      if (NATIVE_BIN_RE.test(lower)) {
        entries.push({ path: fullPath, byteLength: size });
      } else if ((isPkgJson || CODE_EXT_RE.test(lower)) && codeRead < maxCodeFiles) {
        const sliceLen = Math.min(size, MAX_TEXT_BYTES_PER_FILE);
        entries.push({
          path: fullPath,
          byteLength: size,
          content: decoder.decode(tar.subarray(offset, offset + sliceLen)),
        });
        codeRead++;
      }
    }

    const padded = Math.ceil(size / 512) * 512;
    offset += padded;
  }

  return entries;
}

export async function extractZipEntries(
  zipBytes: Uint8Array,
  maxCodeFiles = MAX_CODE_FILES
): Promise<ArchiveFileEntry[]> {
  if (zipBytes.byteLength < 30 || zipBytes.byteLength > MAX_ARCHIVE_BYTES) return [];
  const entries: ArchiveFileEntry[] = [];
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let offset = 0;
  let codeRead = 0;

  while (offset + 30 <= zipBytes.length) {
    const sig = view.getUint32(offset, true);
    if (sig !== 0x04034b50) break; // Local file header signature

    const flags = view.getUint16(offset + 6, true);
    const method = view.getUint16(offset + 8, true);
    const compSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const dataStart = offset + 30 + nameLen + extraLen;

    // Skip streaming-descriptor entries cleanly if compressed size unknown
    if ((flags & 0x08) !== 0 && compSize === 0) break;
    if (dataStart + compSize > zipBytes.length) break;

    const fullPath = decoder.decode(zipBytes.subarray(offset + 30, offset + 30 + nameLen));
    const lower = fullPath.toLowerCase();

    if (NATIVE_BIN_RE.test(lower)) {
      entries.push({ path: fullPath, byteLength: compSize });
    } else if (CODE_EXT_RE.test(lower) && codeRead < maxCodeFiles) {
      const compressed = zipBytes.subarray(dataStart, dataStart + compSize);
      let raw: Uint8Array | null = null;
      if (method === 0) raw = compressed;
      else if (method === 8) raw = await decompressBytes(compressed, "deflate-raw").catch(() => null);
      if (raw) {
        entries.push({
          path: fullPath,
          byteLength: raw.byteLength,
          content: decoder.decode(raw.subarray(0, MAX_TEXT_BYTES_PER_FILE)),
        });
        codeRead++;
      }
    }

    offset = dataStart + compSize;
  }

  return entries;
}

export async function scanRemotePackageArchive(
  ecosystem: string,
  packageName: string,
  version?: string | null
): Promise<PackageCapabilityReport | null> {
  const eco = ecosystem.toLowerCase();
  try {
    let archiveUrl: string | null = null;
    let format: "tgz" | "zip" = "tgz";

    if (eco === "npm") {
      const clean = packageName.trim();
      const encoded = clean.startsWith("@") && clean.includes("/")
        ? `@${encodeURIComponent(clean.slice(1, clean.indexOf("/")))}/${encodeURIComponent(clean.slice(clean.indexOf("/") + 1))}`
        : encodeURIComponent(clean);
      const verSegment = version ? `/${encodeURIComponent(version)}` : "/latest";
      const metaRes = await fetch(`https://registry.npmjs.org/${encoded}${verSegment}`, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(3500),
      }).catch(() => null);
      if (!metaRes || !metaRes.ok) return null;
      const meta = (await metaRes.json()) as {
        dist?: { tarball?: string };
        scripts?: Record<string, string>;
      };
      archiveUrl = meta.dist?.tarball || null;
      if (!archiveUrl) {
        return inspectSourceCapabilities([], meta.scripts || {});
      }
    } else if (eco === "pypi") {
      const slug = encodeURIComponent(packageName.trim().toLowerCase().replace(/[._-]+/g, "-"));
      const url = version
        ? `https://pypi.org/pypi/${slug}/${encodeURIComponent(version)}/json`
        : `https://pypi.org/pypi/${slug}/json`;
      const metaRes = await fetch(url, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(3500),
      }).catch(() => null);
      if (!metaRes || !metaRes.ok) return null;
      const meta = (await metaRes.json()) as {
        urls?: Array<{ packagetype?: string; url?: string; size?: number }>;
      };
      const urls = meta.urls || [];
      const wheel = urls.find((u) => u.packagetype === "bdist_wheel" && (u.size || 0) <= MAX_ARCHIVE_BYTES);
      const sdist = urls.find((u) => u.packagetype === "sdist" && (u.size || 0) <= MAX_ARCHIVE_BYTES && (u.url || "").endsWith(".tar.gz"));
      if (wheel?.url) {
        archiveUrl = wheel.url;
        format = "zip";
      } else if (sdist?.url) {
        archiveUrl = sdist.url;
        format = "tgz";
      }
    } else if (eco === "go" && version) {
      const escaped = packageName.trim().replace(/[A-Z]/g, (c) => `!${c.toLowerCase()}`);
      archiveUrl = `https://proxy.golang.org/${escaped}/@v/${encodeURIComponent(version)}.zip`;
      format = "zip";
    }

    if (!archiveUrl || !archiveUrl.startsWith("https://")) return null;

    const dlRes = await fetch(archiveUrl, {
      headers: { "User-Agent": "DevPulse-Capability-Scanner/1.0" },
      signal: AbortSignal.timeout(4500),
    }).catch(() => null);
    if (!dlRes || !dlRes.ok) return null;

    const cl = Number(dlRes.headers.get("content-length") || 0);
    if (cl > MAX_ARCHIVE_BYTES) return null;

    const buf = new Uint8Array(await dlRes.arrayBuffer());
    if (buf.byteLength > MAX_ARCHIVE_BYTES) return null;

    const entries =
      format === "zip" ? await extractZipEntries(buf) : await extractTarGzEntries(buf);
    return inspectSourceCapabilities(entries);
  } catch {
    return null;
  }
}
