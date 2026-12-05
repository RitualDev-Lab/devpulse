import { NextRequest, NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { projectReleases } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { resolveProjectAccess } from "@/lib/security/rbac";
import { decryptSecret } from "@/lib/security/crypto";
import { readProjectSnapshots } from "@/lib/dashboard/snapshots";
import { buildProjectSbomReport } from "@/lib/security/sbom";
import { evaluateIdpScorecard, parseDevPulseManifestYaml } from "@/lib/idp/manifest";
import { fetchRepoFileText } from "@/lib/idp/repo-file";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/idp/scorecard?projectId=...
 * Grades the service against its `devpulse.yaml` gates. Only critical CVEs (SBOM + OSV) and
 * crash-free sessions (latest release) are graded. Missing data fails the gate.
 */
export async function GET(req: NextRequest) {
  try {
    const projectId = req.nextUrl.searchParams.get("projectId")?.trim();
    if (!projectId) return NextResponse.json({ error: "projectId is required" }, { status: 400 });

    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const access = await resolveProjectAccess(projectId, user);
    if (!access) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const proj = access.project;

    const token = proj.githubTokenEncrypted
      ? await decryptSecret(proj.githubTokenEncrypted).catch(() => null)
      : null;
    const manifestYaml = proj.githubRepo
      ? await fetchRepoFileText(proj.githubRepo, "devpulse.yaml", token)
      : null;
    if (!manifestYaml) {
      return NextResponse.json(
        { error: "devpulse.yaml not found in the connected GitHub repository" },
        { status: 404 }
      );
    }
    const manifest = parseDevPulseManifestYaml(manifestYaml);

    const snap = await readProjectSnapshots(proj.id);
    const sbom = await buildProjectSbomReport({
      project: {
        npmPackage: proj.npmPackage,
        pypiPackage: proj.pypiPackage,
        rustCrate: proj.rustCrate,
        goModule: proj.goModule,
      },
      npmStats: snap.npmStats,
      pypiStats: snap.pypiStats,
      rustStats: snap.rustStats,
      goStats: snap.goStats,
      packageSecurity: snap.packageSecurity,
      extraPackages: snap.extraPackages,
    });

    // No inventoried packages means nothing was scanned, so the CVE count is unknown, not zero.
    const criticalCves = sbom.totalPackages > 0 ? sbom.severityCounts.CRITICAL : null;

    const [release] = await db
      .select()
      .from(projectReleases)
      .where(eq(projectReleases.projectId, proj.id))
      .orderBy(desc(projectReleases.releasedAt))
      .limit(1);
    const sessions = release ? Math.max(release.totalSessions, release.crashCount) : 0;
    const crashFreeRate =
      release && sessions > 0
        ? Number((((sessions - release.crashCount) / sessions) * 100).toFixed(3))
        : null;

    const evaluation = evaluateIdpScorecard({ manifest, criticalCves, crashFreeRate });
    return NextResponse.json({
      ...evaluation,
      release: release?.version ?? null,
      sources: {
        criticalCves: sbom.totalPackages > 0 ? "sbom_osv" : "no_packages_inventoried",
        crashFreeRate: release ? "latest_release_sessions" : "no_release",
      },
    });
  } catch (err) {
    console.error("GET /api/v1/idp/scorecard error:", err);
    return NextResponse.json({ error: "Failed to evaluate IDP scorecard" }, { status: 500 });
  }
}
