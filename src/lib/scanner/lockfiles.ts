/**
 * Universal Lockfile & Dependency Graph Parsers
 * Supports npm (package-lock.json, pnpm-lock.yaml, yarn.lock),
 * PyPI (poetry.lock, uv.lock, requirements.txt), and Go (go.sum, go.mod).
 * Zero external runtime dependencies so it executes fast inside Cloudflare Workers.
 */

export type LockfileEcosystem = "npm" | "pypi" | "go";

export interface ParsedLockfileDependency {
  ecosystem: LockfileEcosystem;
  packageName: string;
  version: string | null;
  relation: "direct" | "transitive";
  edgeKind: "prod" | "dev" | "indirect";
  parentPackage: string | null;
  sourceFile: string;
}

export interface LockfileEdge {
  ecosystem: LockfileEcosystem;
  fromPackage: string;
  toPackage: string;
  toVersion: string | null;
  edgeKind: "direct" | "transitive" | "dev";
  sourceFile: string;
}

export interface LockfileScanSummary {
  lockfilesFound: string[];
  totalDependencies: number;
  directCount: number;
  transitiveCount: number;
  byEcosystem: Record<LockfileEcosystem, number>;
  dependencies: ParsedLockfileDependency[];
  edges: LockfileEdge[];
  truncated: boolean;
}

export const SUPPORTED_LOCKFILE_NAMES = new Set([
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "poetry.lock",
  "uv.lock",
  "requirements.txt",
  "go.sum",
]);

const MAX_GRAPH_DEPENDENCIES = 1200;
const MAX_GRAPH_EDGES = 2500;

function normalizePyPiName(name: string): string {
  return name.trim().toLowerCase().replace(/[._-]+/g, "-");
}

function unquoteYamlOrToml(raw: string): string {
  const s = raw.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1).trim();
  }
  return s;
}

export function extractDirectNamesFromPackageJson(raw: string | null | undefined): {
  prod: Set<string>;
  dev: Set<string>;
} {
  const prod = new Set<string>();
  const dev = new Set<string>();
  if (!raw) return { prod, dev };
  try {
    const parsed = JSON.parse(raw) as {
      dependencies?: Record<string, unknown>;
      devDependencies?: Record<string, unknown>;
    };
    for (const k of Object.keys(parsed.dependencies || {})) prod.add(k);
    for (const k of Object.keys(parsed.devDependencies || {})) dev.add(k);
  } catch {
    // ignore malformed package.json
  }
  return { prod, dev };
}

export function extractDirectNamesFromPyproject(raw: string | null | undefined): Set<string> {
  const out = new Set<string>();
  if (!raw) return out;
  // PEP 621 `dependencies = [ "fastapi>=0.110", ... ]`
  const pepDeps = raw.match(/^\s*dependencies\s*=\s*\[([\s\S]*?)\]/m);
  if (pepDeps) {
    for (const match of pepDeps[1].matchAll(/["']([A-Za-z0-9_.-]+)(?:\[[^\]]*\])?[^"']*["']/g)) {
      if (match[1]) out.add(normalizePyPiName(match[1]));
    }
  }
  // Poetry `[tool.poetry.dependencies]`
  const poetryMatch = raw.match(/\[tool\.poetry\.dependencies\]([\s\S]*?)(?:\n\[|$)/i);
  if (poetryMatch) {
    for (const line of poetryMatch[1].split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z0-9_.-]+)\s*=/);
      if (m && m[1].toLowerCase() !== "python") {
        out.add(normalizePyPiName(m[1]));
      }
    }
  }
  return out;
}

