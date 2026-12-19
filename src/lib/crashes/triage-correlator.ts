import { classifyFunnelStep, computeBusinessImpact, type BusinessImpactResult } from "@/lib/crashes/impact";
import { extractPackageHitsFromStackTrace } from "@/lib/security/runtime-taint";

export interface CrashTriageEventInput {
  id: string;
  errorName: string;
  message: string;
  stackTrace?: string | null;
  runtime: string;
  version?: string | null;
  environment?: string | null;
  commitSha?: string | null;
  traceId?: string | null;
  routePath?: string | null;
  affectedUsersCount?: number | null;
  estimatedLostRevenueCents?: number | null;
  breadcrumbsJson?: string | null;
  githubIssueNumber?: number | null;
  githubIssueUrl?: string | null;
  createdAt: string;
}

export interface SuspectCommitInfo {
  commitSha: string | null;
  version: string;
  author: string | null;
  message: string | null;
  source: string;
  releasedAt: string;
  matchConfidence: "exact_commit" | "release_version" | "preceding_deploy";
}

export interface SuspectDependencyInfo {
  ecosystem: string;
  packageName: string;
  version: string | null;
  riskScore: number;
  advisoryCount: number;
  matchedFrame: string;
}

export interface SessionTrailStep {
  timestamp: string;
  category: "pageview" | "breadcrumb" | "trace" | "crash";
  label: string;
  path?: string | null;
  detail?: string | null;
}

export interface CrashTriageDetail {
  errorId: string;
  businessImpact: BusinessImpactResult;
  funnelStepLabel: string;
  suspectCommit: SuspectCommitInfo | null;
  suspectDependencies: SuspectDependencyInfo[];
  sessionTrail: SessionTrailStep[];
  githubIssueNumber: number | null;
  githubIssueUrl: string | null;
}

function toMs(iso?: string | null): number {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : 0;
}

export function buildCrashTriageDetail(input: {
  event: CrashTriageEventInput;
  releases: Array<{
    version: string;
    commitSha?: string | null;
    commitAuthor?: string | null;
    commitMessage?: string | null;
    source: string;
    releasedAt: string;
  }>;
  dependencyNodes: Array<{
    ecosystem: string;
    packageName: string;
    version?: string | null;
    riskScore: number;
    advisoryCount: number;
  }>;
  precedingPageviews: Array<{
    path: string;
    eventName?: string | null;
    referrer?: string | null;
    traceId?: string | null;
    createdAt: string;
  }>;
}): CrashTriageDetail {
  const ev = input.event;
  const computedImpact = computeBusinessImpact({
    routePath: ev.routePath,
    message: ev.message,
    affectedUsersCount: ev.affectedUsersCount || 1,
    environment: ev.environment,
  });
  const businessImpact: BusinessImpactResult = {
    ...computedImpact,
    estimatedLostRevenueCents:
      ev.estimatedLostRevenueCents && ev.estimatedLostRevenueCents > 0
        ? ev.estimatedLostRevenueCents
        : computedImpact.estimatedLostRevenueCents,
  };
  const funnel = classifyFunnelStep(ev.routePath, ev.message);

  // 1. Suspect Commit / Release correlation
  let suspectCommit: SuspectCommitInfo | null = null;
  const sortedRels = [...input.releases].sort((a, b) => toMs(b.releasedAt) - toMs(a.releasedAt));
  const exactShaMatch = ev.commitSha
    ? sortedRels.find((r) => r.commitSha && r.commitSha.startsWith(ev.commitSha!.slice(0, 7)))
    : undefined;
  const exactVerMatch = ev.version ? sortedRels.find((r) => r.version === ev.version) : undefined;
  const evMs = toMs(ev.createdAt);
  const precedingRel = sortedRels.find((r) => {
    const rm = toMs(r.releasedAt);
    return rm > 0 && (evMs === 0 || (rm <= evMs && evMs - rm <= 7 * 86_400_000));
  });

  const chosen = exactShaMatch || exactVerMatch || precedingRel;
  if (chosen) {
    suspectCommit = {
      commitSha: chosen.commitSha || ev.commitSha || null,
      version: chosen.version,
      author: chosen.commitAuthor || null,
      message: chosen.commitMessage || null,
      source: chosen.source,
      releasedAt: chosen.releasedAt,
      matchConfidence: exactShaMatch
        ? "exact_commit"
        : exactVerMatch
        ? "release_version"
        : "preceding_deploy",
    };
  } else if (ev.commitSha || ev.version) {
    suspectCommit = {
      commitSha: ev.commitSha || null,
      version: ev.version || "unreleased",
      author: null,
      message: null,
      source: "sdk_tag",
      releasedAt: ev.createdAt,
      matchConfidence: ev.commitSha ? "exact_commit" : "release_version",
    };
  }

  // 2. Suspect Dependency correlation from stack trace frames
  const frameHits = extractPackageHitsFromStackTrace(
    ev.stackTrace,
    input.dependencyNodes.map((n) => ({ ecosystem: n.ecosystem, packageName: n.packageName }))
  );
  const suspectDependencies: SuspectDependencyInfo[] = [];
  for (const node of input.dependencyNodes) {
    const matchedFrame = frameHits.get(`${node.ecosystem}:${node.packageName}`);
    if (matchedFrame) {
      suspectDependencies.push({
        ecosystem: node.ecosystem,
        packageName: node.packageName,
        version: node.version || null,
        riskScore: node.riskScore,
        advisoryCount: node.advisoryCount,
        matchedFrame,
      });
    }
  }
  suspectDependencies.sort((a, b) => b.riskScore - a.riskScore || b.advisoryCount - a.advisoryCount);

  // 3. Preceding Pageviews & Breadcrumbs Session Trail
  const trail: SessionTrailStep[] = [];

  for (const pv of input.precedingPageviews) {
    trail.push({
      timestamp: pv.createdAt,
      category: pv.traceId && ev.traceId && pv.traceId === ev.traceId ? "trace" : "pageview",
      label: `${pv.eventName || "pageview"} on ${pv.path}`,
      path: pv.path,
      detail: pv.referrer && pv.referrer !== "direct" ? `referrer: ${pv.referrer}` : null,
    });
  }

  if (ev.breadcrumbsJson) {
    try {
      const parsed = JSON.parse(ev.breadcrumbsJson) as Array<{
        timestamp?: string;
        category?: string;
        message?: string;
        data?: { detail?: string };
      }>;
      if (Array.isArray(parsed)) {
        for (const b of parsed.slice(-15)) {
          trail.push({
            timestamp: b.timestamp || ev.createdAt,
            category: "breadcrumb",
            label: b.message || b.category || "Action",
            detail: b.data?.detail || b.category || null,
          });
        }
      }
    } catch {
      // ignore invalid breadcrumbsJson
    }
  }

  trail.sort((a, b) => toMs(a.timestamp) - toMs(b.timestamp));
  trail.push({
    timestamp: ev.createdAt,
    category: "crash",
    label: `${ev.errorName}: ${ev.message.slice(0, 120)}`,
    path: ev.routePath || null,
    detail: ev.traceId ? `traceId: ${ev.traceId}` : null,
  });

  return {
    errorId: ev.id,
    businessImpact,
    funnelStepLabel: funnel.funnelStepLabel,
    suspectCommit,
    suspectDependencies: suspectDependencies.slice(0, 6),
    sessionTrail: trail.slice(-20),
    githubIssueNumber: ev.githubIssueNumber ?? null,
    githubIssueUrl: ev.githubIssueUrl ?? null,
  };
}
