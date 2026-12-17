import { NextResponse } from "next/server";

/** Shared demo project used by the public landing page and API examples. */
export const DEMO_PROJECT_ID = "prj_ritual_core";
export const DEMO_PROJECT_SLUG = "ritual-core";

const OFFICIAL_DOCKER_BASE_NAMES = new Set([
  "node",
  "alpine",
  "python",
  "golang",
  "rust",
  "ubuntu",
  "debian",
  "nginx",
  "postgres",
  "postgresql",
  "redis",
  "busybox",
  "caddy",
  "traefik",
  "openjdk",
  "ruby",
  "php",
  "httpd",
]);

/**
 * The demo project is readable without an account only when the operator opts in with
 * DEVPULSE_PUBLIC_DEMO_PROJECT=true. Otherwise it is an ordinary project and needs normal auth.
 */
export function isPublicDemoProject(projectId: string | null | undefined): boolean {
  return process.env.DEVPULSE_PUBLIC_DEMO_PROJECT === "true" && projectId === DEMO_PROJECT_ID;
}

/**
 * Returns a 403 JSON response when a mutation attempts to modify the public read-only demo workspace.
 */
export function rejectDemoMutation(projectId: string | null | undefined): NextResponse | null {
  if (isPublicDemoProject(projectId)) {
    return NextResponse.json(
      { error: "Demo workspace is read-only. Sign in to modify your own workspace." },
      { status: 403 }
    );
  }
  return null;
}

/**
 * Identifies automated post-deploy canary / synthetic test errors so they never pollute public showcases.
 */
export function isSyntheticProbeError(
  errorName?: string | null,
  message?: string | null
): boolean {
  const name = String(errorName || "");
  const msg = String(message || "");
  if (name === "VerificationTestError" || name === "SessionVerificationError") return true;
  if (/automated post-deploy|simulated telemetry beacon/i.test(msg)) return true;
  return false;
}

/**
 * Detects generic official Docker Hub base images (e.g. `node`, `alpine`, `library/node`)
 * that should not be conflated with a repository's own container package metrics.
 */
export function isOfficialDockerBaseImage(dockerImage?: string | null): boolean {
  const raw = String(dockerImage || "").trim().toLowerCase();
  if (!raw) return false;
  if (raw.startsWith("library/")) return true;
  if (!raw.includes("/") && OFFICIAL_DOCKER_BASE_NAMES.has(raw)) return true;
  return false;
}

/**
 * Deterministic read-only fallback project record used when `?demo=1` is requested
 * before Turso has been seeded with `prj_ritual_core`.
 */
export function buildFallbackDemoProject() {
  return {
    id: DEMO_PROJECT_ID,
    userId: "usr_demo_showcase",
    organizationId: null,
    workspaceId: null,
    name: "DevPulse HQ",
    slug: DEMO_PROJECT_SLUG,
    githubRepo: "RitualDev-Lab/devpulse",
    npmPackage: "@ritualdev-lab/devpulse-js",
    pypiPackage: "devpulse-sdk",
    rustCrate: "devpulse-sdk",
    goModule: "github.com/ritualdev-lab/devpulse-go",
    dockerImage: "ritualdev/devpulse",
    vscodeExtension: "ritualdev-lab.devpulse-vscode",
    mcpServerName: "@ritualdev-lab/devpulse-mcp",
    githubSponsorsUsername: null,
    theme: "obsidian",
    customCss: "",
    stackPreset: "saas_app",
    isPublic: true,
    ingestSampleRateBp: 10000,
    alertRuleConfigJson: null,
    telemetryApiKey: null,
  };
}
