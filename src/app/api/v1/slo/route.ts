import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { resolveProjectAccess } from "@/lib/security/rbac";
import { isPublicDemoProject } from "@/lib/security/demo-project";
import { computeProjectSloReport } from "@/lib/slo/burn-rate";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const projectId = req.nextUrl.searchParams.get("projectId");
    if (!projectId) {
      return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
    }

    const targetParam = Number(req.nextUrl.searchParams.get("target") || "99.9");
    const targetPercent = Number.isFinite(targetParam) ? targetParam : 99.9;

    if (!isPublicDemoProject(projectId)) {
      const user = await getCurrentUser();
      if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      const access = await resolveProjectAccess(projectId, user);
      if (!access) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const slo = await computeProjectSloReport(projectId, targetPercent);
    return NextResponse.json({ projectId, slo });
  } catch (err) {
    console.error("GET /api/v1/slo error:", err);
    return NextResponse.json({ error: "Failed to evaluate multi-window SLOs" }, { status: 500 });
  }
}
