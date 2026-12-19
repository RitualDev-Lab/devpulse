import { parseConnectorInput, type DetectedConnectorKind } from "@/lib/integrations/url-parser";
import { defaultGitBaseUrl, type GitProviderId } from "@/lib/integrations/git-provider";
import { fetchNpmStats } from "@/lib/integrations/npm";
import { fetchPyPiStats } from "@/lib/integrations/pypi";
import { fetchRustCrateStats } from "@/lib/integrations/crates";
import { fetchGoModuleStats } from "@/lib/integrations/go";
import { fetchDockerRepoStats } from "@/lib/integrations/docker";
import { fetchNuGetStats } from "@/lib/integrations/nuget";
import { fetchRubyGemStats } from "@/lib/integrations/rubygems";
import { fetchPackagistStats } from "@/lib/integrations/packagist";
import { fetchPubDevStats } from "@/lib/integrations/pubdev";
import { fetchMavenStats } from "@/lib/integrations/maven";
import { fetchSwiftStats } from "@/lib/integrations/swift";
import { REGISTRY_ADAPTERS, type RegistryProviderId } from "@/lib/integrations/registry-adapter";
import {
  scanGitProviderManifests,
  type DetectedConnectorPackage,
  type DetectedStackManifest,
  type ScannedRepoResult,
} from "@/lib/scanner/manifest-scanner";
import type { LockfileScanSummary } from "@/lib/scanner/lockfiles";
import { buildDevPulseJsonFromProject, type DevPulseJsonManifest } from "@/lib/manifest/devpulse-json";
import type { StackPresetId } from "@/lib/dashboard/presets";
import type { ModuleId } from "@/lib/modules/types";

export interface ClassifiedConnectInput {
  raw: string;
  inputType: "repo" | "package";
  gitProvider?: GitProviderId;
  gitBaseUrl?: string;
  repoSlug?: string;
  packageProvider?: RegistryProviderId | "npm" | "pypi" | "crates" | "go" | "docker" | "vscode" | "mcp";
  packageIdentifier?: string;
  packageUrl?: string;
}

export interface ZeroCodeConnectPlan {
  inputType: "repo" | "package";
  name: string;
  description: string;
  gitSource: {
    provider: GitProviderId;
    baseUrl?: string;
    repoSlug: string;
    stars?: number;
    forks?: number;
    language?: string;
  } | null;
  registrySources: {
    npmPackage?: string;
    pypiPackage?: string;
    rustCrate?: string;
    goModule?: string;
    dockerImage?: string;
    vscodeExtension?: string;
    mcpServerName?: string;
    connectors: DetectedConnectorPackage[];
  };
  detectedStacks: DetectedStackManifest[];
  dependencyGraph?: LockfileScanSummary;
  suggestedPreset: StackPresetId;
  suggestedModules: ModuleId[];
  manifest: DevPulseJsonManifest;
  previewMetrics: {
    stars?: number;
    monthlyDownloads?: number;
    latestVersion?: string;
  };
  summary: string[];
}

const PREFIX_MAP: Record<
  string,
  RegistryProviderId | "npm" | "pypi" | "crates" | "go" | "docker" | "vscode" | "mcp"
> = {
  npm: "npm",
  pypi: "pypi",
  pip: "pypi",
  python: "pypi",
  crates: "crates",
  cargo: "crates",
  rust: "crates",
  go: "go",
  golang: "go",
  docker: "docker",
  vscode: "vscode",
  mcp: "mcp",
  pubdev: "pubdev",
  pub: "pubdev",
  flutter: "pubdev",
  dart: "pubdev",
  rubygems: "rubygems",
  gem: "rubygems",
  ruby: "rubygems",
  packagist: "packagist",
  composer: "packagist",
  php: "packagist",
  nuget: "nuget",
  dotnet: "nuget",
  maven: "maven",
  swift: "swift",
};

