export interface DeployRegressionInput {
  version: string;
  commitSha?: string | null;
  crashes: Array<{
    id: string;
    version: string | null;
    commitSha: string | null;
    errorName: string;
    message: string;
    stackTrace: string | null;
    r2ObjectKey?: string | null;
    createdAt: string;
  }>;
}

export interface DeployRegressionAssessment {
  matchedCrashCount: number;
  isRegressionSpike: boolean;
  suspectedCommitSha: string | null;
  matchedCrashIds: string[];
  representativeCrash: DeployRegressionInput["crashes"][number] | null;
}

/**
 * Pure heuristic matching a deployment/release version or commit SHA against recent crash bursts.
 */
export function assessDeployCrashRegression(
  input: DeployRegressionInput
): DeployRegressionAssessment {
  const versionNorm = input.version.trim().toLowerCase();
  const shaPrefix = (input.commitSha || "").trim().toLowerCase().slice(0, 7);

  const matched = input.crashes.filter((c) => {
    const crashVer = (c.version || "").trim().toLowerCase();
    const crashSha = (c.commitSha || "").trim().toLowerCase();
    if (
      shaPrefix &&
      crashSha &&
      (crashSha.startsWith(shaPrefix) || shaPrefix.startsWith(crashSha.slice(0, 7)))
    ) {
      return true;
    }
    if (versionNorm && crashVer && crashVer === versionNorm) {
      return true;
    }
    return false;
  });

  const directOrBurst = matched.length > 0 ? matched : input.crashes;
  const isRegressionSpike = matched.length >= 2 || input.crashes.length >= 5;

  return {
    matchedCrashCount: matched.length,
    isRegressionSpike,
    suspectedCommitSha: input.commitSha || matched[0]?.commitSha || null,
    matchedCrashIds: matched.map((c) => c.id),
    representativeCrash: directOrBurst[0] ?? null,
  };
}
