import { scrubTelemetryText } from "@/lib/security/ingest-scrub";
import { analyzeCrashWithGemini } from "@/lib/ai/crash-analyzer";

export interface SandboxScanResult {
  sandboxStatus: "passed" | "redacted" | "blocked";
  sanitizedDiff: string;
  redactionsCount: number;
  blockedReasons: string[];
}

const EGRESS_OR_EXFIL_RE =
  /\/proc\/self\/environ|BEGIN RSA PRIVATE KEY|BEGIN OPENSSH PRIVATE KEY|curl\s+-[^\n]*(?:api_?key|token|secret)/i;

/**
 * AgentShield Zero-Egress Patch Scanner:
 * Strips leaked credentials/PII before diffs are stored and blocks suspicious exfiltration vectors.
 */
export function sanitizeAndVerifyDiffInSandbox(rawDiff: string): SandboxScanResult {
  const blockedReasons: string[] = [];
  if (EGRESS_OR_EXFIL_RE.test(rawDiff)) {
    blockedReasons.push("Detected potential credential exfiltration or private key material in diff");
  }

  const scrubbed = scrubTelemetryText(rawDiff);
  const redactionMatches =
    scrubbed.match(/\[REDACTED(?:_TOKEN|_JWT|_SECRET|_EMAIL)?\]/g)?.length || 0;

  return {
    sandboxStatus: blockedReasons.length > 0 ? "blocked" : redactionMatches > 0 ? "redacted" : "passed",
    sanitizedDiff: scrubbed,
    redactionsCount: redactionMatches,
    blockedReasons,
  };
}

export function extractTargetFileFromStack(stackTrace?: string | null): string {
  if (!stackTrace) return "src/index.ts";
  const m = stackTrace.match(/(?:at\s+[^(\n]+\(|@\s*|^\s*)([a-zA-Z0-9_./\\-]+\.(?:ts|tsx|js|jsx|py|rs|go))/m);
  if (m && m[1]) {
    return m[1].replace(/\\/g, "/").replace(/^\/+/, "");
  }
  return "src/index.ts";
}

export async function generateSandboxedAutofixDraft(input: {
  errorId: string;
  errorName: string;
  message: string;
  stackTrace?: string | null;
  runtime: string;
  traceId?: string | null;
}): Promise<{
  branchName: string;
  title: string;
  targetFile: string;
  unifiedDiff: string;
  sandboxStatus: "passed" | "redacted" | "blocked";
  redactionsCount: number;
}> {
  const targetFile = extractTargetFileFromStack(input.stackTrace);
  const analysis = await analyzeCrashWithGemini({
    errorName: input.errorName,
    message: input.message,
    stackTrace: input.stackTrace || null,
    runtime: input.runtime,
  });

  const codeBlock = analysis.aiCodeSnippet || `// Guard ${input.errorName}: ${analysis.aiFixSuggestion}`;
  const diffLines = codeBlock
    .split(/\r?\n/)
    .slice(0, 30)
    .map((line) => `+ ${line}`)
    .join("\n");

  const rawDiff = [
    `--- a/${targetFile}`,
    `+++ b/${targetFile}`,
    `@@ -1,3 +1,${Math.max(4, diffLines.split("\n").length + 2)} @@`,
    `// Root Cause: ${analysis.aiRootCause}`,
    diffLines,
  ].join("\n");

  const scan = sanitizeAndVerifyDiffInSandbox(rawDiff);
  const shortId = input.errorId.replace(/[^a-zA-Z0-9]/g, "").slice(-8) || "autofix";

  return {
    branchName: `agentshield/fix-${shortId}`,
    title: `fix: ${analysis.aiGroupTitle}`.slice(0, 120),
    targetFile,
    unifiedDiff: scan.sanitizedDiff,
    sandboxStatus: scan.sandboxStatus,
    redactionsCount: scan.redactionsCount,
  };
}