function kindToProvider(
  kind: DetectedConnectorKind
): RegistryProviderId | "npm" | "pypi" | "crates" | "go" | "docker" | "vscode" | "mcp" | null {
  switch (kind) {
    case "npm":
    case "pypi":
    case "crates":
    case "go":
    case "docker":
    case "vscode":
    case "mcp":
    case "nuget":
    case "rubygems":
    case "packagist":
    case "pubdev":
    case "jsr":
    case "hex":
    case "anaconda":
    case "cran":
    case "homebrew":
    case "maven":
    case "cpp":
    case "swift":
    case "hackage":
    case "metacpan":
    case "luarocks":
    case "julia":
      return kind;
    default:
      return null;
  }
}

export function extractGitHubSlugFromRepoUrl(url?: string | null): string | null {
  if (!url) return null;
  const cleaned = url.trim().replace(/^git\+/i, "").replace(/\.git$/i, "");
  const match = cleaned.match(/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/i);
  return match?.[1] ?? null;
}

/**
 * Classifies user input (repo URL, `owner/repo`, registry URL, prefixed `pypi:pkg`, or bare package name).
 */
export function parsePackageOrRepoInput(
  rawInput: string,
  preferredProvider?: string | null
): ClassifiedConnectInput {
  const trimmed = rawInput.trim();

  // 1. Explicit prefix like `pypi:fastapi`, `crates:serde`, `maven:g:a`, `go:github.com/gin-gonic/gin`
  const prefixMatch = trimmed.match(/^([a-zA-Z0-9_-]+):(.+)$/);
  if (prefixMatch && !/^https?$/i.test(prefixMatch[1])) {
    const providerKey = PREFIX_MAP[prefixMatch[1].toLowerCase()];
    const ident = prefixMatch[2].trim();
    if (providerKey && ident) {
      return {
        raw: rawInput,
        inputType: "package",
        packageProvider: providerKey,
        packageIdentifier: ident,
      };
    }
  }

  // 2. Domain-prefixed Go module without scheme (`go.uber.org/zap`, `k8s.io/client-go`, `pkg.go.dev/...`)
  if (
    !/^https?:\/\//i.test(trimmed) &&
    !/^github\.com\//i.test(trimmed) &&
    /^[a-z0-9.-]+\.[a-z]{2,}\/[^/\s]+/i.test(trimmed) &&
    !trimmed.startsWith("npmjs.com") &&
    !trimmed.startsWith("pypi.org") &&
    !trimmed.startsWith("crates.io") &&
    !trimmed.startsWith("pub.dev") &&
    !trimmed.startsWith("rubygems.org") &&
    !trimmed.startsWith("packagist.org") &&
    !trimmed.startsWith("nuget.org") &&
    !trimmed.startsWith("gitlab.") &&
    !trimmed.startsWith("bitbucket.") &&
    !trimmed.startsWith("codeberg.")
  ) {
    return {
      raw: rawInput,
      inputType: "package",
      packageProvider: "go",
      packageIdentifier: trimmed.startsWith("pkg.go.dev/")
        ? trimmed.slice("pkg.go.dev/".length)
        : trimmed,
    };
  }

  // 3. Universal URL parser (handles GitHub/GitLab/Bitbucket/Gitea/Forgejo URLs, `owner/repo`, `@scope/pkg`, registry URLs)
  const connector = parseConnectorInput(trimmed);
  if (
    connector.kind === "github" ||
    connector.kind === "gitlab" ||
    connector.kind === "bitbucket" ||
    connector.kind === "gitea"
  ) {
    let origin: string | undefined;
    try {
      if (connector.normalizedUrl) origin = new URL(connector.normalizedUrl).origin;
    } catch {
      origin = undefined;
    }
    return {
      raw: rawInput,
      inputType: "repo",
      gitProvider: connector.kind,
      ...(origin ? { gitBaseUrl: origin } : {}),
      repoSlug: connector.value,
    };
  }

  const mappedProvider = kindToProvider(connector.kind);
  if (mappedProvider && connector.value) {
    return {
      raw: rawInput,
      inputType: "package",
      packageProvider: mappedProvider,
      packageIdentifier: connector.value,
      packageUrl: connector.normalizedUrl,
    };
  }

  // 5. Bare package name (e.g. `devpulse-sdk`, `requests`, `tokio`, `group:artifact`)
  const hint = preferredProvider ? PREFIX_MAP[preferredProvider.toLowerCase()] : undefined;
  return {
    raw: rawInput,
    inputType: "package",
    packageProvider: hint || (trimmed.includes(":") ? "maven" : undefined),
    packageIdentifier: trimmed,
  };
}

