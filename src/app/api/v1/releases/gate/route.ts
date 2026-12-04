import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { projectReleases } from "@/db/schema";
import { verifyTelemetryApiKey } from "@/lib/security/api-keys";
import { getCurrentUser } from "@/lib/auth";
import { resolveProjectAccess } from "@/lib/security/rbac";
import { computeProjectSloReport } from "@/lib/slo/burn-rate";

export const dynamic = "force-dynamic";

export interface ReleaseGateEvaluation {
  passed: boolean;
  projectId: string;
  version: string;
  crashFreeRate: number;
  minCrashFreePercent: number;
  totalSessions: number;
  crashCount: number;
  burnRate1h: number;
  maxBurnRate: number;
  reasons: string[];
}

export function evaluateReleaseGatePolicy(params: {
  projectId: string;
  version: string;
  totalSessions: number;
  crashCount: number;
  minCrashFreePercent: number;
  burnRate1h: number;
  maxBurnRate: number;
}): ReleaseGateEvaluation {
  const sessions = Math.max(params.totalSessions, params.crashCount);
  const crashFreeRate =
    sessions > 0
      ? Number(Math.max(0, ((sessions - params.crashCount) / sessions) * 100).toFixed(3))
      : 100;

  const reasons: string[] = [];
  if (crashFreeRate < params.minCrashFreePercent) {
    reasons.push(
      `Crash-free rate ${crashFreeRate}% is below threshold ${params.minCrashFreePercent}%`
    );
  }
  if (params.burnRate1h > params.maxBurnRate) {
    reasons.push(
      `1h SLO error-budget burn rate ${params.burnRate1h}x exceeds limit ${params.maxBurnRate}x`
    );
  }

  return {
    passed: reasons.length === 0,
    projectId: params.projectId,
    version: params.version,
    crashFreeRate,
    minCrashFreePercent: params.minCrashFreePercent,
    totalSessions: sessions,
    crashCount: params.crashCount,
    burnRate1h: params.burnRate1h,
    maxBurnRate: params.maxBurnRate,
    reasons,
  };
}

async function handleGateCheck(req: NextRequest, body?: Record<string, unknown>) {
  const authHeader = req.headers.get("authorization");
  const apiKey =
    authHeader?.replace(/^Bearer\s+/i, "") ||
    (typeof body?.apiKey === "string" ? body.apiKey : null) ||
    req.nextUrl.searchParams.get("apiKey");

  let projectId =
    (typeof body?.projectId === "string" ? body.projectId : null) ||
    req.nextUrl.searchParams.get("projectId");

  if (apiKey) {
    const verified = await verifyTelemetryApiKey(apiKey);
    if (!verified) {
      return NextResponse.json({ error: "Invalid telemetry apiKey" }, { status: 401 });
    }
    projectId = verified.id;
  } else if (projectId) {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const access = await resolveProjectAccess(projectId, user);
    if (!access) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  } else {
    return NextResponse.json({ error: "Missing Bearer apiKey or projectId" }, { status: 401 });
  }

  const versionParam =
    (typeof body?.release === "string" ? body.release : null) ||
    (typeof body?.version === "string" ? body.version : null) ||
    req.nextUrl.searchParams.get("release");

  const minCrashFreePercent = Math.min(
    100,
    Math.max(
      0,
      Number(body?.minCrashFree ?? req.nextUrl.searchParams.get("minCrashFree") ?? 99.5) || 99.5
    )
  );
  const maxBurnRate = Math.max(
    0.1,
    Number(body?.maxBurnRate ?? req.nextUrl.searchParams.get("maxBurnRate") ?? 14.4) || 14.4
  );

  const releases = await db
    .select()
    .from(projectReleases)
    .where(
      versionParam
        ? and(eq(projectReleases.projectId, projectId), eq(projectReleases.version, versionParam))
        : eq(projectReleases.projectId, projectId)
    )
    .orderBy(desc(projectReleases.releasedAt))
    .limit(1);

  const rel = releases[0];
  const slo = await computeProjectSloReport(projectId, minCrashFreePercent);

  const evaluation = evaluateReleaseGatePolicy({
    projectId,
    version: rel?.version || versionParam || "latest",
    totalSessions: rel?.totalSessions ?? 0,
    crashCount: rel?.crashCount ?? 0,
    minCrashFreePercent,
    burnRate1h: slo.windows["1h"].burnRate,
    maxBurnRate,
  });

  return NextResponse.json(evaluation);
}

export async function GET(req: NextRequest) {
  try {
    return await handleGateCheck(req);
  } catch (err) {
    console.error("GET /api/v1/releases/gate error:", err);
    return NextResponse.json({ error: "Failed to evaluate release gate" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    return await handleGateCheck(req, body);
  } catch (err) {
    console.error("POST /api/v1/releases/gate error:", err);
    return NextResponse.json({ error: "Failed to evaluate release gate" }, { status: 500 });
  }
}
