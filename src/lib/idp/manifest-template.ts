/**
 * Builds a `devpulse.yaml` service manifest from form input. Pure and dependency-free so the
 * dashboard generator and the guide page share one validated output format.
 * Output must round-trip through `parseDevPulseManifestYaml`.
 */

export const MANIFEST_TIERS = ["tier-1", "tier-2", "tier-3"] as const;
export const MANIFEST_ECOSYSTEMS = ["npm", "pypi", "cargo", "go", "docker", "github-actions"] as const;

export type ManifestTier = (typeof MANIFEST_TIERS)[number];

export interface ManifestDraftInput {
  service: string;
  owner: string;
  tier: string;
  ecosystems: readonly string[];
}

export interface ManifestBuildResult {
  yaml: string | null;
  errors: string[];
}

const SERVICE_RE = /^[a-z0-9][a-z0-9._-]{0,62}$/;
// Plain YAML scalar with no colon, quote, or whitespace, so the flat parser reads it back verbatim.
const OWNER_RE = /^[A-Za-z0-9][A-Za-z0-9@._+/-]{0,127}$/;

/** Lowercases a display name into a safe service identifier (e.g. "DevShelf Pro" -> "devshelf-pro"). */
export function slugifyServiceName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .replace(/[-._]+$/, "")
    .slice(0, 63)
    .replace(/[-._]+$/, "");
}

export function buildDevPulseManifestYaml(input: ManifestDraftInput, docsUrl?: string): ManifestBuildResult {
  const errors: string[] = [];

  const service = input.service.trim();
  if (!SERVICE_RE.test(service)) {
    errors.push("Service name must use lowercase letters, digits, '.', '_' or '-' (max 63 characters).");
  }

  const owner = input.owner.trim();
  if (!OWNER_RE.test(owner)) {
    errors.push("Owner must be an email or team handle with no spaces or colons.");
  }

  if (!(MANIFEST_TIERS as readonly string[]).includes(input.tier)) {
    errors.push("Tier must be tier-1, tier-2, or tier-3.");
  }

  const ecosystems: string[] = [];
  for (const eco of input.ecosystems) {
    if (!(MANIFEST_ECOSYSTEMS as readonly string[]).includes(eco)) {
      errors.push(`Unsupported ecosystem: ${eco}`);
    } else if (!ecosystems.includes(eco)) {
      ecosystems.push(eco);
    }
  }

  if (errors.length > 0) return { yaml: null, errors };

  const lines = [
    "# DevPulse service manifest. Grades this repo's production-readiness gates.",
    ...(docsUrl ? [`# Docs: ${docsUrl}`] : []),
    `service: ${service}`,
    `tier: ${input.tier}`,
    `owner: ${owner}`,
    ecosystems.length > 0 ? "ecosystems:" : "ecosystems: []",
    ...ecosystems.map((eco) => `  - ${eco}`),
    "gates:",
    "  # Graded today: critical CVEs (SBOM + OSV) and crash-free sessions (latest release).",
    "  # Not graded yet: minOpenSsfScore and requireSlsaProvenance are reported as unavailable.",
    "  minOpenSsfScore: 7.0",
    "  maxCriticalCves: 0",
    "  minCrashFreeRate: 99.0",
    "  requireSlsaProvenance: false",
  ];

  return { yaml: `${lines.join("\n")}\n`, errors: [] };
}