function buildPlanFromScannedRepo(scanned: ScannedRepoResult, gitProvider: GitProviderId, gitBaseUrl?: string): ZeroCodeConnectPlan {
  const registrySources: ZeroCodeConnectPlan["registrySources"] = {
    ...(scanned.detectedEcosystems.npmPackage ? { npmPackage: scanned.detectedEcosystems.npmPackage } : {}),
    ...(scanned.detectedEcosystems.pypiPackage ? { pypiPackage: scanned.detectedEcosystems.pypiPackage } : {}),
    ...(scanned.detectedEcosystems.rustCrate ? { rustCrate: scanned.detectedEcosystems.rustCrate } : {}),
    ...(scanned.detectedEcosystems.goModule ? { goModule: scanned.detectedEcosystems.goModule } : {}),
    ...(scanned.detectedEcosystems.dockerImage ? { dockerImage: scanned.detectedEcosystems.dockerImage } : {}),
    ...(scanned.detectedEcosystems.vscodeExtension
      ? { vscodeExtension: scanned.detectedEcosystems.vscodeExtension }
      : {}),
    ...(scanned.detectedEcosystems.mcpServerName
      ? { mcpServerName: scanned.detectedEcosystems.mcpServerName }
      : {}),
    connectors: scanned.detectedConnectors || [],
  };

  const manifest = buildDevPulseJsonFromProject({
    name: scanned.name,
    stackPreset: scanned.suggestedPreset,
    enabledModules: scanned.suggestedModules,
    githubRepo: gitProvider === "github" ? scanned.githubRepo : null,
    gitRepo: scanned.githubRepo,
    npmPackage: registrySources.npmPackage,
    pypiPackage: registrySources.pypiPackage,
    rustCrate: registrySources.rustCrate,
    goModule: registrySources.goModule,
    dockerImage: registrySources.dockerImage,
    vscodeExtension: registrySources.vscodeExtension,
    mcpServerName: registrySources.mcpServerName,
  });

  return {
    inputType: "repo",
    name: scanned.name,
    description: scanned.description,
    gitSource: {
      provider: gitProvider,
      ...(gitBaseUrl ? { baseUrl: gitBaseUrl } : {}),
      repoSlug: scanned.githubRepo,
      stars: scanned.stars,
      forks: scanned.forks,
      language: scanned.language,
    },
    registrySources,
    detectedStacks: scanned.detectedStacks,
    ...(scanned.dependencyGraph ? { dependencyGraph: scanned.dependencyGraph } : {}),
    suggestedPreset: scanned.suggestedPreset,
    suggestedModules: scanned.suggestedModules,
    manifest,
    previewMetrics: {
      stars: scanned.stars,
    },
    summary: scanned.summary,
  };
}