export function parsePackageLockJson(
  raw: string,
  directHints?: { prod: Set<string>; dev: Set<string> }
): { dependencies: ParsedLockfileDependency[]; edges: LockfileEdge[] } {
  const dependencies: ParsedLockfileDependency[] = [];
  const edges: LockfileEdge[] = [];
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return { dependencies, edges };
  }

  const rootPkg = (parsed.packages as Record<string, Record<string, unknown>> | undefined)?.[""];
  const rootProd = new Set<string>([
    ...Array.from(directHints?.prod || []),
    ...Object.keys((rootPkg?.dependencies as Record<string, unknown>) || {}),
  ]);
  const rootDev = new Set<string>([
    ...Array.from(directHints?.dev || []),
    ...Object.keys((rootPkg?.devDependencies as Record<string, unknown>) || {}),
  ]);

  const packagesMap = parsed.packages as Record<string, Record<string, unknown>> | undefined;
  if (packagesMap && typeof packagesMap === "object") {
    const versionByName = new Map<string, string>();
    const seen = new Set<string>();

    for (const [pkgPath, entry] of Object.entries(packagesMap)) {
      if (!pkgPath || pkgPath === "" || !entry || typeof entry !== "object") continue;
      if (entry.link === true) continue;
      const lastSegmentIdx = pkgPath.lastIndexOf("node_modules/");
      if (lastSegmentIdx === -1) continue;
      const pkgName = pkgPath.slice(lastSegmentIdx + "node_modules/".length);
      if (!pkgName) continue;
      const version = typeof entry.version === "string" ? entry.version.trim() : null;
      const key = `${pkgName}@${version || "latest"}`;
      if (seen.has(key)) continue;
      seen.add(key);

      if (version && !versionByName.has(pkgName)) {
        versionByName.set(pkgName, version);
      }

      const depth = (pkgPath.match(/node_modules\//g) || []).length;
      const isDirectName = rootProd.has(pkgName) || rootDev.has(pkgName);
      const isDirect = isDirectName || (rootProd.size === 0 && rootDev.size === 0 && depth === 1);
      const isDev = Boolean(entry.dev) || (!rootProd.has(pkgName) && rootDev.has(pkgName));

      let parentPackage: string | null = null;
      if (depth > 1) {
        const prefix = pkgPath.slice(0, lastSegmentIdx).replace(/\/$/, "");
        const prevIdx = prefix.lastIndexOf("node_modules/");
        if (prevIdx !== -1) {
          parentPackage = prefix.slice(prevIdx + "node_modules/".length) || null;
        }
      }

      dependencies.push({
        ecosystem: "npm",
        packageName: pkgName,
        version,
        relation: isDirect ? "direct" : "transitive",
        edgeKind: isDev ? "dev" : isDirect ? "prod" : "indirect",
        parentPackage,
        sourceFile: "package-lock.json",
      });

      const subDeps = entry.dependencies as Record<string, unknown> | undefined;
      if (subDeps && typeof subDeps === "object") {
        for (const child of Object.keys(subDeps)) {
          edges.push({
            ecosystem: "npm",
            fromPackage: pkgName,
            toPackage: child,
            toVersion: versionByName.get(child) || null,
            edgeKind: "transitive",
            sourceFile: "package-lock.json",
          });
        }
      }
    }

    for (const d of dependencies) {
      if (d.relation === "direct") {
        edges.push({
          ecosystem: "npm",
          fromPackage: "__root__",
          toPackage: d.packageName,
          toVersion: d.version,
          edgeKind: d.edgeKind === "dev" ? "dev" : "direct",
          sourceFile: "package-lock.json",
        });
      }
    }
    return { dependencies, edges };
  }

  // Fallback for lockfileVersion 1 (`dependencies` nested tree)
  const v1Deps = parsed.dependencies as Record<string, Record<string, unknown>> | undefined;
  const seenV1 = new Set<string>();
  function walkV1(
    node: Record<string, Record<string, unknown>> | undefined,
    parentPkg: string | null,
    depth: number
  ) {
    if (!node || typeof node !== "object") return;
    for (const [pkgName, meta] of Object.entries(node)) {
      if (!meta || typeof meta !== "object") continue;
      const version = typeof meta.version === "string" ? meta.version.trim() : null;
      const key = `${pkgName}@${version || "latest"}`;
      const isDirect = depth === 0 || rootProd.has(pkgName) || rootDev.has(pkgName);
      const isDev = Boolean(meta.dev);
      if (!seenV1.has(key)) {
        seenV1.add(key);
        dependencies.push({
          ecosystem: "npm",
          packageName: pkgName,
          version,
          relation: isDirect ? "direct" : "transitive",
          edgeKind: isDev ? "dev" : isDirect ? "prod" : "indirect",
          parentPackage: parentPkg,
          sourceFile: "package-lock.json",
        });
      }
      edges.push({
        ecosystem: "npm",
        fromPackage: parentPkg || "__root__",
        toPackage: pkgName,
        toVersion: version,
        edgeKind: parentPkg ? "transitive" : isDev ? "dev" : "direct",
        sourceFile: "package-lock.json",
      });
      if (meta.dependencies && typeof meta.dependencies === "object") {
        walkV1(meta.dependencies as Record<string, Record<string, unknown>>, pkgName, depth + 1);
      }
    }
  }
  walkV1(v1Deps, null, 0);
  return { dependencies, edges };
}

function splitNpmPkgVersionSpecifier(rawKey: string): { packageName: string; version: string | null } | null {
  let clean = unquoteYamlOrToml(rawKey.replace(/:\s*(?:\{\s*\})?\s*$/, "")).trim();
  if (!clean) return null;
  if (clean.startsWith("/")) clean = clean.slice(1);
  // Strip pnpm peer suffixes e.g. `zod@3.23.8(react@18.2.0)` or `_react@18.2.0`
  const parenIdx = clean.indexOf("(");
  if (parenIdx > 0) clean = clean.slice(0, parenIdx);
  const underscoreIdx = clean.indexOf("_");
  if (underscoreIdx > 0 && clean.includes("@")) {
    const afterAt = clean.slice(clean.lastIndexOf("@") + 1);
    if (afterAt.includes("_")) {
      clean = clean.slice(0, clean.lastIndexOf("@") + 1 + afterAt.indexOf("_"));
    }
  }

  // pnpm v6/v9 format: `@scope/pkg@1.2.3` or `pkg@1.2.3`
  const lastAt = clean.lastIndexOf("@");
  if (lastAt > 0) {
    const name = clean.slice(0, lastAt);
    const ver = clean.slice(lastAt + 1);
    if (name && ver && !ver.includes("/")) {
      return { packageName: name, version: ver };
    }
  }

  // Legacy pnpm format: `@scope/pkg/1.2.3` or `pkg/1.2.3`
  const parts = clean.split("/");
  if (clean.startsWith("@") && parts.length >= 3) {
    return { packageName: `${parts[0]}/${parts[1]}`, version: parts[2] || null };
  }
  if (!clean.startsWith("@") && parts.length >= 2) {
    return { packageName: parts[0], version: parts[1] || null };
  }
  return null;
}

export function parsePnpmLockYaml(
  raw: string,
  directHints?: { prod: Set<string>; dev: Set<string> }
): { dependencies: ParsedLockfileDependency[]; edges: LockfileEdge[] } {
  const dependencies: ParsedLockfileDependency[] = [];
  const edges: LockfileEdge[] = [];
  const lines = raw.split(/\r?\n/);

  const rootProd = new Set<string>(directHints?.prod || []);
  const rootDev = new Set<string>(directHints?.dev || []);

  // Pass 1: collect root dependencies / importers direct list
  let section: "none" | "importers" | "root_deps" | "root_dev" | "packages" | "snapshots" = "none";
  let importerSub: "none" | "deps" | "dev" = "none";

  const seenPkg = new Set<string>();
  let currentPkgName: string | null = null;
  let inPkgDeps = false;

  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const indent = line.search(/\S/);

    if (indent === 0) {
      const top = line.trim();
      importerSub = "none";
      currentPkgName = null;
      inPkgDeps = false;
      if (top.startsWith("importers:")) section = "importers";
      else if (top.startsWith("dependencies:")) section = "root_deps";
      else if (top.startsWith("devDependencies:")) section = "root_dev";
      else if (top.startsWith("packages:")) section = "packages";
      else if (top.startsWith("snapshots:")) section = "snapshots";
      else section = "none";
      continue;
    }

    if (section === "root_deps" && indent === 2) {
      const m = line.trim().match(/^['"]?(@?[^:'"]+)['"]?:/);
      if (m) rootProd.add(m[1]);
    } else if (section === "root_dev" && indent === 2) {
      const m = line.trim().match(/^['"]?(@?[^:'"]+)['"]?:/);
      if (m) rootDev.add(m[1]);
    } else if (section === "importers") {
      if (indent === 4) {
        const sub = line.trim();
        if (sub.startsWith("dependencies:")) importerSub = "deps";
        else if (sub.startsWith("devDependencies:")) importerSub = "dev";
        else importerSub = "none";
      } else if (indent === 6 && importerSub !== "none") {
        const m = line.trim().match(/^['"]?(@?[^:'"]+)['"]?:/);
        if (m) {
          if (importerSub === "deps") rootProd.add(m[1]);
          else rootDev.add(m[1]);
        }
      }
    } else if ((section === "packages" || section === "snapshots") && indent === 2) {
      inPkgDeps = false;
      const spec = splitNpmPkgVersionSpecifier(line.trim());
      if (spec) {
        currentPkgName = spec.packageName;
        const key = `${spec.packageName}@${spec.version || "latest"}`;
        if (!seenPkg.has(key)) {
          seenPkg.add(key);
          const isDirect = rootProd.has(spec.packageName) || rootDev.has(spec.packageName);
          const isDev = !rootProd.has(spec.packageName) && rootDev.has(spec.packageName);
          dependencies.push({
            ecosystem: "npm",
            packageName: spec.packageName,
            version: spec.version,
            relation: isDirect ? "direct" : "transitive",
            edgeKind: isDev ? "dev" : isDirect ? "prod" : "indirect",
            parentPackage: null,
            sourceFile: "pnpm-lock.yaml",
          });
          if (isDirect) {
            edges.push({
              ecosystem: "npm",
              fromPackage: "__root__",
              toPackage: spec.packageName,
              toVersion: spec.version,
              edgeKind: isDev ? "dev" : "direct",
              sourceFile: "pnpm-lock.yaml",
            });
          }
        }
      } else {
        currentPkgName = null;
      }
    } else if ((section === "packages" || section === "snapshots") && currentPkgName) {
      if (indent === 4) {
        inPkgDeps = line.trim().startsWith("dependencies:");
      } else if (indent === 6 && inPkgDeps) {
        const m = line.trim().match(/^['"]?(@?[^:'"]+)['"]?:\s*(.+)$/);
        if (m) {
          const child = m[1];
          const rawVer = unquoteYamlOrToml(m[2]).split("(")[0].trim();
          edges.push({
            ecosystem: "npm",
            fromPackage: currentPkgName,
            toPackage: child,
            toVersion: rawVer || null,
            edgeKind: "transitive",
            sourceFile: "pnpm-lock.yaml",
          });
        }
      }
    }
  }

  return { dependencies, edges };
}

