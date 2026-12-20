import { NextRequest, NextResponse } from "next/server";
import {
  formatBehaviorBadgeSummary,
  formatCompactNumber,
  renderSvgBadge,
} from "@/lib/security/behavior-badge";
import { getPublicPackageIntelligence } from "@/lib/security/package-intelligence";
import { checkPublicRouteRateLimit } from "@/lib/security/rate-limit";

export const SVG_BADGE_HEADERS = {
  "Content-Type": "image/svg+xml; charset=utf-8",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy":
    "default-src 'none'; script-src 'none'; object-src 'none'; style-src 'unsafe-inline'; sandbox",
  "Cache-Control": "public, max-age=300, s-maxage=300, stale-while-revalidate=86400",
};

export async function handlePackageBadgeRequest(
  req: NextRequest,
  params: { ecosystem: string; name: string[]; defaultMetric?: string },
): Promise<NextResponse> {
  try {
    const rawName = (params.name || []).join("/").replace(/\.svg$/i, "").trim();
    const metric = (
      req.nextUrl.searchParams.get("metric") ||
      params.defaultMetric ||
      "security"
    ).toLowerCase();

    if (!params.ecosystem || !rawName || rawName.length > 160) {
      return new NextResponse(renderSvgBadge("devpulse", "not found", "#71717a"), {
        status: 404,
        headers: SVG_BADGE_HEADERS,
      });
    }

    const rl = await checkPublicRouteRateLimit(req.headers, {
      scope: "pkg_badge",
      limit: 300,
      windowSeconds: 60,
      resource: `${params.ecosystem}:${rawName}`,
    });
    if (!rl.allowed) {
      return new NextResponse(renderSvgBadge("devpulse", "rate limited", "#71717a"), {
        status: 429,
        headers: { ...SVG_BADGE_HEADERS, "Cache-Control": "no-store" },
      });
    }

    const intel = await getPublicPackageIntelligence(params.ecosystem, rawName);
    if (!intel) {
      return new NextResponse(renderSvgBadge(params.ecosystem, "not found", "#71717a"), {
        status: 404,
        headers: SVG_BADGE_HEADERS,
      });
    }

    let label = "devpulse";
    let value = "monitored";
    let color = "#3b82f6";

    if (metric === "behavior") {
      const behavior = formatBehaviorBadgeSummary(intel.capabilities, intel.watchdogFindings);
      label = behavior.label;
      value = behavior.value;
      color = behavior.color;
    } else if (metric === "downloads") {
      label = `${intel.ecosystem} downloads`;
      value =
        intel.downloadsLastMonth !== null && intel.downloadsLastMonth > 0
          ? `${formatCompactNumber(intel.downloadsLastMonth)}/mo`
          : intel.latestVersion || "active";
      color = "#10b981";
    } else if (metric === "risk") {
      label = "risk score";
      value = `${intel.riskScore}/100 (${intel.grade})`;
      color =
        intel.riskScore < 15
          ? "#10b981"
          : intel.riskScore < 35
          ? "#3b82f6"
          : intel.riskScore < 60
          ? "#f59e0b"
          : "#ef4444";
    } else if (metric === "license") {
      label = "license";
      value = intel.license;
      color = intel.spdxCompliant ? "#10b981" : "#f59e0b";
    } else {
      label = "security";
      if (intel.advisoryCount === 0 && intel.watchdogFindings.length === 0) {
        value = `0 CVEs • ${intel.grade}`;
        color = "#10b981";
      } else if (intel.advisoryCount > 0) {
        value = `${intel.advisoryCount} CVE${intel.advisoryCount === 1 ? "" : "s"} • ${intel.grade}`;
        color =
          intel.severityCounts.CRITICAL > 0 || intel.severityCounts.HIGH > 0
            ? "#ef4444"
            : "#f59e0b";
      } else {
        value = `${intel.watchdogFindings.length} alert${intel.watchdogFindings.length === 1 ? "" : "s"} • ${intel.grade}`;
        color = "#f59e0b";
      }
    }

    return new NextResponse(renderSvgBadge(label, value, color), {
      status: 200,
      headers: SVG_BADGE_HEADERS,
    });
  } catch (err) {
    console.error("Package badge generation error:", err);
    return new NextResponse(renderSvgBadge("devpulse", "error", "#ef4444"), {
      status: 200,
      headers: { ...SVG_BADGE_HEADERS, "Cache-Control": "no-store" },
    });
  }
}