function buildPackageConnectorPlan(params: {
  name: string;
  description?: string;
  stackEcosystem: DetectedStackManifest["ecosystem"];
  manifestFile: string;
  framework?: string;
  primaryField?: Partial<ZeroCodeConnectPlan["registrySources"]>;
  connector?: DetectedConnectorPackage;
  linkedRepoSlug?: string | null;
  monthlyDownloads?: number;
  latestVersion?: string;
  summary: string[];
}): ZeroCodeConnectPlan {
  const isMcp = /mcp/i.test(params.name) || Boolean(params.primaryField?.mcpServerName);
  const suggestedPreset: StackPresetId = isMcp ? "mcp" : "package";
  const modules = new Set<ModuleId>([
    "overview",
    "packages",
    "security",
    "crashes",
    "feedback",
    "settings",
  ]);
  if (params.linkedRepoSlug) modules.add("git");
  if (isMcp) modules.add("mcp");
  const suggestedModules = Array.from(modules);

  const registrySources: ZeroCodeConnectPlan["registrySources"] = {
    ...(params.primaryField || {}),
    connectors: params.connector ? [params.connector] : [],
  };

  const manifest = buildDevPulseJsonFromProject({
    name: params.name,
    release: params.latestVersion,
    stackPreset: suggestedPreset,
    enabledModules: suggestedModules,
    githubRepo: params.linkedRepoSlug || null,
    npmPackage: registrySources.npmPackage || null,
    pypiPackage: registrySources.pypiPackage || null,
    rustCrate: registrySources.rustCrate || null,
    goModule: registrySources.goModule || null,
    dockerImage: registrySources.dockerImage || null,
    vscodeExtension: registrySources.vscodeExtension || null,
    mcpServerName: registrySources.mcpServerName || null,
  });

  return {
    inputType: "package",
    name: params.name,
    description: params.description || `Package telemetry workspace for ${params.name}`,
    gitSource: params.linkedRepoSlug
      ? {
          provider: "github",
          repoSlug: params.linkedRepoSlug,
        }
      : null,
    registrySources,
    detectedStacks: [
      {
        ecosystem: params.stackEcosystem,
        manifestFile: params.manifestFile,
        framework: params.framework,
        packageName: params.name,
        published: true,
      },
    ],
    suggestedPreset,
    suggestedModules,
    manifest,
    previewMetrics: {
      monthlyDownloads: params.monthlyDownloads,
      latestVersion: params.latestVersion,
    },
    summary: params.summary,
  };
}

