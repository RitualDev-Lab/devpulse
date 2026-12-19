import { NextRequest, NextResponse } from "next/server";
import { getPublicPackageIntelligence } from "@/lib/security/package-intelligence";
import { checkPublicRouteRateLimit } from "@/lib/security/rate-limit";

interface PackageBadgeParams {
  params: Promise<{
    ecosystem: string;
    name: string[];
  }>;
}

const SVG_HEADERS = {
  "Content-Type": "image/svg+xml; charset=utf-8",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy":
    "default-src 'none'; script-src 'none'; object-src 'none'; style-src 'unsafe-inline'; sandbox",
  "Cache-Control": "public, max-age=300, s-maxage=300, stale-while-revalidate=86400",
};

function escapeXml(raw: string): string {
  return String(raw)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function formatNumber(num: number): string {
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}k`;
  return num.toLocaleString("en-US");
}

function renderSvgBadge(rawLabel: string, rawValue: string, color: string): string {
  const label = escapeXml(rawLabel);
  const value = escapeXml(rawValue);
  const labelWidth = Math.max(Math.round(rawLabel.length * 7.2 + 16), 44);
  const valueWidth = Math.max(Math.round(rawValue.length * 7.4 + 18), 48);
  const totalWidth = labelWidth + valueWidth;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="20" role="img" aria-label="${label}: ${value}">
  <title>${label}: ${value}</title>
  <linearGradient id="s" x2="0" y2="100%">
    <stop offset="0" stop-color="#bbb" stop-opacity=".1"/>
    <stop offset="1" stop-opacity=".1"/>
  </linearGradient>
  <clipPath id="r">
    <rect width="${totalWidth}" height="20" rx="3" fill="#fff"/>
  </clipPath>
  <g clip-path="url(#r)">
    <rect width="${labelWidth}" height="20" fill="#27272a"/>
    <rect x="${labelWidth}" width="${valueWidth}" height="20" fill="${color}"/>
    <rect width="${totalWidth}" height="20" fill="url(#s)"/>
  </g>
  <g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" text-rendering="geometricPrecision" font-size="110">
    <text aria-hidden="true" x="${(labelWidth * 10) / 2}" y="150" fill="#010101" fill-opacity=".3" transform="scale(.1)">${label}</text>
    <text x="${(labelWidth * 10) / 2}" y="140" transform="scale(.1)" fill="#fff">${label}</text>
    <text aria-hidden="true" x="${labelWidth * 10 + (valueWidth * 10) / 2}" y="150" fill="#010101" fill-opacity=".3" transform="scale(.1)">${value}</text>
    <text x="${labelWidth * 10 + (valueWidth * 10) / 2}" y="140" transform="scale(.1)" fill="#fff" font-weight="bold">${value}</text>
  </g>
</svg>`;
}

export async function GET(req: NextRequest, { params }: PackageBadgeParams) {
  try {
    const { ecosystem, name } = await params;
    const rawName = (name || []).join("/").replace(/\.svg$/i, "").trim();
    const metric = (req.nextUrl.searchParams.get("metric") || "security").toLowerCase();

    if (!ecosystem || !rawName || rawName.length > 160) {
      return new NextResponse(renderSvgBadge("devpulse", "not found", "#71717a"), {
        status: 404,
        headers: SVG_HEADERS,
      });
    }

    const rl = await checkPublicRouteRateLimit(req.headers, {
      scope: "pkg_badge",
      limit: 300,
      windowSeconds: 60,
      resource: `${ecosystem}:${rawName}`,
    });
    if (!rl.allowed) {
      return new NextResponse(renderSvgBadge("devpulse", "rate limited", "#71717a"), {
        status: 429,
        headers: { ...SVG_HEADERS, "Cache-Control": "no-store" },
      });
    }

    const intel = await getPublicPackageIntelligence(ecosystem, rawName);
    if (!intel) {
      return new NextResponse(renderSvgBadge(ecosystem, "not found", "#71717a"), {
        status: 404,
        headers: SVG_HEADERS,
      });
    }

    let label = "devpulse";
    let value = "monitored";
    let color = "#3b82f6";

    if (metric === "downloads") {
      label = `${intel.ecosystem} downloads`;
      value =
        intel.downloadsLastMonth !== null && intel.downloadsLastMonth > 0
          ? `${formatNumber(intel.downloadsLastMonth)}/mo`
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
        color = intel.severityCounts.CRITICAL > 0 || intel.severityCounts.HIGH > 0 ? "#ef4444" : "#f59e0b";
      } else {
        value = `${intel.watchdogFindings.length} alert${intel.watchdogFindings.length === 1 ? "" : "s"} • ${intel.grade}`;
        color = "#f59e0b";
      }
    }

    return new NextResponse(renderSvgBadge(label, value, color), {
      status: 200,
      headers: SVG_HEADERS,
    });
  } catch (err) {
    console.error("Package badge generation error:", err);
    return new NextResponse(renderSvgBadge("devpulse", "error", "#ef4444"), {
      status: 200,
      headers: { ...SVG_HEADERS, "Cache-Control": "no-store" },
    });
  }
}
