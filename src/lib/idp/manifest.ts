/**
 * Opt-In `devpulse.yaml` IDP Manifest Parser & Production Readiness Scorecard Evaluator
 * Lightweight alternative to complex IDP stacks with graceful stale-cache fallback under API limits.
 */

export interface DevPulseServiceManifest {
  service: string;
  tier: "tier-1" | "tier-2" | "tier-3";
  owner: string;
  ecosystems: string[];
  gates: {
    minOpenSsfScore: number;
    maxCriticalCves: number;
    minCrashFreeRate: number;
    requireSlsaProvenance: boolean;
  };
}

export interface IdpScorecardEvaluation {
  service: string;
  tier: string;
  owner: string;
  grade: "Gold" | "Needs Remediation";
  passedGates: number;
  totalGates: number;
  staleFallbackUsed: boolean;
  checks: Array<{ name: string; passed: boolean; detail: string }>;
  /** Gates declared in the manifest that have no data source yet. They are never graded. */
  unavailable: Array<{ name: string; reason: string }>;
}

export function parseDevPulseManifestYaml(yamlText: string): DevPulseServiceManifest {
  const lines = yamlText.split(/\r?\n/);
  const values: Record<string, string> = {};
  const ecosystems: string[] = [];
  let inEcosystems = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    if (trimmed === "ecosystems:") {
      inEcosystems = true;
      continue;
    }
    if (inEcosystems && trimmed.startsWith("- ")) {
      ecosystems.push(trimmed.slice(2).trim().replace(/^["']|["']$/g, ""));
      continue;
    }
    inEcosystems = false;
    const colonIdx = trimmed.indexOf(":");
    if (colonIdx > 0) {
      const k = trimmed.slice(0, colonIdx).trim();
      const v = trimmed.slice(colonIdx + 1).trim().replace(/^["']|["']$/g, "");
      values[k] = v;
    }
  }

  const rawTier = values.tier;
  const tier =
    rawTier === "tier-1" || rawTier === "tier-2" || rawTier === "tier-3" ? rawTier : "tier-1";

  return {
    service: values.service || "devpulse",
    tier,
    owner: values.owner || "platform-security@ritualdev.in",
    ecosystems,
    gates: {
      minOpenSsfScore: Number(values.minOpenSsfScore || 7.0),
      maxCriticalCves: Number(values.maxCriticalCves || 0),
      minCrashFreeRate: Number(values.minCrashFreeRate || 99.0),
      requireSlsaProvenance: values.requireSlsaProvenance !== "false",
    },
  };
}

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * Grades only the gates with a real data source: critical CVEs (SBOM + OSV) and crash-free sessions
 * (latest release). OpenSSF and SLSA are reported as unavailable, never as passed or failed.
 */
export function evaluateIdpScorecard(input: {
  manifest: DevPulseServiceManifest;
  criticalCves?: number | null;
  crashFreeRate?: number | null;
  lastKnownGrade?: IdpScorecardEvaluation["grade"] | null;
  upstreamRateLimited?: boolean;
}): IdpScorecardEvaluation {
  const { manifest } = input;
  const checks = [
    // Missing upstream data fails the gate: an unknown value is never treated as a pass.
    {
      name: "Zero Critical CVEs",
      passed: isNumber(input.criticalCves) && input.criticalCves <= manifest.gates.maxCriticalCves,
      detail: isNumber(input.criticalCves)
        ? `${input.criticalCves} critical <= ${manifest.gates.maxCriticalCves}`
        : "no data (no inventoried packages or advisory lookup unavailable)",
    },
    {
      name: "Crash-Free Sessions",
      passed: isNumber(input.crashFreeRate) && input.crashFreeRate >= manifest.gates.minCrashFreeRate,
      detail: isNumber(input.crashFreeRate)
        ? `${input.crashFreeRate.toFixed(1)}% >= ${manifest.gates.minCrashFreeRate.toFixed(1)}%`
        : "no data (crash-free rate cannot be verified)",
    },
  ];

  const passedGates = checks.filter((c) => c.passed).length;
  let grade: IdpScorecardEvaluation["grade"] =
    passedGates === checks.length ? "Gold" : "Needs Remediation";

  const staleFallbackUsed = Boolean(input.upstreamRateLimited && input.lastKnownGrade);
  if (staleFallbackUsed && input.lastKnownGrade) {
    grade = input.lastKnownGrade;
  }

  return {
    service: manifest.service,
    tier: manifest.tier,
    owner: manifest.owner,
    grade,
    passedGates,
    totalGates: checks.length,
    staleFallbackUsed,
    checks,
    unavailable: [
      { name: "OpenSSF Scorecard", reason: "no data source is wired yet; not graded" },
      { name: "SLSA L3 Provenance", reason: "no data source is wired yet; not graded" },
    ],
  };
}