async function resolveExplicitPackage(
  provider: string,
  identifier: string
): Promise<ZeroCodeConnectPlan | null> {
  switch (provider) {
    case "npm": {
      const stats = await fetchNpmStats(identifier);
      if (!stats) return null;
      return buildPackageConnectorPlan({
        name: stats.packageName,
        description: stats.description,
        stackEcosystem: "javascript",
        manifestFile: "package.json",
        primaryField: { npmPackage: stats.packageName },
        monthlyDownloads: stats.downloadsLastMonth,
        latestVersion: stats.latestVersion,
        summary: [
          `Connected npm package "${stats.packageName}" (${stats.downloadsLastMonth.toLocaleString("en-US")} monthly downloads)`,
        ],
      });
    }
    case "pypi": {
      const stats = await fetchPyPiStats(identifier);
      if (!stats) return null;
      return buildPackageConnectorPlan({
        name: stats.packageName,
        description: stats.description,
        stackEcosystem: "python",
        manifestFile: "pyproject.toml",
        primaryField: { pypiPackage: stats.packageName },
        monthlyDownloads: stats.downloadsLastMonth,
        latestVersion: stats.latestVersion,
        summary: [
          `Connected PyPI package "${stats.packageName}" (${stats.downloadsLastMonth.toLocaleString("en-US")} monthly downloads)`,
        ],
      });
    }
    case "crates": {
      const stats = await fetchRustCrateStats(identifier);
      if (!stats) return null;
      const linkedRepoSlug = extractGitHubSlugFromRepoUrl(stats.repository);
      return buildPackageConnectorPlan({
        name: stats.crateName,
        description: stats.description,
        stackEcosystem: "rust",
        manifestFile: "Cargo.toml",
        primaryField: { rustCrate: stats.crateName },
        linkedRepoSlug,
        monthlyDownloads: stats.recentDownloads,
        latestVersion: stats.maxVersion,
        summary: [
          `Connected Crates.io crate "${stats.crateName}" (${stats.totalDownloads.toLocaleString("en-US")} total downloads)`,
          ...(linkedRepoSlug ? [`Linked source repository "${linkedRepoSlug}"`] : []),
        ],
      });
    }
    case "go": {
      const stats = await fetchGoModuleStats(identifier);
      if (!stats) return null;
      const linkedRepoSlug = extractGitHubSlugFromRepoUrl(stats.modulePath);
      return buildPackageConnectorPlan({
        name: stats.modulePath,
        stackEcosystem: "go",
        manifestFile: "go.mod",
        primaryField: { goModule: stats.modulePath },
        linkedRepoSlug,
        latestVersion: stats.latestVersion,
        summary: [
          `Connected Go module "${stats.modulePath}" (${stats.latestVersion})`,
          ...(linkedRepoSlug ? [`Linked source repository "${linkedRepoSlug}"`] : []),
        ],
      });
    }
    case "docker": {
      const stats = await fetchDockerRepoStats(identifier);
      if (!stats) return null;
      return buildPackageConnectorPlan({
        name: stats.imageName,
        description: stats.description,
        stackEcosystem: "docker",
        manifestFile: "Dockerfile",
        primaryField: { dockerImage: stats.imageName },
        monthlyDownloads: stats.pullCount,
        summary: [
          `Connected Docker Hub image "${stats.imageName}" (${stats.pullCount.toLocaleString("en-US")} pulls)`,
        ],
      });
    }
    case "pubdev": {
      const stats = await fetchPubDevStats(identifier);
      if (!stats) return null;
      return buildPackageConnectorPlan({
        name: stats.packageName,
        description: stats.description,
        stackEcosystem: "flutter",
        manifestFile: "pubspec.yaml",
        framework: "dart",
        latestVersion: stats.latestVersion,
        connector: {
          provider: "pubdev",
          identifier: stats.packageName,
          label: `${REGISTRY_ADAPTERS.pubdev.label}: ${stats.packageName}`,
          url: REGISTRY_ADAPTERS.pubdev.buildUrl(stats.packageName),
          sourceFile: "pubspec.yaml",
        },
        summary: [`Connected pub.dev package "${stats.packageName}" (v${stats.latestVersion || "latest"})`],
      });
    }
    case "rubygems": {
      const stats = await fetchRubyGemStats(identifier);
      if (!stats) return null;
      return buildPackageConnectorPlan({
        name: stats.name,
        description: stats.info,
        stackEcosystem: "ruby",
        manifestFile: "Gemfile",
        latestVersion: stats.version,
        monthlyDownloads: stats.totalDownloads,
        connector: {
          provider: "rubygems",
          identifier: stats.name,
          label: `${REGISTRY_ADAPTERS.rubygems.label}: ${stats.name}`,
          url: REGISTRY_ADAPTERS.rubygems.buildUrl(stats.name),
          sourceFile: "Gemfile",
        },
        summary: [`Connected RubyGems gem "${stats.name}" (${stats.totalDownloads.toLocaleString("en-US")} downloads)`],
      });
    }
    case "packagist": {
      const stats = await fetchPackagistStats(identifier);
      if (!stats) return null;
      return buildPackageConnectorPlan({
        name: stats.packageName,
        description: stats.description,
        stackEcosystem: "php",
        manifestFile: "composer.json",
        monthlyDownloads: stats.monthlyDownloads,
        latestVersion: stats.latestVersion,
        connector: {
          provider: "packagist",
          identifier: stats.packageName,
          label: `${REGISTRY_ADAPTERS.packagist.label}: ${stats.packageName}`,
          url: REGISTRY_ADAPTERS.packagist.buildUrl(stats.packageName),
          sourceFile: "composer.json",
        },
        summary: [`Connected Packagist package "${stats.packageName}"`],
      });
    }
    case "nuget": {
      const stats = await fetchNuGetStats(identifier);
      if (!stats) return null;
      return buildPackageConnectorPlan({
        name: stats.packageId,
        description: stats.description,
        stackEcosystem: "dotnet",
        manifestFile: ".csproj",
        monthlyDownloads: stats.totalDownloads,
        latestVersion: stats.version,
        connector: {
          provider: "nuget",
          identifier: stats.packageId,
          label: `${REGISTRY_ADAPTERS.nuget.label}: ${stats.packageId}`,
          url: REGISTRY_ADAPTERS.nuget.buildUrl(stats.packageId),
          sourceFile: ".csproj",
        },
        summary: [`Connected NuGet package "${stats.packageId}" (${stats.totalDownloads.toLocaleString("en-US")} downloads)`],
      });
    }
    case "maven": {
      const stats = await fetchMavenStats(identifier);
      if (!stats) return null;
      return buildPackageConnectorPlan({
        name: stats.coordinate,
        stackEcosystem: "jvm",
        manifestFile: "build.gradle",
        latestVersion: stats.latestVersion,
        connector: {
          provider: "maven",
          identifier: stats.coordinate,
          label: `${REGISTRY_ADAPTERS.maven.label}: ${stats.coordinate}`,
          url: REGISTRY_ADAPTERS.maven.buildUrl(stats.coordinate),
          sourceFile: "build.gradle",
        },
        summary: [`Connected Maven artifact "${stats.coordinate}" (${stats.latestVersion || "latest"})`],
      });
    }
    case "swift": {
      const stats = await fetchSwiftStats(identifier);
      if (!stats) return null;
      return buildPackageConnectorPlan({
        name: stats.identifier,
        stackEcosystem: "swift",
        manifestFile: "Package.swift",
        framework: "swiftpm",
        connector: {
          provider: "swift",
          identifier: stats.identifier,
          label: `${REGISTRY_ADAPTERS.swift.label}: ${stats.identifier}`,
          url: REGISTRY_ADAPTERS.swift.buildUrl(stats.identifier),
          sourceFile: "Package.swift",
        },
        summary: [`Connected Swift package "${stats.identifier}"`],
      });
    }
    default:
      return null;
  }
}

