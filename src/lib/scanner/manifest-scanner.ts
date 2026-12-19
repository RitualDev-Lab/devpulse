import { escapeGoModulePath } from "@/lib/integrations/go";
import { isOfficialDockerBaseImage } from "@/lib/security/demo-project";
import { encodeSafePathSegments, encodeSingleSegment, resolveAllowedRegistryUrl } from "@/lib/security/outbound-url";
import { REGISTRY_ADAPTERS, type RegistryProviderId } from "@/lib/integrations/registry-adapter";
import {
  defaultGitBaseUrl,
  fetchGitRepoRawFile,
  fetchGitRepoStats,
  listGitRepoRootFiles,
  type GitProviderConfig,
} from "@/lib/integrations/git-provider";
import { fetchNuGetStats } from "@/lib/integrations/nuget";
import { fetchMavenStats } from "@/lib/integrations/maven";
import { fetchCppPackageStats } from "@/lib/integrations/cpp";
import { fetchSwiftStats } from "@/lib/integrations/swift";
import { fetchHackageStats } from "@/lib/integrations/hackage";
import { fetchLuaRocksStats } from "@/lib/integrations/luarocks";
import { fetchJuliaStats } from "@/lib/integrations/julia";
import { getPresetModuleSet, type StackPresetId } from "@/lib/dashboard/presets";
import type { ModuleId } from "@/lib/modules/types";
import {
  aggregateLockfileScans,
  extractDirectNamesFromPackageJson,
  extractDirectNamesFromPyproject,
  parseGoSum,
  parsePackageLockJson,
  parsePnpmLockYaml,
  parsePoetryOrUvLock,
  parseRequirementsTxt,
  parseYarnLock,
  type LockfileEdge,
  type LockfileScanSummary,
  type ParsedLockfileDependency,
} from "@/lib/scanner/lockfiles";

/**
 * Universal Root Manifest Auto-Scanner
 * Inspects repository root manifests and verifies existence against upstream registries
 * while strictly skipping private or unpublished web/application manifests.
 */

async function registryResourceExists(url: string): Promise<boolean> {
  try {
    const safeUrl = resolveAllowedRegistryUrl(url);
    if (!safeUrl) return false;
    const res = await fetch(safeUrl, {
      headers: {
        Accept: "application/json",
        "User-Agent": "DevPulse-Scanner/1.0",
      },
      signal: AbortSignal.timeout(2500),
      cache: "no-store",
    });
    return res.ok;
  } catch {
    return false;
  }
}

function encodeNpmPackagePath(packageName: string): string {
  const clean = packageName.trim();
  if (!clean.startsWith("@")) return encodeURIComponent(clean);
  const slashIdx = clean.indexOf("/");
  if (slashIdx <= 1) return encodeURIComponent(clean);
  return `@${encodeURIComponent(clean.slice(1, slashIdx))}/${encodeURIComponent(clean.slice(slashIdx + 1))}`;
}

export type SupportedStackEcosystem =
  | "javascript"
  | "python"
  | "go"
  | "flutter"
  | "rust"
  | "ruby"
  | "php"
  | "swift"
  | "android"
  | "jvm"
  | "dotnet"
  | "docker"
  | "mcp"
  | "vscode";

export interface DetectedStackManifest {
  ecosystem: SupportedStackEcosystem;
  manifestFile: string;
  framework?: string;
  packageName?: string;
  published: boolean;
}

export interface DetectedConnectorPackage {
  provider: RegistryProviderId;
  identifier: string;
  label: string;
  url: string;
  sourceFile: string;
}

export interface ScannedRepoResult {
  githubRepo: string;
  name: string;
  description: string;
  stars: number;
  forks: number;
  language: string;
  defaultBranch: string;
  detectedEcosystems: {
    npmPackage?: string;
    pypiPackage?: string;
    rustCrate?: string;
    goModule?: string;
    vscodeExtension?: string;
    mcpServerName?: string;
    dockerImage?: string;
  };
  detectedConnectors?: DetectedConnectorPackage[];
  detectedStacks: DetectedStackManifest[];
  dependencyGraph?: LockfileScanSummary;
  suggestedPreset: StackPresetId;
  suggestedModules: ModuleId[];
  summary: string[];
}

function getAuthHeader(userToken?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github.v3+json",
    "User-Agent": "DevPulse-Scanner/1.0",
  };

  if (userToken) {
    headers.Authorization = `Bearer ${userToken}`;
  } else if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  } else if (process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET) {
    const basic = Buffer.from(
      `${process.env.GITHUB_CLIENT_ID}:${process.env.GITHUB_CLIENT_SECRET}`
    ).toString("base64");
    headers.Authorization = `Basic ${basic}`;
  }

  return headers;
}

