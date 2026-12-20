import type { NextRequest } from "next/server";
import { handlePackageBadgeRequest } from "@/lib/security/package-badge";

interface PackageBadgeParams {
  params: Promise<{
    ecosystem: string;
    name: string[];
  }>;
}

export async function GET(req: NextRequest, { params }: PackageBadgeParams) {
  const resolved = await params;
  return handlePackageBadgeRequest(req, {
    ecosystem: resolved.ecosystem,
    name: resolved.name,
  });
}
