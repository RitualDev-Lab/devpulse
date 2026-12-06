import { NextRequest, NextResponse } from "next/server";
import { getDbForOrganization } from "@/lib/db/tenant-router";
import { getCurrentUser } from "@/lib/auth";
import { apiError } from "@/lib/security/api-error";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { verifyScopedTelemetryApiKey } from "@/lib/security/api-keys";
import { resolveProjectAccess } from "@/lib/security/rbac";
import {
  DEFAULT_ANOMALY_BASELINE_DAYS,
  loadProjectAnomalies,
  MAX_ANOMALY_BASELINE_DAYS,
  MIN_ANOMALY_BASELINE_DAYS,
} from "@/lib/intelligence/anomalies";

export const dynamic = "force-dynamic";

/** GET /api/v1/projects/intelligence/anomalies?projectId=...&baselineDays=28 */
export async function GET(req: NextRequest) {
  try {
    const bearer = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() ?? "";
    const requestedProjectId = req.nextUrl.searchParams.get("projectId")?.trim() ?? "";
    let projectId = requestedProjectId;
    let organizationId: string | null = null;

    if (bearer) {
      const verified = await verifyScopedTelemetryApiKey(bearer, "read");
      if (!verified.ok) return NextResponse.json({ error: verified.reason, code: verified.code }, { status: verified.status });
      if (requestedProjectId && requestedProjectId !== verified.project.id) {
        return NextResponse.json({ error: "API key is scoped to a different project" }, { status: 403 });
      }
      projectId = verified.project.id;
      organizationId = verified.project.organizationId;
    } else {
      if (!projectId) return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
      const user = await getCurrentUser();
      if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      const access = await resolveProjectAccess(projectId, user);
      if (!access?.canRead) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      organizationId = access.project.organizationId;
    }

    const baselineDays = Number(req.nextUrl.searchParams.get("baselineDays") || DEFAULT_ANOMALY_BASELINE_DAYS);
    if (!Number.isInteger(baselineDays) || baselineDays < MIN_ANOMALY_BASELINE_DAYS || baselineDays > MAX_ANOMALY_BASELINE_DAYS) {
      return NextResponse.json({ error: `baselineDays must be an integer from ${MIN_ANOMALY_BASELINE_DAYS} to ${MAX_ANOMALY_BASELINE_DAYS}` }, { status: 400 });
    }
    const limit = await checkRateLimit({
      key: `intelligence-anomalies:${projectId}:${getClientIp(req.headers)}`,
      limit: 30,
      windowSeconds: 60,
      shards: 4,
      shardSeed: projectId,
    });
    if (!limit.allowed) return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });

    const tenant = await getDbForOrganization(organizationId);
    if (!tenant.rawClient) return NextResponse.json({ error: "Project database is unavailable" }, { status: 503 });
    const report = await loadProjectAnomalies(tenant.rawClient, projectId, baselineDays);
    return NextResponse.json(report);
  } catch (error) {
    return apiError(error, "Could not calculate project anomalies", 500);
  }
}