export async function scanGitProviderManifests(config: GitProviderConfig): Promise<ScannedRepoResult> {
  if (config.provider === "github") {
    return await scanRepositoryManifests(config.repoSlug, config.token || undefined);
  }

  const baseUrl = defaultGitBaseUrl(config.provider, config.baseUrl);
  const normalizedCfg: GitProviderConfig = { ...config, baseUrl };
  const [repoStats, rootFiles] = await Promise.all([
    fetchGitRepoStats(normalizedCfg),
    listGitRepoRootFiles(normalizedCfg),
  ]);

  if (!repoStats) {
    throw new Error(`Repository "${config.repoSlug}" on ${config.provider} was not found or requires an access token.`);
  }

  return await scanManifestFiles({
    owner: repoStats.owner,
    repo: repoStats.repo,
    repoFullName: repoStats.fullName,
    repoName: repoStats.repo,
    description: repoStats.description,
    stars: repoStats.stars,
    forks: repoStats.forks,
    language: repoStats.provider.toUpperCase(),
    defaultBranch: repoStats.defaultBranch,
    rootFileNames: rootFiles,
    fetchFileText: (fileName) => fetchGitRepoRawFile(normalizedCfg, fileName, repoStats.defaultBranch),
  });
}

export async function scanRepositoryManifests(
  repoFullName: string,
  userToken?: string
): Promise<ScannedRepoResult> {
  const cleanRepo = repoFullName.trim().replace(/^https?:\/\/github\.com\//, "");
  const [rawOwner, rawRepo] = cleanRepo.split("/");
  const safeOwner = encodeSingleSegment(rawOwner || "");
  const safeRepo = encodeSingleSegment(rawRepo || "");

  if (!rawOwner || !rawRepo || !safeOwner || !safeRepo) {
    throw new Error(`Invalid repository format: "${repoFullName}". Expected "owner/repo".`);
  }
  const owner = rawOwner;
  const repo = rawRepo;

  const headers = getAuthHeader(userToken);

  const repoRes = await fetch(`https://api.github.com/repos/${safeOwner}/${safeRepo}`, {
    headers,
    cache: "no-store",
  });

  if (!repoRes.ok) {
    if (repoRes.status === 404) {
      throw new Error(`Repository "${owner}/${repo}" was not found or is private.`);
    }
    throw new Error(`GitHub API error (${repoRes.status}): ${repoRes.statusText}`);
  }

  const repoData = await repoRes.json();

  const contentsRes = await fetch(`https://api.github.com/repos/${safeOwner}/${safeRepo}/contents`, {
    headers,
    cache: "no-store",
  });

  const rootItems: Array<{ name: string; path: string; type: string }> = contentsRes.ok
    ? await contentsRes.json()
    : [];

  const rootFileNames = Array.isArray(rootItems) ? rootItems.map((i) => i?.name).filter(Boolean) as string[] : [];

  async function fetchFileText(fileName: string): Promise<string | null> {
    try {
      const safeFile = encodeSafePathSegments(fileName);
      if (!safeFile) return null;
      const res = await fetch(`https://api.github.com/repos/${safeOwner}/${safeRepo}/contents/${safeFile}`, {
        headers,
        cache: "no-store",
      });
      if (!res.ok) return null;
      const data = await res.json();
      if (data.content && data.encoding === "base64") {
        return Buffer.from(data.content, "base64").toString("utf-8");
      }
      if (typeof data.download_url === "string" && data.download_url.startsWith("https://")) {
        const rawRes = await fetch(data.download_url, {
          headers: { "User-Agent": "DevPulse-Scanner/1.0" },
          signal: AbortSignal.timeout(4000),
          cache: "no-store",
        }).catch(() => null);
        if (rawRes && rawRes.ok) {
          const text = await rawRes.text();
          return text.length <= 4_500_000 ? text : text.slice(0, 4_500_000);
        }
      }
      return null;
    } catch {
      return null;
    }
  }

  return await scanManifestFiles({
    owner,
    repo,
    repoFullName: `${owner}/${repo}`,
    repoName: repoData.name || repo,
    description: repoData.description || "",
    stars: repoData.stargazers_count || 0,
    forks: repoData.forks_count || 0,
    language: repoData.language || "Unknown",
    defaultBranch: repoData.default_branch || "main",
    rootFileNames,
    fetchFileText,
  });
}

export async function scanManifestFiles(ctx: {
  owner: string;
  repo: string;
  repoFullName: string;
  repoName: string;
  description: string;
  stars: number;
  forks: number;
  language: string;
  defaultBranch: string;
  rootFileNames: string[];
  fetchFileText: (fileName: string) => Promise<string | null>;
}): Promise<ScannedRepoResult> {
  const { owner, repo, fetchFileText } = ctx;
  const fileMap = new Map<string, string>();
  const fileNames: string[] = [];
  for (const name of ctx.rootFileNames) {
    fileMap.set(name.toLowerCase(), name);
    fileNames.push(name);
  }

  const detected: ScannedRepoResult["detectedEcosystems"] = {};
  const detectedConnectors: DetectedConnectorPackage[] = [];
  const detectedStacks: DetectedStackManifest[] = [];
  const summary: string[] = [];

  const pushStack = (stack: DetectedStackManifest) => {
    if (
      !detectedStacks.some(
        (s) => s.ecosystem === stack.ecosystem && s.manifestFile === stack.manifestFile
      )
    ) {
      detectedStacks.push(stack);
    }
  };

  const findBySuffix = (suffix: string): string | undefined =>
    fileNames.find((n) => n.toLowerCase().endsWith(suffix));

  const pushConnector = (provider: RegistryProviderId, identifier: string, sourceFile: string) => {
    if (
      detectedConnectors.some(
        (c) => c.provider === provider && c.identifier.toLowerCase() === identifier.toLowerCase()
      )
    ) {
      return;
    }
    const meta = REGISTRY_ADAPTERS[provider];
    detectedConnectors.push({
      provider,
      identifier,
      label: `${meta.label}: ${identifier}`,
      url: meta.buildUrl(identifier),
      sourceFile,
    });
    summary.push(`Detected ${meta.label} package: "${identifier}" (from ${sourceFile})`);
  };

  // 1. package.json (npm + VS Code + JS/TS/Next.js/MCP frameworks)
  let rawPackageJson: string | null = null;
  if (fileMap.has("package.json")) {
    const exactName = fileMap.get("package.json")!;
    const rawJson = await fetchFileText(exactName);
    rawPackageJson = rawJson;
    if (rawJson) {
      try {
        const pkg = JSON.parse(rawJson);
        const pkgName = typeof pkg.name === "string" ? pkg.name.trim() : "";
        const allDeps = {
          ...(pkg.dependencies && typeof pkg.dependencies === "object" ? pkg.dependencies : {}),
          ...(pkg.devDependencies && typeof pkg.devDependencies === "object"
            ? pkg.devDependencies
            : {}),
        } as Record<string, unknown>;
        const framework = allDeps["@modelcontextprotocol/sdk"]
          ? "mcp"
          : allDeps.next
          ? "nextjs"
          : allDeps.electron
          ? "electron"
          : allDeps.react
          ? "react"
          : allDeps.nuxt || allDeps.vue
          ? "vue"
          : pkg.bin
          ? "cli"
          : undefined;
        let publishedNpm = false;
        if (pkg.engines && pkg.engines.vscode && pkg.publisher && pkgName && pkg.private !== true) {
          detected.vscodeExtension = `${pkg.publisher}.${pkgName}`;
          summary.push(`Detected VS Code extension: "${detected.vscodeExtension}"`);
          pushStack({
            ecosystem: "vscode",
            manifestFile: exactName,
            framework: "vscode-extension",
            packageName: detected.vscodeExtension,
            published: true,
          });
        }
        if (pkgName) {
          if (pkg.private === true) {
            summary.push(`Skipped private package.json ("${pkgName}")`);
          } else {
            const existsOnNpm = await registryResourceExists(
              `https://registry.npmjs.org/${encodeNpmPackagePath(pkgName)}`
            );
            if (existsOnNpm) {
              detected.npmPackage = pkgName;
              publishedNpm = true;
              summary.push(`Detected npm package: "${pkgName}"`);
            } else {
              summary.push(`Skipped unpublished package.json ("${pkgName}" not found on npm)`);
            }
          }
        }
        pushStack({
          ecosystem: framework === "mcp" ? "mcp" : "javascript",
          manifestFile: exactName,
          framework,
          packageName: pkgName || undefined,
          published: publishedNpm,
        });
      } catch {
        // invalid JSON
      }
    }
  }

  // 2. pyproject.toml / setup.py (PyPI + Python frameworks)
  let candidatePypi: string | null = null;
  let pypiPrivate = false;
  let pythonFramework: string | undefined;
  const pythonManifestFile = fileMap.get("pyproject.toml") || fileMap.get("setup.py");
  let rawPyproject: string | null = null;
  if (fileMap.has("pyproject.toml")) {
    rawPyproject = await fetchFileText(fileMap.get("pyproject.toml")!);
    if (rawPyproject) {
      if (/Private\s*::\s*Do Not Upload/i.test(rawPyproject)) pypiPrivate = true;
      const nameMatch = rawPyproject.match(/^\s*name\s*=\s*["']([^"']+)["']/m);
      if (nameMatch?.[1]) candidatePypi = nameMatch[1].trim();
      if (/\bfastapi\b/i.test(rawPyproject)) pythonFramework = "fastapi";
      else if (/\bdjango\b/i.test(rawPyproject)) pythonFramework = "django";
      else if (/\bflask\b/i.test(rawPyproject)) pythonFramework = "flask";
      else if (/\bmcp\b/i.test(rawPyproject)) pythonFramework = "mcp";
    }
  } else if (fileMap.has("setup.py")) {
    const rawSetup = await fetchFileText(fileMap.get("setup.py")!);
    if (rawSetup) {
      if (/Private\s*::\s*Do Not Upload/i.test(rawSetup)) pypiPrivate = true;
      const nameMatch = rawSetup.match(/name\s*=\s*["']([^"']+)["']/);
      if (nameMatch?.[1]) candidatePypi = nameMatch[1].trim();
    }
  }
  let publishedPyPi = false;
  if (candidatePypi && !pypiPrivate) {
    const existsOnPyPi = await registryResourceExists(
      `https://pypi.org/pypi/${encodeURIComponent(candidatePypi.toLowerCase())}/json`
    );
    if (existsOnPyPi) {
      detected.pypiPackage = candidatePypi;
      publishedPyPi = true;
      summary.push(`Detected PyPI package: "${candidatePypi}"`);
    }
  }
  if (pythonManifestFile) {
    pushStack({
      ecosystem: "python",
      manifestFile: pythonManifestFile,
      framework: pythonFramework,
      packageName: candidatePypi || undefined,
      published: publishedPyPi,
    });
  }

  // 3. Cargo.toml (Rust crates.io + Tauri/egui desktop)
  if (fileMap.has("cargo.toml")) {
    const cargoFile = fileMap.get("cargo.toml")!;
    const rawCargo = await fetchFileText(cargoFile);
    const publishDisabled = rawCargo ? /^\s*publish\s*=\s*false\b/m.test(rawCargo) : false;
    let crateName = repo;
    let rustFramework: string | undefined;
    if (rawCargo) {
      const nameMatch = rawCargo.match(/^\s*name\s*=\s*["']([^"']+)["']/m);
      if (nameMatch?.[1]) crateName = nameMatch[1].trim();
      if (/\btauri\b/i.test(rawCargo)) rustFramework = "tauri";
      else if (/\beframe\b|\begui\b/i.test(rawCargo)) rustFramework = "egui";
      else if (/\baxum\b|\bactix-web\b/i.test(rawCargo)) rustFramework = "web";
    }
    let publishedRust = false;
    if (!publishDisabled && crateName) {
      const existsOnCrates = await registryResourceExists(
        `https://crates.io/api/v1/crates/${encodeURIComponent(crateName.toLowerCase())}`
      );
      if (existsOnCrates) {
        detected.rustCrate = crateName;
        publishedRust = true;
        summary.push(`Detected Rust crate: "${crateName}" (from Cargo.toml)`);
      }
    }
    pushStack({
      ecosystem: "rust",
      manifestFile: cargoFile,
      framework: rustFramework,
      packageName: crateName || undefined,
      published: publishedRust,
    });
  }

  // 4. go.mod (Go Modules)
  let rawGoMod: string | null = null;
  if (fileMap.has("go.mod")) {
    const goFile = fileMap.get("go.mod")!;
    rawGoMod = await fetchFileText(goFile);
    let modName = `github.com/${owner}/${repo}`;
    let goFramework: string | undefined;
    if (rawGoMod) {
      const modMatch = rawGoMod.match(/^\s*module\s+([^\s\n]+)/m);
      if (modMatch?.[1]) modName = modMatch[1].trim();
      if (/gin-gonic\/gin|gofiber\/fiber|labstack\/echo/i.test(rawGoMod)) {
        goFramework = "web";
      }
    }
    const safeGoMod = modName.includes(".")
      ? encodeSafePathSegments(escapeGoModulePath(modName), { strictChars: true })
      : null;
    const existsOnGoProxy = safeGoMod
      ? await registryResourceExists(`https://proxy.golang.org/${safeGoMod}/@latest`)
      : false;
    if (existsOnGoProxy) {
      detected.goModule = modName;
      summary.push(`Detected Go module: "${modName}" (from go.mod)`);
    }
    pushStack({
      ecosystem: "go",
      manifestFile: goFile,
      framework: goFramework,
      packageName: modName,
      published: existsOnGoProxy,
    });
  }

  // 5. mcp.json
  if (fileMap.has("mcp.json")) {
    const rawMcp = await fetchFileText(fileMap.get("mcp.json")!);
    let mcpName = `${owner}/${repo}`;
    if (rawMcp) {
      try {
        const parsed = JSON.parse(rawMcp);
        if (parsed.name) mcpName = parsed.name;
      } catch {
        // default
      }
    }
    detected.mcpServerName = mcpName;
    summary.push(`Detected MCP Server: "${mcpName}" (from mcp.json)`);
    pushStack({
      ecosystem: "mcp",
      manifestFile: fileMap.get("mcp.json")!,
      framework: "mcp",
      packageName: mcpName,
      published: true,
    });
  }

  // 6. Dockerfile / docker-compose.yml
  if (fileMap.has("dockerfile") || fileMap.has("docker-compose.yml") || fileMap.has("docker-compose.yaml")) {
    const defaultDockerImage = `${owner.toLowerCase()}/${repo.toLowerCase()}`;
    const safeDockerNs = encodeSingleSegment(owner.toLowerCase());
    const safeDockerRepo = encodeSingleSegment(repo.toLowerCase());
    const isGenericOfficial =
      owner.toLowerCase() === "library" || isOfficialDockerBaseImage(defaultDockerImage);
    const existsOnDockerHub =
      !isGenericOfficial && safeDockerNs && safeDockerRepo
        ? await registryResourceExists(`https://hub.docker.com/v2/repositories/${safeDockerNs}/${safeDockerRepo}`)
        : false;
    if (existsOnDockerHub) {
      detected.dockerImage = defaultDockerImage;
      summary.push(`Detected Docker container: "${defaultDockerImage}" (from Dockerfile)`);
    }
    pushStack({
      ecosystem: "docker",
      manifestFile:
        fileMap.get("dockerfile") ||
        fileMap.get("docker-compose.yml") ||
        fileMap.get("docker-compose.yaml") ||
        "Dockerfile",
      packageName: defaultDockerImage,
      published: existsOnDockerHub,
    });
  }

  // 7. composer.json -> Packagist (skip project apps & private)
  if (fileMap.has("composer.json")) {
    const composerFile = fileMap.get("composer.json")!;
    const raw = await fetchFileText(composerFile);
    if (raw) {
      try {
        const pkg = JSON.parse(raw);
        const name = typeof pkg.name === "string" ? pkg.name.trim() : "";
        const req = pkg.require && typeof pkg.require === "object" ? (pkg.require as Record<string, unknown>) : {};
        const framework = req["laravel/framework"]
          ? "laravel"
          : Object.keys(req).some((k) => k.startsWith("symfony/"))
          ? "symfony"
          : undefined;
        let publishedPhp = false;
        if (name && name.includes("/") && pkg.private !== true && pkg.type !== "project") {
          const [v, p] = name.split("/");
          if (await registryResourceExists(`https://packagist.org/packages/${encodeURIComponent(v)}/${encodeURIComponent(p)}.json`)) {
            pushConnector("packagist", name, composerFile);
            publishedPhp = true;
          }
        }
        pushStack({
          ecosystem: "php",
          manifestFile: composerFile,
          framework,
          packageName: name || undefined,
          published: publishedPhp,
        });
      } catch {
        // ignore invalid JSON
      }
    }
  }

  // 8. *.csproj / paket.dependencies -> NuGet & .NET
  const csprojFile = findBySuffix(".csproj");
  if (csprojFile) {
    const raw = await fetchFileText(csprojFile);
    let candidate = csprojFile.replace(/\.csproj$/i, "").trim();
    let framework: string | undefined;
    let publishedNuget = false;
    if (raw) {
      if (/Microsoft\.NET\.Sdk\.Web/i.test(raw)) framework = "aspnet";
      else if (/UseMaui/i.test(raw)) framework = "maui";
      const idMatch =
        raw.match(/<PackageId>\s*([^<\s]+)\s*<\/PackageId>/i) ||
        raw.match(/<AssemblyName>\s*([^<\s]+)\s*<\/AssemblyName>/i);
      if (idMatch?.[1]) candidate = idMatch[1].trim();
      if (!/<IsPackable>\s*false\s*<\/IsPackable>/i.test(raw) && candidate && (await fetchNuGetStats(candidate))) {
        pushConnector("nuget", candidate, csprojFile);
        publishedNuget = true;
      }
    }
    pushStack({
      ecosystem: "dotnet",
      manifestFile: csprojFile,
      framework,
      packageName: candidate || undefined,
      published: publishedNuget,
    });
  }

  // 9. build.gradle / build.gradle.kts / pom.xml / build.sbt -> Android & Maven Central
  const gradleFile = fileMap.get("build.gradle.kts") || fileMap.get("build.gradle");
  if (fileMap.has("pom.xml")) {
    const pomFile = fileMap.get("pom.xml")!;
    const raw = await fetchFileText(pomFile);
    let coord: string | undefined;
    let publishedMaven = false;
    if (raw) {
      const withoutParent = raw.replace(/<parent>[\s\S]*?<\/parent>/i, "");
      const g = withoutParent.match(/<groupId>\s*([^<\s]+)\s*<\/groupId>/i)?.[1]?.trim();
      const a = withoutParent.match(/<artifactId>\s*([^<\s]+)\s*<\/artifactId>/i)?.[1]?.trim();
      if (g && a && !g.includes("${") && !a.includes("${")) {
        coord = `${g}:${a}`;
        if (await fetchMavenStats(coord)) {
          pushConnector("maven", coord, pomFile);
          publishedMaven = true;
        }
      }
    }
    pushStack({
      ecosystem: "jvm",
      manifestFile: pomFile,
      framework: "maven",
      packageName: coord,
      published: publishedMaven,
    });
  } else if (gradleFile) {
    const raw = await fetchFileText(gradleFile);
    const isAndroid = Boolean(
      raw &&
        (/com\.android\.(application|library)/i.test(raw) ||
          /^\s*android\s*\{/m.test(raw) ||
          /androidx\./i.test(raw))
    );
    const groupMatch = raw?.match(/^\s*group\s*(?:=|\s)\s*["']([^"']+)["']/m)?.[1]?.trim();
    const artifactMatch =
      raw?.match(/archivesBaseName\s*(?:=|\s)\s*["']([^"']+)["']/m)?.[1]?.trim() ||
      (isAndroid ? undefined : repo);
    let coord: string | undefined;
    let publishedMaven = false;
    if (groupMatch && artifactMatch && !isAndroid) {
      coord = `${groupMatch}:${artifactMatch}`;
      if (await fetchMavenStats(coord)) {
        pushConnector("maven", coord, gradleFile);
        publishedMaven = true;
      }
    }
    pushStack({
      ecosystem: isAndroid ? "android" : "jvm",
      manifestFile: gradleFile,
      framework: isAndroid ? "android-gradle" : "gradle",
      packageName: coord || groupMatch || repo,
      published: publishedMaven,
    });
  } else if (fileMap.has("build.sbt")) {
    const sbtFile = fileMap.get("build.sbt")!;
    const raw = await fetchFileText(sbtFile);
    let coord: string | undefined;
    let publishedMaven = false;
    if (raw) {
      const org = raw.match(/organization\s*:=\s*"([^"]+)"/)?.[1]?.trim();
      const name = raw.match(/\bname\s*:=\s*"([^"]+)"/)?.[1]?.trim();
      if (org && name) {
        coord = `${org}:${name}`;
        if (await fetchMavenStats(coord)) {
          pushConnector("maven", coord, sbtFile);
          publishedMaven = true;
        }
      }
    }
    pushStack({
      ecosystem: "jvm",
      manifestFile: sbtFile,
      framework: "sbt",
      packageName: coord,
      published: publishedMaven,
    });
  }

  // 10. pubspec.yaml -> pub.dev & Flutter / Dart
  if (fileMap.has("pubspec.yaml")) {
    const pubspecFile = fileMap.get("pubspec.yaml")!;
    const raw = await fetchFileText(pubspecFile);
    const pkgName = raw?.match(/^\s*name\s*:\s*([A-Za-z0-9_]+)/m)?.[1]?.trim();
    const isPrivate = Boolean(raw && /^\s*publish_to\s*:\s*['"]?none['"]?/m.test(raw));
    const isFlutter = Boolean(raw && /^\s*sdk\s*:\s*flutter\b/m.test(raw));
    let publishedPub = false;
    if (raw && !isPrivate && pkgName) {
      if (await registryResourceExists(`https://pub.dev/api/packages/${encodeURIComponent(pkgName)}`)) {
        pushConnector("pubdev", pkgName, pubspecFile);
        publishedPub = true;
      }
    }
    pushStack({
      ecosystem: "flutter",
      manifestFile: pubspecFile,
      framework: isFlutter ? "flutter" : "dart",
      packageName: pkgName || undefined,
      published: publishedPub,
    });
  }

  // 11. Gemfile / *.gemspec -> RubyGems & Ruby/Rails
  const gemspecFile = findBySuffix(".gemspec");
  const gemfileName = fileMap.get("gemfile");
  let publishedRuby = false;
  let rubyFramework: string | undefined;
  let rubyPkgName: string | undefined;
  if (gemfileName) {
    const rawGemfile = await fetchFileText(gemfileName);
    if (rawGemfile) {
      if (/gem\s+["']rails["']/i.test(rawGemfile)) rubyFramework = "rails";
      else if (/gem\s+["']sinatra["']/i.test(rawGemfile)) rubyFramework = "sinatra";
    }
  }
  if (gemspecFile) {
    const raw = await fetchFileText(gemspecFile);
    const gemName =
      raw?.match(/\.name\s*=\s*["']([^"']+)["']/)?.[1]?.trim() ||
      gemspecFile.replace(/\.gemspec$/i, "");
    rubyPkgName = gemName;
    if (
      gemName &&
      (await registryResourceExists(
        `https://rubygems.org/api/v1/gems/${encodeURIComponent(gemName)}.json`
      ))
    ) {
      pushConnector("rubygems", gemName, gemspecFile);
      publishedRuby = true;
    }
  }
  if (gemfileName || gemspecFile) {
    pushStack({
      ecosystem: "ruby",
      manifestFile: gemspecFile || gemfileName || "Gemfile",
      framework: rubyFramework,
      packageName: rubyPkgName,
      published: publishedRuby,
    });
  }

  // 12. mix.exs -> Hex.pm
  if (fileMap.has("mix.exs")) {
    const raw = await fetchFileText(fileMap.get("mix.exs")!);
    if (raw && /\bpackage\s*:/i.test(raw)) {
      const appName = raw.match(/\bapp\s*:\s*:([a-z0-9_]+)/i)?.[1]?.trim();
      if (appName && (await registryResourceExists(`https://hex.pm/api/packages/${encodeURIComponent(appName)}`))) {
        pushConnector("hex", appName, "mix.exs");
      }
    }
  }

  // 13. jsr.json / deno.json -> JSR
  const jsrFile = fileMap.get("jsr.json") || fileMap.get("deno.json");
  if (jsrFile) {
    const raw = await fetchFileText(jsrFile);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        const name = typeof parsed.name === "string" ? parsed.name.trim() : "";
        if (name.startsWith("@") && name.includes("/") && parsed.exports && parsed.private !== true) {
          const [scope, pkg] = name.slice(1).split("/");
          if (scope && pkg && (await registryResourceExists(`https://api.jsr.io/scopes/${encodeURIComponent(scope)}/packages/${encodeURIComponent(pkg)}`))) {
            pushConnector("jsr", name, jsrFile);
          }
        }
      } catch {
        // ignore invalid JSON
      }
    }
  }

  // 14. Package.swift / *.podspec -> Swift / CocoaPods
  const podspecFile = findBySuffix(".podspec");
  const packageSwiftFile = fileMap.get("package.swift");
  let publishedSwift = false;
  let swiftPkgName: string | undefined;
  if (podspecFile) {
    const raw = await fetchFileText(podspecFile);
    const podName =
      raw?.match(/\.name\s*=\s*["']([^"']+)["']/)?.[1]?.trim() ||
      podspecFile.replace(/\.podspec$/i, "");
    swiftPkgName = podName;
    if (podName && (await fetchSwiftStats(podName))) {
      pushConnector("swift", podName, podspecFile);
      publishedSwift = true;
    }
  } else if (packageSwiftFile) {
    const raw = await fetchFileText(packageSwiftFile);
    const pkgMatch = raw?.match(/Package\s*\([\s\S]*?name\s*:\s*["']([^"']+)["']/m)?.[1]?.trim();
    const slug = `${owner}/${repo}`;
    swiftPkgName = pkgMatch || slug;
    if (await fetchSwiftStats(slug)) {
      pushConnector("swift", slug, packageSwiftFile);
      publishedSwift = true;
    }
  }
  if (podspecFile || packageSwiftFile) {
    pushStack({
      ecosystem: "swift",
      manifestFile: podspecFile || packageSwiftFile || "Package.swift",
      framework: "swiftpm",
      packageName: swiftPkgName,
      published: publishedSwift,
    });
  }

  // 15. conanfile.py / vcpkg.json -> C / C++
  if (fileMap.has("conanfile.py")) {
    const raw = await fetchFileText(fileMap.get("conanfile.py")!);
    const name = raw?.match(/^\s*name\s*=\s*["']([^"']+)["']/m)?.[1]?.trim();
    if (name && (await fetchCppPackageStats(`conan:${name}`))) {
      pushConnector("cpp", `conan:${name}`, "conanfile.py");
    }
  } else if (fileMap.has("vcpkg.json")) {
    const raw = await fetchFileText(fileMap.get("vcpkg.json")!);
    try {
      const parsed = raw ? JSON.parse(raw) : null;
      const name = typeof parsed?.name === "string" ? parsed.name.trim() : "";
      if (name && (await fetchCppPackageStats(`vcpkg:${name}`))) {
        pushConnector("cpp", `vcpkg:${name}`, "vcpkg.json");
      }
    } catch {
      // ignore
    }
  }

  // 16. DESCRIPTION (CRAN), *.cabal (Hackage), *.rockspec (LuaRocks), Project.toml (Julia)
  if (fileMap.has("description")) {
    const raw = await fetchFileText(fileMap.get("description")!);
    const rPkg = raw?.match(/^\s*Package\s*:\s*([A-Za-z0-9.]+)/m)?.[1]?.trim();
    if (rPkg && (await registryResourceExists(`https://crandb.r-pkg.org/${encodeURIComponent(rPkg)}`))) {
      pushConnector("cran", rPkg, "DESCRIPTION");
    }
  }

  const cabalFile = findBySuffix(".cabal");
  if (cabalFile) {
    const raw = await fetchFileText(cabalFile);
    const pkgName = raw?.match(/^\s*name\s*:\s*([A-Za-z0-9-]+)/mi)?.[1]?.trim();
    if (pkgName && (await fetchHackageStats(pkgName))) {
      pushConnector("hackage", pkgName, cabalFile);
    }
  }

  const rockspecFile = findBySuffix(".rockspec");
  if (rockspecFile) {
    const raw = await fetchFileText(rockspecFile);
    const pkgName = raw?.match(/^\s*package\s*=\s*["']([^"']+)["']/mi)?.[1]?.trim();
    if (pkgName && (await fetchLuaRocksStats(pkgName))) {
      pushConnector("luarocks", pkgName, rockspecFile);
    }
  }

  if (fileMap.has("project.toml")) {
    const raw = await fetchFileText(fileMap.get("project.toml")!);
    const name = raw?.match(/^\s*name\s*=\s*["']([^"']+)["']/m)?.[1]?.trim();
    const hasUuid = Boolean(raw && /^\s*uuid\s*=/m.test(raw));
    if (name && hasUuid && (await fetchJuliaStats(name))) {
      pushConnector("julia", name, "Project.toml");
    }
  }

  // Transitive lockfile inspection (npm, PyPI, Go)
  const lockfilesFound: string[] = [];
  const lockfileChunks: Array<{ dependencies: ParsedLockfileDependency[]; edges: LockfileEdge[] }> = [];
  const npmHints = extractDirectNamesFromPackageJson(rawPackageJson);
  const pypiHints = extractDirectNamesFromPyproject(rawPyproject);

  const lockfileTasks: Array<Promise<void>> = [];
  if (fileMap.has("package-lock.json")) {
    const fname = fileMap.get("package-lock.json")!;
    lockfileTasks.push(
      fetchFileText(fname).then((raw) => {
        if (!raw) return;
        lockfilesFound.push(fname);
        lockfileChunks.push(parsePackageLockJson(raw, npmHints));
      })
    );
  }
  if (fileMap.has("pnpm-lock.yaml")) {
    const fname = fileMap.get("pnpm-lock.yaml")!;
    lockfileTasks.push(
      fetchFileText(fname).then((raw) => {
        if (!raw) return;
        lockfilesFound.push(fname);
        lockfileChunks.push(parsePnpmLockYaml(raw, npmHints));
      })
    );
  }
  if (fileMap.has("yarn.lock")) {
    const fname = fileMap.get("yarn.lock")!;
    lockfileTasks.push(
      fetchFileText(fname).then((raw) => {
        if (!raw) return;
        lockfilesFound.push(fname);
        lockfileChunks.push(parseYarnLock(raw, npmHints));
      })
    );
  }
  if (fileMap.has("poetry.lock")) {
    const fname = fileMap.get("poetry.lock")!;
    lockfileTasks.push(
      fetchFileText(fname).then((raw) => {
        if (!raw) return;
        lockfilesFound.push(fname);
        lockfileChunks.push(parsePoetryOrUvLock(raw, "poetry.lock", pypiHints));
      })
    );
  }
  if (fileMap.has("uv.lock")) {
    const fname = fileMap.get("uv.lock")!;
    lockfileTasks.push(
      fetchFileText(fname).then((raw) => {
        if (!raw) return;
        lockfilesFound.push(fname);
        lockfileChunks.push(parsePoetryOrUvLock(raw, "uv.lock", pypiHints));
      })
    );
  }
  if (fileMap.has("requirements.txt")) {
    const fname = fileMap.get("requirements.txt")!;
    lockfileTasks.push(
      fetchFileText(fname).then((raw) => {
        if (!raw) return;
        lockfilesFound.push(fname);
        lockfileChunks.push(parseRequirementsTxt(raw));
      })
    );
  }
  if (fileMap.has("go.sum")) {
    const fname = fileMap.get("go.sum")!;
    lockfileTasks.push(
      fetchFileText(fname).then((raw) => {
        if (!raw) return;
        lockfilesFound.push(fname);
        lockfileChunks.push(parseGoSum(raw, rawGoMod));
      })
    );
  }
  await Promise.all(lockfileTasks);

  const dependencyGraph =
    lockfilesFound.length > 0 ? aggregateLockfileScans(lockfilesFound, lockfileChunks) : undefined;
  if (dependencyGraph && dependencyGraph.totalDependencies > 0) {
    summary.push(
      `Parsed ${dependencyGraph.totalDependencies} dependency nodes (${dependencyGraph.directCount} direct, ${dependencyGraph.transitiveCount} transitive) from ${dependencyGraph.lockfilesFound.join(", ")}`
    );
  }

  const { suggestedPreset, suggestedModules } = suggestPresetAndModules({
    detectedStacks,
    detectedEcosystems: detected,
    detectedConnectors,
    hasGitRepo: Boolean(ctx.repoFullName),
    hasLockfileDeps: Boolean(dependencyGraph && dependencyGraph.totalDependencies > 0),
  });

  if (summary.length === 0) {
    if (detectedStacks.length > 0) {
      summary.push(
        `Detected ${detectedStacks.map((s) => (s.framework ? `${s.ecosystem}/${s.framework}` : s.ecosystem)).join(", ")} stack`
      );
    } else {
      summary.push("Standard Git repository (no package configs detected in root)");
    }
  }

  return {
    githubRepo: ctx.repoFullName,
    name: ctx.repoName,
    description: ctx.description,
    stars: ctx.stars,
    forks: ctx.forks,
    language: ctx.language,
    defaultBranch: ctx.defaultBranch,
    detectedEcosystems: detected,
    detectedConnectors,
    detectedStacks,
    ...(dependencyGraph ? { dependencyGraph } : {}),
    suggestedPreset,
    suggestedModules,
    summary,
  };
}

export function suggestPresetAndModules(input: {
  detectedStacks: readonly DetectedStackManifest[];
  detectedEcosystems: ScannedRepoResult["detectedEcosystems"];
  detectedConnectors: readonly DetectedConnectorPackage[];
  hasGitRepo: boolean;
  hasLockfileDeps?: boolean;
}): { suggestedPreset: StackPresetId; suggestedModules: ModuleId[] } {
  const hasMcp =
    Boolean(input.detectedEcosystems.mcpServerName) ||
    input.detectedStacks.some((s) => s.ecosystem === "mcp" || s.framework === "mcp");

  const hasWebApp = input.detectedStacks.some(
    (s) =>
      s.framework === "nextjs" ||
      s.framework === "react" ||
      s.framework === "vue" ||
      s.framework === "laravel" ||
      s.framework === "rails" ||
      s.framework === "django" ||
      s.framework === "fastapi" ||
      s.framework === "aspnet"
  );

  const hasDesktopOrMobile = input.detectedStacks.some(
    (s) =>
      s.framework === "tauri" ||
      s.framework === "electron" ||
      s.framework === "egui" ||
      s.ecosystem === "android" ||
      s.ecosystem === "flutter" ||
      s.ecosystem === "swift" ||
      s.framework === "maui"
  );

  const hasPublishedPackage =
    Boolean(
      input.detectedEcosystems.npmPackage ||
        input.detectedEcosystems.pypiPackage ||
        input.detectedEcosystems.rustCrate ||
        input.detectedEcosystems.goModule ||
        input.detectedEcosystems.dockerImage ||
        input.detectedEcosystems.vscodeExtension
    ) || input.detectedConnectors.length > 0;

  let suggestedPreset: StackPresetId = "saas";
  if (hasMcp) {
    suggestedPreset = "mcp";
  } else if (hasWebApp) {
    suggestedPreset = "saas";
  } else if (hasPublishedPackage && !hasDesktopOrMobile) {
    suggestedPreset = "package";
  } else if (hasDesktopOrMobile) {
    suggestedPreset = "desktop";
  } else if (hasPublishedPackage) {
    suggestedPreset = "package";
  }

  const modules = new Set<ModuleId>(["overview", ...getPresetModuleSet(suggestedPreset), "settings"]);
  if (input.hasGitRepo) {
    modules.add("git");
    modules.add("security");
  }
  if (hasPublishedPackage || input.hasLockfileDeps) {
    modules.add("packages");
    modules.add("security");
  }
  if (hasMcp) {
    modules.add("mcp");
  }

  return {
    suggestedPreset,
    suggestedModules: Array.from(modules),
  };
}

export const scanGitHubRepository = scanRepositoryManifests;
