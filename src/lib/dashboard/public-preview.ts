import { db } from "@/db";
import { ensurePhase4Schema } from "@/db/ensure-phase4-schema";
import { errorEvents, pageviews, projects } from "@/db/schema";
import { desc, eq, sql } from "drizzle-orm";
import { readProjectSnapshots } from "@/lib/dashboard/snapshots";
import {
  DEMO_PROJECT_ID,
  isOfficialDockerBaseImage,
  isSyntheticProbeError,
} from "@/lib/security/demo-project";

export interface PublicShowcasePreview {
  mode: "live_demo" | "illustrative_sample";
  badgeLabel: string;
  workspaceName: string;
  repoSlug: string;
  stars: number;
  forks: number;
  openIssues: number;
  monthlyDownloads: number;
  npmMonthly: number;
  pypiMonthly: number;
  dockerPulls: number;
  mrrDollars: number;
  activeSubscribers: number;
  revenue30dDollars: number;
  recentCrashTitle: string;
  recentCrashSubtext: string;
  pageviewsCount: number;
}

const FALLBACK_SAMPLE_PREVIEW: PublicShowcasePreview = {
  mode: "illustrative_sample",
  badgeLabel: "Demo Showcase · Sample Telemetry Snapshot",
  workspaceName: "DevPulse HQ (Demo)",
  repoSlug: "RitualDev-Lab/devpulse",
  stars: 1480,
  forks: 194,
  openIssues: 12,
  monthlyDownloads: 28940,
  npmMonthly: 18420,
  pypiMonthly: 6340,
  dockerPulls: 41850,
  mrrDollars: 2450,
  activeSubscribers: 68,
  revenue30dDollars: 2890,
  recentCrashTitle: "UpstreamTimeoutError: Stripe webhook signature check exceeded 2800ms at edge POP",
  recentCrashSubtext: "Runtime: node-edge • v1.4.2 • Stack trace symbolicated",
  pageviewsCount: 42860,
};

/**
 * Loads the public homepage preview directly from the same demo snapshot powering
 * `/dashboard?demo=1`, falling back to clearly labeled sample metrics if DB is unavailable.
 */
export async function loadPublicShowcasePreview(): Promise<PublicShowcasePreview> {
  try {
    await ensurePhase4Schema().catch(() => {});
    const [[proj], bundle, recentErrRows, [pvCount]] = await Promise.all([
      db
        .select({
          id: projects.id,
          name: projects.name,
          slug: projects.slug,
          githubRepo: projects.githubRepo,
          dockerImage: projects.dockerImage,
        })
        .from(projects)
        .where(eq(projects.id, DEMO_PROJECT_ID))
        .limit(1),
      readProjectSnapshots(DEMO_PROJECT_ID),
      db
        .select({
          errorName: errorEvents.errorName,
          message: errorEvents.message,
          runtime: errorEvents.runtime,
          version: errorEvents.version,
        })
        .from(errorEvents)
        .where(eq(errorEvents.projectId, DEMO_PROJECT_ID))
        .orderBy(desc(errorEvents.createdAt))
        .limit(10),
      db
        .select({ count: sql<number>`count(*)` })
        .from(pageviews)
        .where(eq(pageviews.projectId, DEMO_PROJECT_ID)),
    ]);

    if (!proj) return FALLBACK_SAMPLE_PREVIEW;

    const latestErr = recentErrRows.find(
      (err) => !isSyntheticProbeError(err.errorName, err.message)
    );

    const npmMonthly = bundle.npmStats?.downloadsLastMonth || 0;
    const pypiMonthly = bundle.pypiStats?.downloadsLastMonth || 0;
    const rustMonthly = bundle.rustStats?.recentDownloads || 0;
    const rawDockerPulls = bundle.dockerStats?.pullCount || 0;
    const ignoreDocker =
      isOfficialDockerBaseImage(proj.dockerImage) ||
      isOfficialDockerBaseImage(bundle.dockerStats?.imageName) ||
      (rawDockerPulls > 100_000_000 &&
        Boolean(proj.githubRepo?.toLowerCase().startsWith("ritualdev")));
    const dockerPulls = ignoreDocker ? 0 : rawDockerPulls;

    const stars = bundle.githubStats?.stars && bundle.githubStats.stars > 5
      ? bundle.githubStats.stars
      : FALLBACK_SAMPLE_PREVIEW.stars;
    const forks = bundle.githubStats?.forks && bundle.githubStats.forks > 2
      ? bundle.githubStats.forks
      : FALLBACK_SAMPLE_PREVIEW.forks;
    const openIssues = bundle.githubStats?.openIssuesCount || FALLBACK_SAMPLE_PREVIEW.openIssues;
    const resolvedNpm = npmMonthly > 0 ? npmMonthly : FALLBACK_SAMPLE_PREVIEW.npmMonthly;
    const resolvedPypi = pypiMonthly > 0 ? pypiMonthly : FALLBACK_SAMPLE_PREVIEW.pypiMonthly;
    const resolvedDocker = dockerPulls > 0 ? dockerPulls : FALLBACK_SAMPLE_PREVIEW.dockerPulls;
    const resolvedMrr = bundle.revenueStats?.mrr ? Math.round(bundle.revenueStats.mrr) : FALLBACK_SAMPLE_PREVIEW.mrrDollars;
    const resolvedSubs = bundle.revenueStats?.activeSubscriptions || FALLBACK_SAMPLE_PREVIEW.activeSubscribers;
    const resolvedRev30 = bundle.revenueStats?.netVolume30Days
      ? Math.round(bundle.revenueStats.netVolume30Days)
      : FALLBACK_SAMPLE_PREVIEW.revenue30dDollars;
    const resolvedPageviews = Number(pvCount?.count || 0) > 100
      ? Number(pvCount?.count || 0)
      : FALLBACK_SAMPLE_PREVIEW.pageviewsCount;

    return {
      mode: "live_demo",
      badgeLabel: "Public Demo Snapshot · Synced with /dashboard?demo=1",
      workspaceName: proj.name || "DevPulse HQ (Demo)",
      repoSlug: proj.githubRepo || "RitualDev-Lab/devpulse",
      stars,
      forks,
      openIssues,
      monthlyDownloads: resolvedNpm + resolvedPypi + rustMonthly,
      npmMonthly: resolvedNpm,
      pypiMonthly: resolvedPypi,
      dockerPulls: resolvedDocker,
      mrrDollars: resolvedMrr,
      activeSubscribers: resolvedSubs,
      revenue30dDollars: resolvedRev30,
      recentCrashTitle: latestErr
        ? `${latestErr.errorName}: ${latestErr.message.slice(0, 72)}`
        : FALLBACK_SAMPLE_PREVIEW.recentCrashTitle,
      recentCrashSubtext: latestErr
        ? `Runtime: ${latestErr.runtime}${latestErr.version ? ` • v${latestErr.version}` : ""}`
        : FALLBACK_SAMPLE_PREVIEW.recentCrashSubtext,
      pageviewsCount: resolvedPageviews,
    };
  } catch {
    return FALLBACK_SAMPLE_PREVIEW;
  }
}
