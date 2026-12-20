import type { NextRequest } from "next/server";
import { handlePackageBadgeRequest } from "@/lib/security/package-badge";

interface BehaviorBadgeParams {
  params: Promise<{
    ecosystem: string;
    name: string[];
  }>;
}

export async function GET(req: NextRequest, { params }: BehaviorBadgeParams) {
  const resolved = await params;
  return handlePackageBadgeRequest(req, {
    ecosystem: resolved.ecosystem,
    name: resolved.name,
    defaultMetric: "behavior",
  });
}
