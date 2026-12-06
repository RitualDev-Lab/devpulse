import { db, client } from "@/db";
import { users, projects, dashboardWidgets, pageviews, userCustomDomains, uptimeMonitors, uptimeChecks } from "@/db/schema";
import { eq, and, desc, sql } from "drizzle-orm";
import { computeP95Latency, computeUptimeBasisPoints } from "@/lib/monitors/checker";
import { PRIMARY_PORTAL_DOMAIN, isPaidDomainTier } from "@/lib/domains/cloudflare-saas";
import { fetchGitHubRepoStats } from "@/lib/integrations/github";
import { fetchNpmStats } from "@/lib/integrations/npm";
import { fetchPyPiStats } from "@/lib/integrations/pypi";
import { fetchRustCrateStats } from "@/lib/integrations/crates";
import { fetchGoModuleStats } from "@/lib/integrations/go";
import { fetchDockerRepoStats } from "@/lib/integrations/docker";
import { fetchVsCodeStats } from "@/lib/integrations/vscode";
import { fetchMcpStats } from "@/lib/integrations/mcp";
import { loadPortalDistribution, type PortalDistribution } from "@/lib/distribution/portal-stats";
import type { GridWidgetItem } from "@/lib/layout/grid-engine";

export interface ResolvedPortalPayload {
  user: {
    id: string;
    githubUsername: string;
    name: string | null;
    avatarUrl: string | null;
    storageTier: string;
    subdomain: string;
    customDomain: string | null;
    customDomainVerified: boolean;
    brandTitle: string | null;
    brandDescription: string | null;
    brandFaviconUrl: string | null;
    brandOgImageUrl: string | null;
    hidePoweredBy: boolean;
    isWhiteLabeled: boolean;
  };
  projects: Array<{
    id: string;
    name: string;
    slug: string;
    description: string | null;
  }>;
  activeProject: any | null;
  dashboardData: any | null;
  distribution: PortalDistribution | null;
}

export async function resolvePortalUserByHostKey(rawHostKey: string) {
  let key = decodeURIComponent(rawHostKey).trim().toLowerCase();
  if (!key) return null;

  if (key.endsWith(`.${PRIMARY_PORTAL_DOMAIN}`)) {
    key = key.slice(0, -(PRIMARY_PORTAL_DOMAIN.length + 1));
  }

  let userRow: any = null;

  if (key.includes(".")) {
    const [byCustomDomain] = await db
      .select()
      .from(users)
      .where(sql`lower(${users.customDomain}) = ${key}`)
      .limit(1);
    userRow = byCustomDomain || null;

    if (!userRow) {
      const [extraDomainRow] = await db
        .select({ userId: userCustomDomains.userId })
        .from(userCustomDomains)
        .where(sql`lower(${userCustomDomains.domain}) = ${key}`)
        .limit(1);
      if (extraDomainRow) {
        const [owner] = await db
          .select()
          .from(users)
          .where(eq(users.id, extraDomainRow.userId))
          .limit(1);
        userRow = owner || null;
      }
    }
  } else {
    const [bySubdomain] = await db
      .select()
      .from(users)
      .where(sql`lower(${users.subdomain}) = ${key}`)
      .limit(1);
    if (bySubdomain) {
      userRow = bySubdomain;
    } else {
      const [byUsername] = await db
        .select()
        .from(users)
        .where(sql`lower(${users.githubUsername}) = ${key}`)
        .limit(1);
      userRow = byUsername || null;
    }
  }

  return userRow;
}

