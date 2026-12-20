import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

export const WATCHED_LOCKFILES = [
  "package.json",
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "pyproject.toml",
  "poetry.lock",
  "uv.lock",
  "requirements.txt",
  "go.mod",
  "go.sum",
];

const BUNDLE_ASSET_RE = /\.(?:js|mjs|cjs|css)$/i;

/**
 * Recursively sums gzipped byte sizes of compiled JS/CSS assets (skipping source maps).
 */
export function measureGzippedBundleBytes(targetDir) {
  if (!targetDir || !fs.existsSync(targetDir)) {
    return { totalBytes: 0, fileCount: 0, files: [] };
  }
  const files = [];
  let totalBytes = 0;

  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === ".git") continue;
        walk(full);
      } else if (entry.isFile() && BUNDLE_ASSET_RE.test(entry.name) && !entry.name.endsWith(".map")) {
        const raw = fs.readFileSync(full);
        const gzBytes = zlib.gzipSync(raw, { level: 6 }).length;
        totalBytes += gzBytes;
        files.push({
          file: path.relative(targetDir, full).replace(/\\/g, "/"),
          rawBytes: raw.length,
          gzipBytes: gzBytes,
        });
      }
    }
  };

  walk(targetDir);
  files.sort((a, b) => b.gzipBytes - a.gzipBytes);
  return { totalBytes, fileCount: files.length, files };
}

/**
 * Computes signed gzipped bundle size delta (`+14.2 kB gzipped`).
 */
export function computeBundleDelta(beforeBytes, afterBytes) {
  const before = Number.isFinite(beforeBytes) ? Math.max(0, beforeBytes) : 0;
  const after = Number.isFinite(afterBytes) ? Math.max(0, afterBytes) : 0;
  const deltaBytes = after - before;
  const deltaKbNum = Number((deltaBytes / 1024).toFixed(1));
  const sign = deltaKbNum > 0 ? "+" : "";
  const deltaKb = `${sign}${deltaKbNum.toFixed(1)}`;
  const afterKb = Number((after / 1024).toFixed(1));
  return {
    beforeBytes: before,
    afterBytes: after,
    deltaBytes,
    deltaKbNum,
    deltaKb,
    afterKb,
    deltaLabel: `${deltaKb} kB gzipped`,
  };
}

function extractNpmLockPackages(rawJson) {
  const map = new Map();
  if (!rawJson) return map;
  try {
    const parsed = JSON.parse(rawJson);
    if (parsed && typeof parsed.packages === "object" && parsed.packages) {
      for (const [pkgPath, meta] of Object.entries(parsed.packages)) {
        if (!pkgPath || !meta || typeof meta !== "object") continue;
        const idx = pkgPath.lastIndexOf("node_modules/");
        const name = idx >= 0 ? pkgPath.slice(idx + "node_modules/".length) : pkgPath;
        if (name && typeof meta.version === "string" && !map.has(name)) {
          map.set(name, meta.version);
        }
      }
    } else if (parsed && typeof parsed.dependencies === "object" && parsed.dependencies) {
      for (const [name, meta] of Object.entries(parsed.dependencies)) {
        if (meta && typeof meta.version === "string") {
          map.set(name, meta.version);
        }
      }
    }
  } catch {
    // ignore invalid json
  }
  return map;
}

/**
 * Computes added/upgraded/removed dependency tuples from package-lock.json when running standalone.
 */
export function diffNpmLockfiles(baseRaw, headRaw) {
  const baseMap = extractNpmLockPackages(baseRaw);
  const headMap = extractNpmLockPackages(headRaw);
  const changes = [];

  for (const [pkg, nextVersion] of headMap.entries()) {
    const prev = baseMap.get(pkg);
    if (!prev) {
      changes.push({ changeType: "added", ecosystem: "npm", packageName: pkg, previousVersion: null, nextVersion });
    } else if (prev !== nextVersion) {
      changes.push({ changeType: "upgraded", ecosystem: "npm", packageName: pkg, previousVersion: prev, nextVersion });
    }
  }
  for (const [pkg, prevVersion] of baseMap.entries()) {
    if (!headMap.has(pkg)) {
      changes.push({ changeType: "removed", ecosystem: "npm", packageName: pkg, previousVersion: prevVersion, nextVersion: null });
    }
  }
  return changes;
}

/**
 * Renders the sticky PR comment markdown combining supply-chain gate + bundle-size diff.
 * @param {{
 *   blocked: boolean;
 *   summary: string;
 *   addedCount: number;
 *   upgradedCount: number;
 *   removedCount: number;
 *   packages?: Array<Record<string, any>>;
 *   bundleDelta?: ReturnType<typeof computeBundleDelta> | null;
 *   endpoint?: string;
 * }} opts
 */
export function buildDevPulseActionComment({
  blocked,
  summary,
  addedCount,
  upgradedCount,
  removedCount,
  packages = [],
  bundleDelta = null,
  endpoint = "https://devpulse.ritualdev.in",
}) {
  const marker = "<!-- devpulse-supply-chain-action -->";
  const statusIcon = blocked ? "🚨" : "✅";
  const lines = [
    marker,
    `### ${statusIcon} DevPulse Supply-Chain & Bundle Gate`,
    "",
    summary,
    "",
    `- **Dependencies:** \`${addedCount}\` added, \`${upgradedCount}\` upgraded, \`${removedCount}\` removed`,
  ];

  if (bundleDelta) {
    lines.push(
      `- **Bundle Delta:** \`${bundleDelta.deltaLabel}\` (total \`${bundleDelta.afterKb.toFixed(1)} kB\` gzipped)`
    );
  }

  if (packages.length > 0) {
    lines.push(
      "",
      "| Package | Change | Grade | CVEs | Capabilities | Behavior Badge |",
      "| :--- | :--- | :---: | :---: | :--- | :--- |"
    );
    for (const p of packages.slice(0, 15)) {
      const ch = p.change || p;
      const ver = ch.previousVersion ? `${ch.previousVersion} → ${ch.nextVersion}` : ch.nextVersion || "—";
      const caps = (p.capabilities || []).join(", ") || "clean";
      const cves = Array.isArray(p.vulnerabilities) ? p.vulnerabilities.length : 0;
      const grade = p.grade || "A";
      const badgeUrl = `${endpoint.replace(/\/+$/, "")}/badge/behavior/${encodeURIComponent(ch.ecosystem)}/${ch.packageName}.svg`;
      lines.push(
        `| \`${ch.ecosystem}:${ch.packageName}\` | ${ch.changeType} (\`${ver}\`) | **${grade}** | ${cves} | ${caps} | ![behavior](${badgeUrl}) |`
      );
    }
  }

  return lines.join("\n");
}