/**
 * Zero-Code Connect Resolver:
 * Accepts ANY repo URL or package name, detects stacks & verified registry sources,
 * and suggests the matching preset, modules, and `devpulse.json` manifest.
 */
export async function detectZeroCodeTarget(
  rawInput: string,
  opts: {
    token?: string;
    preferredProvider?: string | null;
  } = {}
): Promise<ZeroCodeConnectPlan> {
  const classified = parsePackageOrRepoInput(rawInput, opts.preferredProvider);

  if (classified.inputType === "repo" && classified.repoSlug) {
    const provider = classified.gitProvider || "github";
    const baseUrl = defaultGitBaseUrl(provider, classified.gitBaseUrl);
    const scanned = await scanGitProviderManifests({
      provider,
      baseUrl,
      repoSlug: classified.repoSlug,
      token: opts.token || null,
    });
    return buildPlanFromScannedRepo(scanned, provider, baseUrl);
  }

  const pkgIdent = classified.packageIdentifier || rawInput.trim();
  if (!pkgIdent) {
    throw new Error("Please enter a repository URL or package name.");
  }

  if (classified.packageProvider) {
    const resolved = await resolveExplicitPackage(classified.packageProvider, pkgIdent);
    if (resolved) return resolved;
    throw new Error(
      `Could not verify package "${pkgIdent}" on ${classified.packageProvider}.`
    );
  }

  // Auto-probe bare package name across popular public registries
  const candidates = pkgIdent.includes("/")
    ? ["npm", "packagist", "docker"]
    : ["npm", "pypi", "crates", "pubdev", "rubygems", "nuget"];

  for (const candidateProvider of candidates) {
    const resolved = await resolveExplicitPackage(candidateProvider, pkgIdent);
    if (resolved) return resolved;
  }

  throw new Error(
    `Could not match "${pkgIdent}" to a public repository or published package.`
  );
}