export async function loadPortalData(
  rawHostKey: string,
  requestedProjectSlug?: string
): Promise<ResolvedPortalPayload | null> {
  const userRow = await resolvePortalUserByHostKey(rawHostKey);
  if (!userRow) return null;

  const publicProjects = await db
    .select()
    .from(projects)
    .where(and(eq(projects.userId, userRow.id), eq(projects.isPublic, true)))
    .orderBy(desc(projects.createdAt));

  const activeProject = requestedProjectSlug
    ? publicProjects.find((p) => p.slug === requestedProjectSlug || p.id === requestedProjectSlug) ||
      publicProjects[0] ||
      null
    : publicProjects[0] || null;

  const isWhiteLabeled = Boolean(userRow.hidePoweredBy) && isPaidDomainTier(userRow.storageTier);

  const userSummary = {
    id: userRow.id,
    githubUsername: userRow.githubUsername,
    name: userRow.name,
    avatarUrl: userRow.avatarUrl,
    storageTier: userRow.storageTier,
    subdomain: userRow.subdomain || userRow.githubUsername.toLowerCase(),
    customDomain: userRow.customDomain,
    customDomainVerified: Boolean(userRow.customDomainVerified),
    brandTitle: userRow.brandTitle,
    brandDescription: userRow.brandDescription,
    brandFaviconUrl: userRow.brandFaviconUrl,
    brandOgImageUrl: userRow.brandOgImageUrl,
    hidePoweredBy: Boolean(userRow.hidePoweredBy),
    isWhiteLabeled,
  };

  if (!activeProject) {
    return {
      user: userSummary,
      projects: [],
      activeProject: null,
      dashboardData: null,
      distribution: null,
    };
  }

  const [
    githubStats,
    npmStats,
    pypiStats,
    rustStats,
    goStats,
    dockerStats,
    vscodeStats,
    mcpStats,
    rawPageviews,
    rawWidgets,
    rawMonitors,
    rawUptimeChecks,
    distribution,
  ] = await Promise.all([
    activeProject.githubRepo
      ? fetchGitHubRepoStats(activeProject.githubRepo).catch(() => null)
      : Promise.resolve(null),
    activeProject.npmPackage
      ? fetchNpmStats(activeProject.npmPackage).catch(() => null)
      : Promise.resolve(null),
    activeProject.pypiPackage
      ? fetchPyPiStats(activeProject.pypiPackage).catch(() => null)
      : Promise.resolve(null),
    activeProject.rustCrate
      ? fetchRustCrateStats(activeProject.rustCrate).catch(() => null)
      : Promise.resolve(null),
    activeProject.goModule
      ? fetchGoModuleStats(activeProject.goModule).catch(() => null)
      : Promise.resolve(null),
    activeProject.dockerImage
      ? fetchDockerRepoStats(activeProject.dockerImage).catch(() => null)
      : Promise.resolve(null),
    activeProject.vscodeExtension
      ? fetchVsCodeStats(activeProject.vscodeExtension).catch(() => null)
      : Promise.resolve(null),
    activeProject.mcpServerName
      ? fetchMcpStats(activeProject.mcpServerName, activeProject.githubRepo).catch(() => null)
      : Promise.resolve(null),
    db
      .select()
      .from(pageviews)
      .where(eq(pageviews.projectId, activeProject.id))
      .limit(500)
      .catch(() => []),
    db
      .select()
      .from(dashboardWidgets)
      .where(eq(dashboardWidgets.projectId, activeProject.id))
      .catch(() => []),
    db
      .select()
      .from(uptimeMonitors)
      .where(eq(uptimeMonitors.projectId, activeProject.id))
      .orderBy(desc(uptimeMonitors.createdAt))
      .limit(15)
      .catch(() => []),
    db
      .select()
      .from(uptimeChecks)
      .where(eq(uptimeChecks.projectId, activeProject.id))
      .orderBy(desc(uptimeChecks.checkedAt))
      .limit(50)
      .catch(() => []),
    loadPortalDistribution(client, activeProject.id).catch(() => null),
  ]);

  const refMap: Record<string, number> = {};
  const countryMap: Record<string, number> = {};
  let desktopCount = 0;
  let mobileCount = 0;

  for (const pv of rawPageviews || []) {
    refMap[pv.referrer] = (refMap[pv.referrer] || 0) + 1;
    countryMap[pv.country] = (countryMap[pv.country] || 0) + 1;
    if (pv.device === "mobile" || pv.device === "tablet") mobileCount++;
    else desktopCount++;
  }

  const analyticsSummary = {
    totalPageviews: rawPageviews.length,
    uniqueReferrers: Object.keys(refMap).length,
    topReferrers: Object.entries(refMap)
      .map(([referrer, count]) => ({ referrer, count }))
      .sort((a, b) => b.count - a.count),
    topCountries: Object.entries(countryMap)
      .map(([country, count]) => ({ country, count }))
      .sort((a, b) => b.count - a.count),
    devices: { desktop: desktopCount, mobile: mobileCount },
  };

  const initialLayout: GridWidgetItem[] = (rawWidgets || [])
    // Omit private crash/SDK/revenue widgets on public unauthenticated portals
    .filter((w) => !["error_stream", "telemetry_setup", "revenue_stats"].includes(w.widgetType))
    .map((w) => ({
      id: w.widgetType,
      title: w.title,
      x: w.positionX,
      y: w.positionY,
      w: w.width,
      h: w.height,
      isVisible: w.isVisible,
    }));

  // Public dashboard data (scrubs sensitive API keys & webhooks)
  const dashboardData = {
    project: {
      id: activeProject.id,
      name: activeProject.name,
      slug: activeProject.slug,
      githubRepo: activeProject.githubRepo,
      npmPackage: activeProject.npmPackage,
      pypiPackage: activeProject.pypiPackage,
      rustCrate: activeProject.rustCrate,
      goModule: activeProject.goModule,
      dockerImage: activeProject.dockerImage,
      vscodeExtension: activeProject.vscodeExtension,
      mcpServerName: activeProject.mcpServerName,
      telemetryApiKey: "", // Never expose telemetryApiKey on public portals
      theme: activeProject.theme,
      customCss: activeProject.customCss,
    },
    githubStats,
    npmStats,
    pypiStats,
    rustStats,
    goStats,
    dockerStats,
    vscodeStats,
    mcpStats,
    revenueStats: null,
    analyticsSummary,
    uptimeSummary: {
      monitors: rawMonitors.map((m) => ({
        id: m.id,
        name: m.name,
        url: m.url,
        lastStatus: m.lastStatus,
        lastStatusCode: m.lastStatusCode,
        lastLatencyMs: m.lastLatencyMs,
        p95LatencyMs: m.p95LatencyMs,
        uptimePercent: (m.uptimeBasisPoints / 100).toFixed(2),
        lastCheckedAt: m.lastCheckedAt,
      })),
      recentChecks: rawUptimeChecks.slice(0, 30).reverse(),
      overallP95Ms: computeP95Latency(rawUptimeChecks.map((c) => c.latencyMs)),
      overallUptimePercent: (computeUptimeBasisPoints(rawUptimeChecks.map((c) => c.status)) / 100).toFixed(2),
    },
    errors: [],
    initialLayout,
  };

  return {
    user: userSummary,
    projects: publicProjects.map((p) => ({
      id: p.id,
      name: p.name,
      slug: p.slug,
      description: p.description,
    })),
    activeProject: activeProject
      ? {
          id: activeProject.id,
          name: activeProject.name,
          slug: activeProject.slug,
          description: activeProject.description,
          githubRepo: activeProject.githubRepo,
          npmPackage: activeProject.npmPackage,
          pypiPackage: activeProject.pypiPackage,
          rustCrate: activeProject.rustCrate,
          goModule: activeProject.goModule,
          dockerImage: activeProject.dockerImage,
          vscodeExtension: activeProject.vscodeExtension,
          mcpServerName: activeProject.mcpServerName,
          theme: activeProject.theme,
          customCss: activeProject.customCss,
        }
      : null,
    dashboardData,
    distribution,
  };
}