function extractYarnPkgName(descriptor: string): string | null {
  const clean = unquoteYamlOrToml(descriptor).replace(/:$/, "").trim();
  if (!clean) return null;
  const firstSpec = clean.split(",")[0].trim();
  const norm = unquoteYamlOrToml(firstSpec);
  if (!norm) return null;
  // `@scope/pkg@^1.0.0` or `pkg@npm:^1.0.0`
  if (norm.startsWith("@")) {
    const secondAt = norm.indexOf("@", 1);
    return secondAt > 1 ? norm.slice(0, secondAt) : norm;
  }
  const atIdx = norm.indexOf("@");
  return atIdx > 0 ? norm.slice(0, atIdx) : norm;
}

export function parseYarnLock(
  raw: string,
  directHints?: { prod: Set<string>; dev: Set<string> }
): { dependencies: ParsedLockfileDependency[]; edges: LockfileEdge[] } {
  const dependencies: ParsedLockfileDependency[] = [];
  const edges: LockfileEdge[] = [];
  const rootProd = directHints?.prod || new Set<string>();
  const rootDev = directHints?.dev || new Set<string>();

  const seen = new Set<string>();
  let curName: string | null = null;
  let curVer: string | null = null;
  let curDeps: string[] = [];
  let inDepsBlock = false;

  const flushBlock = () => {
    if (!curName) return;
    const key = `${curName}@${curVer || "latest"}`;
    const isDirect = rootProd.has(curName) || rootDev.has(curName);
    const isDev = !rootProd.has(curName) && rootDev.has(curName);
    if (!seen.has(key)) {
      seen.add(key);
      dependencies.push({
        ecosystem: "npm",
        packageName: curName,
        version: curVer,
        relation: isDirect ? "direct" : "transitive",
        edgeKind: isDev ? "dev" : isDirect ? "prod" : "indirect",
        parentPackage: null,
        sourceFile: "yarn.lock",
      });
      if (isDirect) {
        edges.push({
          ecosystem: "npm",
          fromPackage: "__root__",
          toPackage: curName,
          toVersion: curVer,
          edgeKind: isDev ? "dev" : "direct",
          sourceFile: "yarn.lock",
        });
      }
    }
    for (const child of curDeps) {
      edges.push({
        ecosystem: "npm",
        fromPackage: curName,
        toPackage: child,
        toVersion: null,
        edgeKind: "transitive",
        sourceFile: "yarn.lock",
      });
    }
    curName = null;
    curVer = null;
    curDeps = [];
    inDepsBlock = false;
  };

  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const indent = line.search(/\S/);
    if (indent === 0) {
      if (trimmed.startsWith("__metadata:")) {
        flushBlock();
        continue;
      }
      if (trimmed.endsWith(":")) {
        flushBlock();
        curName = extractYarnPkgName(trimmed);
      }
      continue;
    }

    if (!curName) continue;
    if (indent === 2) {
      inDepsBlock = false;
      const verMatch = trimmed.match(/^version(?::\s*|\s+)["']?([^"'\s]+)["']?$/);
      if (verMatch) {
        curVer = verMatch[1];
      } else if (trimmed === "dependencies:") {
        inDepsBlock = true;
      }
    } else if (indent >= 4 && inDepsBlock) {
      const depMatch = trimmed.match(/^["']?(@?[^"'\s:]+)["']?(?::|\s+)/);
      if (depMatch) {
        curDeps.push(depMatch[1]);
      }
    }
  }
  flushBlock();

  return { dependencies, edges };
}

