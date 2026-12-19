import { fetchDepsDevSummary, type DepsDevSystem } from "@/lib/integrations/deps-dev";
import { fetchGoModuleStats } from "@/lib/integrations/go";
import { fetchNpmStats } from "@/lib/integrations/npm";
import { fetchPyPiStats } from "@/lib/integrations/pypi";
import { fetchRustCrateStats } from "@/lib/integrations/crates";
import { normalizeRegistryProvider, REGISTRY_ADAPTERS } from "@/lib/integrations/registry-adapter";
import {
  scanRemotePackageArchive,
  type CapabilityKind,
  type PackageCapabilityReport,
} from "@/lib/security/archive-scanner";
import { computePackageRiskScore, computeRiskGrade } from "@/lib/security/dependency-graph";
import {
  isSpdxApprovedLicense,
  queryOsvVulnerabilities,
  type CveSeverity,
  type SbomVulnerability,
} from "@/lib/security/sbom";
import { analyzeSupplyChainBehavior, type WatchdogFinding } from "@/lib/security/watchdog";

export interface PublicPackageIntelligence {
  ecosystem: string;
  ecosystemLabel: string;
  packageName: string;
  latestVersion: string | null;
  description: string | null;
  registryUrl: string;
  sourceRepo: string | null;
  downloadsLastMonth: number | null;
  downloadsLastWeek: number | null;
  downloadsLastDay: number | null;
  totalReleases: number | null;
  dependenciesCount: number | null;
  license: string;
  spdxCompliant: boolean;
  scorecardOverall: number | null;
  advisoryCount: number;
  severityCounts: Record<CveSeverity, number>;
  vulnerabilities: SbomVulnerability[];
  watchdogFindings: WatchdogFinding[];
  capabilities: CapabilityKind[];
  capabilityReport: PackageCapabilityReport | null;
  riskScore: number;
  grade: "A" | "B" | "C" | "D" | "F";
  generatedAt: string;
}

const DEPS_DEV_MAP: Partial<Record<string, DepsDevSystem>> = {
  npm: "NPM",
  pypi: "PYPI",
  crates: "CARGO",
  go: "GO",
  maven: "MAVEN",
  nuget: "NUGET",
  rubygems: "RUBYGEMS",
};

export async function getPublicPackageIntelligence(
  rawEcosystem: string,
  rawPackageName: string
): Promise<PublicPackageIntelligence | null> {
  const provider = normalizeRegistryProvider(rawEcosystem);
  if (!provider) return null;
  const packageName = decodeURIComponent(rawPackageName).trim();
  if (!packageName || packageName.length > 200) return null;

  const adapter = REGISTRY_ADAPTERS[provider];
  const depsDevSystem = DEPS_DEV_MAP[provider];

  const [npmStats, pypiStats, goStats, rustStats, depsDev, osvMap, capabilityReport] = await Promise.all([
    provider === "npm" ? fetchNpmStats(packageName).catch(() => null) : Promise.resolve(null),
    provider === "pypi" ? fetchPyPiStats(packageName).catch(() => null) : Promise.resolve(null),
    provider === "go" ? fetchGoModuleStats(packageName).catch(() => null) : Promise.resolve(null),
    provider === "crates" ? fetchRustCrateStats(packageName).catch(() => null) : Promise.resolve(null),
    depsDevSystem ? fetchDepsDevSummary(depsDevSystem, packageName).catch(() => null) : Promise.resolve(null),
    queryOsvVulnerabilities([{ ecosystem: provider, packageName, version: null }]).catch(
      () => new Map<string, SbomVulnerability[]>()
    ),
    provider === "npm" || provider === "pypi" || provider === "go"
      ? scanRemotePackageArchive(provider, packageName).catch(() => null)
      : Promise.resolve(null),
  ]);

  const hasAnySignal = Boolean(
    npmStats || pypiStats || goStats || rustStats || depsDev
  );
  if (!hasAnySignal) return null;

  const latestVersion =
    npmStats?.latestVersion ||
    pypiStats?.latestVersion ||
    goStats?.latestVersion ||
    rustStats?.maxVersion ||
    depsDev?.defaultVersion ||
    null;

  const description =
    npmStats?.description || pypiStats?.description || rustStats?.description || null;

  const downloadsLastMonth =
    npmStats?.downloadsLastMonth ??
    pypiStats?.downloadsLastMonth ??
    rustStats?.recentDownloads ??
    null;

  const downloadsLastWeek =
    npmStats?.downloadsLastWeek ?? pypiStats?.downloadsLastWeek ?? null;

  const downloadsLastDay =
    npmStats?.downloadsLastDay ?? pypiStats?.downloadsLastDay ?? null;

  const totalReleases =
    npmStats?.totalReleases ?? pypiStats?.totalReleases ?? goStats?.versionCount ?? null;

  const dependenciesCount =
    npmStats?.dependenciesCount ??
    (pypiStats?.requiresDist ? pypiStats.requiresDist.length : null);

  const license =
    npmStats?.license || depsDev?.licenses?.[0] || "UNKNOWN";
  const spdxCompliant = isSpdxApprovedLicense(license);
  const scorecardOverall = depsDev?.scorecardOverall ?? null;
  const sourceRepo = depsDev?.sourceRepo || rustStats?.repository || null;

  const vulnerabilities = osvMap.get(`${provider}:${packageName}`) || [];
  const severityCounts: Record<CveSeverity, number> = {
    CRITICAL: 0,
    HIGH: 0,
    MEDIUM: 0,
    LOW: 0,
  };
  for (const v of vulnerabilities) severityCounts[v.severity]++;

  const watchdogFindings = analyzeSupplyChainBehavior([
    {
      ecosystem: provider,
      packageName,
      version: latestVersion,
      license,
      scorecardOverall,
      sourceRepo,
      capabilities: capabilityReport,
    },
  ]);

  const riskScore = computePackageRiskScore({
    vulnerabilities,
    watchdogFindings,
    license,
    spdxCompliant,
    scorecardOverall,
  });

  return {
    ecosystem: provider,
    ecosystemLabel: adapter.ecosystemLabel,
    packageName,
    latestVersion,
    description,
    registryUrl: adapter.buildUrl(packageName),
    sourceRepo,
    downloadsLastMonth,
    downloadsLastWeek,
    downloadsLastDay,
    totalReleases,
    dependenciesCount,
    license,
    spdxCompliant,
    scorecardOverall,
    advisoryCount: Math.max(vulnerabilities.length, depsDev?.advisoryCount || 0),
    severityCounts,
    vulnerabilities,
    watchdogFindings,
    capabilities: capabilityReport?.capabilities || [],
    capabilityReport,
    riskScore,
    grade: computeRiskGrade(riskScore),
    generatedAt: new Date().toISOString(),
  };
}