export function parsePoetryOrUvLock(
  raw: string,
  sourceFile: "poetry.lock" | "uv.lock",
  directPyprojectNames?: Set<string>
): { dependencies: ParsedLockfileDependency[]; edges: LockfileEdge[] } {
  const dependencies: ParsedLockfileDependency[] = [];
  const edges: LockfileEdge[] = [];
  const directSet = directPyprojectNames || new Set<string>();
  const blocks = raw.split(/^\[\[package\]\]/m).slice(1);
  const seen = new Set<string>();

  for (const block of blocks) {
    const nameMatch = block.match(/^\s*name\s*=\s*["']([^"']+)["']/m);
    const verMatch = block.match(/^\s*version\s*=\s*["']([^"']+)["']/m);
    if (!nameMatch) continue;
    // uv.lock emits a virtual entry for the repo root itself
    if (sourceFile === "uv.lock" && /\[package\.metadata\]|virtual\s*=\s*"\."|editable\s*=\s*"\."/i.test(block)) {
      continue;
    }
    const pkgName = normalizePyPiName(nameMatch[1]);
    const version = verMatch?.[1]?.trim() || null;
    const isDev = /category\s*=\s*["']dev["']|groups\s*=\s*\[[^\]]*["']dev["']/i.test(block);
    const isDirect = directSet.has(pkgName);
    const key = `${pkgName}@${version || "latest"}`;
    if (!seen.has(key)) {
      seen.add(key);
      dependencies.push({
        ecosystem: "pypi",
        packageName: pkgName,
        version,
        relation: isDirect ? "direct" : "transitive",
        edgeKind: isDev ? "dev" : isDirect ? "prod" : "indirect",
        parentPackage: null,
        sourceFile,
      });
      if (isDirect) {
        edges.push({
          ecosystem: "pypi",
          fromPackage: "__root__",
          toPackage: pkgName,
          toVersion: version,
          edgeKind: isDev ? "dev" : "direct",
          sourceFile,
        });
      }
    }

    // Poetry dependencies table
    const poetryDepsMatch = block.match(/\[package\.dependencies\]([\s\S]*?)(?:\n\[|$)/);
    if (poetryDepsMatch) {
      for (const depLine of poetryDepsMatch[1].split(/\r?\n/)) {
        const dm = depLine.match(/^\s*([A-Za-z0-9_.-]+)\s*=/);
        if (dm && dm[1].toLowerCase() !== "python") {
          edges.push({
            ecosystem: "pypi",
            fromPackage: pkgName,
            toPackage: normalizePyPiName(dm[1]),
            toVersion: null,
            edgeKind: "transitive",
            sourceFile,
          });
        }
      }
    }

    // uv.lock `dependencies = [ { name = "starlette" }, ... ]`
    const uvDepsMatch = block.match(/^\s*dependencies\s*=\s*\[([\s\S]*?)\]/m);
    if (uvDepsMatch) {
      for (const dm of uvDepsMatch[1].matchAll(/name\s*=\s*["']([A-Za-z0-9_.-]+)["']/g)) {
        if (dm[1]) {
          edges.push({
            ecosystem: "pypi",
            fromPackage: pkgName,
            toPackage: normalizePyPiName(dm[1]),
            toVersion: null,
            edgeKind: "transitive",
            sourceFile,
          });
        }
      }
    }
  }

  return { dependencies, edges };
}

export function parseRequirementsTxt(raw: string): {
  dependencies: ParsedLockfileDependency[];
  edges: LockfileEdge[];
} {
  const dependencies: ParsedLockfileDependency[] = [];
  const edges: LockfileEdge[] = [];
  const seen = new Set<string>();

  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.split("#")[0].split(";")[0].trim();
    if (!line || line.startsWith("-") || line.includes("://") || line.startsWith(".")) continue;
    const cleaned = line.replace(/\[[^\]]*\]/g, "").trim();
    const match = cleaned.match(/^([A-Za-z0-9_.-]+)\s*(?:(===?|~=|>=|<=|>|<)\s*([A-Za-z0-9_.*+-]+))?/);
    if (!match) continue;
    const pkgName = normalizePyPiName(match[1]);
    const op = match[2];
    const ver = match[3] || null;
    const exactVer = op === "==" || op === "===" ? ver : null;
    const key = `${pkgName}@${exactVer || "latest"}`;
    if (seen.has(key)) continue;
    seen.add(key);

    dependencies.push({
      ecosystem: "pypi",
      packageName: pkgName,
      version: exactVer,
      relation: "direct",
      edgeKind: "prod",
      parentPackage: null,
      sourceFile: "requirements.txt",
    });
    edges.push({
      ecosystem: "pypi",
      fromPackage: "__root__",
      toPackage: pkgName,
      toVersion: exactVer,
      edgeKind: "direct",
      sourceFile: "requirements.txt",
    });
  }

  return { dependencies, edges };
}

export function extractGoModDirectModules(goModRaw: string | null | undefined): {
  direct: Set<string>;
  indirect: Set<string>;
  versions: Map<string, string>;
} {
  const direct = new Set<string>();
  const indirect = new Set<string>();
  const versions = new Map<string, string>();
  if (!goModRaw) return { direct, indirect, versions };

  let inRequireBlock = false;
  for (const line of goModRaw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("//")) continue;
    if (/^require\s*\($/.test(trimmed)) {
      inRequireBlock = true;
      continue;
    }
    if (inRequireBlock && trimmed === ")") {
      inRequireBlock = false;
      continue;
    }
    const reqLine = inRequireBlock
      ? trimmed
      : trimmed.startsWith("require ")
      ? trimmed.slice("require ".length).trim()
      : null;
    if (!reqLine) continue;

    const isIndirect = /\/\/\s*indirect\b/i.test(reqLine);
    const codePart = reqLine.split("//")[0].trim();
    const m = codePart.match(/^([^\s]+)\s+(v[^\s]+)/);
    if (!m) continue;
    const mod = m[1];
    const ver = m[2];
    versions.set(mod, ver);
    if (isIndirect) indirect.add(mod);
    else direct.add(mod);
  }
  return { direct, indirect, versions };
}

export function parseGoSum(
  goSumRaw: string,
  goModRaw?: string | null
): { dependencies: ParsedLockfileDependency[]; edges: LockfileEdge[] } {
  const dependencies: ParsedLockfileDependency[] = [];
  const edges: LockfileEdge[] = [];
  const goMod = extractGoModDirectModules(goModRaw);
  const seen = new Set<string>();

  for (const line of goSumRaw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split(/\s+/);
    if (parts.length < 3) continue;
    const modPath = parts[0];
    const versionRaw = parts[1].replace(/\/go\.mod$/i, "");
    const key = `${modPath}@${versionRaw}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const isDirect = goMod.direct.has(modPath);
    dependencies.push({
      ecosystem: "go",
      packageName: modPath,
      version: versionRaw,
      relation: isDirect ? "direct" : "transitive",
      edgeKind: isDirect ? "prod" : "indirect",
      parentPackage: null,
      sourceFile: "go.sum",
    });
    if (isDirect) {
      edges.push({
        ecosystem: "go",
        fromPackage: "__root__",
        toPackage: modPath,
        toVersion: versionRaw,
        edgeKind: "direct",
        sourceFile: "go.sum",
      });
    }
  }

  return { dependencies, edges };
}

export function aggregateLockfileScans(
  lockfilesFound: string[],
  chunks: Array<{ dependencies: ParsedLockfileDependency[]; edges: LockfileEdge[] }>
): LockfileScanSummary {
  const dedupedDeps: ParsedLockfileDependency[] = [];
  const seenDeps = new Set<string>();
  const dedupedEdges: LockfileEdge[] = [];
  const seenEdges = new Set<string>();
  const byEcosystem: Record<LockfileEcosystem, number> = { npm: 0, pypi: 0, go: 0 };

  let totalRaw = 0;
  for (const chunk of chunks) {
    for (const dep of chunk.dependencies) {
      const key = `${dep.ecosystem}:${dep.packageName}:${dep.version || "latest"}`;
      if (seenDeps.has(key)) continue;
      seenDeps.add(key);
      totalRaw++;
      if (dedupedDeps.length < MAX_GRAPH_DEPENDENCIES) {
        dedupedDeps.push(dep);
        byEcosystem[dep.ecosystem] = (byEcosystem[dep.ecosystem] || 0) + 1;
      }
    }
    for (const edge of chunk.edges) {
      const key = `${edge.ecosystem}:${edge.fromPackage}->${edge.toPackage}:${edge.toVersion || ""}`;
      if (seenEdges.has(key)) continue;
      seenEdges.add(key);
      if (dedupedEdges.length < MAX_GRAPH_EDGES) {
        dedupedEdges.push(edge);
      }
    }
  }

  const directCount = dedupedDeps.filter((d) => d.relation === "direct").length;
  const transitiveCount = dedupedDeps.length - directCount;

  return {
    lockfilesFound,
    totalDependencies: totalRaw,
    directCount,
    transitiveCount,
    byEcosystem,
    dependencies: dedupedDeps,
    edges: dedupedEdges,
    truncated: totalRaw > MAX_GRAPH_DEPENDENCIES,
  };
}
