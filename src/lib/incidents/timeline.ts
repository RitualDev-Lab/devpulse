import { classifyFunnelStep, computeBusinessImpact } from "@/lib/crashes/impact";

export type TimelineStreamKind =
  | "git_commit"
  | "package_release"
  | "feature_flag"
  | "uptime_transition"
  | "crash_anomaly";

export type TimelineSeverity = "info" | "warning" | "critical";

export interface UnifiedTimelineEvent {
  id: string;
  stream: TimelineStreamKind;
  severity: TimelineSeverity;
  timestamp: string;
  title: string;
  summary: string;
  refId: string | null;
  metadata: {
    commitSha?: string | null;
    version?: string | null;
    ecosystem?: string | null;
    packageName?: string | null;
    downloadsDay?: number | null;
    flagKey?: string | null;
    rolloutPercent?: number | null;
    lostRevenueCents?: number;
    affectedUsers?: number;
    crashCount?: number;
    spikeMultiplier?: number;
    suspectCommitSha?: string | null;
    funnelStep?: string | null;
    durationMinutes?: number | null;
  };
}

export interface TimelineBucket {
  bucketStart: string;
  label: string;
  crashCount: number;
  eventsCount: number;
  anomaly: boolean;
  streams: Record<TimelineStreamKind, number>;
}

export interface TimelineCorrelation {
  id: string;
  effectEventId: string;
  effectTitle: string;
  effectStream: TimelineStreamKind;
  causeEventId: string;
  causeTitle: string;
  causeStream: TimelineStreamKind;
  leadMinutes: number;
  confidence: "high" | "medium";
}

export interface UnifiedIncidentTimeline {
  windowHours: number;
  bucketMinutes: number;
  generatedAt: string;
  events: UnifiedTimelineEvent[];
  buckets: TimelineBucket[];
  correlations: TimelineCorrelation[];
  summary: {
    totalEvents: number;
    anomaliesDetected: number;
    correlationsFound: number;
    lostRevenueCents: number;
    countsByStream: Record<TimelineStreamKind, number>;
  };
}

export interface TimelineInput {
  windowHours?: number;
  nowMs?: number;
  deployments?: Array<{
    id: string;
    version: string;
    commitSha?: string | null;
    branch?: string | null;
    deployer?: string | null;
    status: string;
    changelogSummary?: string | null;
    deployedAt: string;
  }>;
  releases?: Array<{
    id: string;
    version: string;
    commitSha?: string | null;
    commitAuthor?: string | null;
    commitMessage?: string | null;
    branch?: string | null;
    source: string;
    releasedAt: string;
  }>;
  packageSnapshots?: Array<{
    source: string;
    packageName: string;
    version: string;
    snapshotDate: string;
    downloadsDay?: number | null;
    downloadsTotal?: number | null;
    fetchedAt: string;
  }>;
  featureFlags?: Array<{
    id: string;
    key: string;
    isEnabled: boolean;
    rolloutPercent: number;
    status: string;
    rollbackReason?: string | null;
    rolledBackAt?: string | null;
    updatedAt: string;
    createdAt: string;
  }>;
  flagAuditLogs?: Array<{
    id: string;
    actorUsername: string;
    action: string;
    resourceId?: string | null;
    metadataJson?: string | null;
    createdAt: string;
  }>;
  uptimeIncidents?: Array<{
    id: string;
    title: string;
    severity: string;
    status: string;
    durationMinutes: number;
    impactSummary?: string | null;
    startedAt: string;
    resolvedAt?: string | null;
  }>;
  errorEvents?: Array<{
    id: string;
    errorName: string;
    message: string;
    runtime: string;
    version?: string | null;
    environment?: string | null;
    commitSha?: string | null;
    routePath?: string | null;
    affectedUsersCount?: number | null;
    estimatedLostRevenueCents?: number | null;
    isRegression?: boolean | null;
    createdAt: string;
  }>;
}

const REGISTRY_SOURCES = new Set([
  "npm",
  "pypi",
  "crates",
  "crates.io",
  "go",
  "rubygems",
  "packagist",
  "nuget",
  "maven",
  "pub",
  "docker",
  "hex",
  "cocoapods",
]);

function parseTimeMs(raw?: string | null): number {
  if (!raw) return NaN;
  // Normalize SQLite "YYYY-MM-DD HH:MM:SS" into ISO UTC
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(raw)
    ? raw.replace(" ", "T") + "Z"
    : raw;
  return Date.parse(normalized);
}

function selectBucketMinutes(windowHours: number): number {
  if (windowHours <= 24) return 30;
  if (windowHours <= 72) return 120;
  if (windowHours <= 168) return 240;
  return 720;
}

function formatBucketLabel(ms: number, windowHours: number): string {
  const d = new Date(ms);
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mi = String(d.getUTCMinutes()).padStart(2, "0");
  return windowHours <= 24 ? `${hh}:${mi}` : `${mm}-${dd} ${hh}:00`;
}

function emptyStreamCounts(): Record<TimelineStreamKind, number> {
  return {
    git_commit: 0,
    package_release: 0,
    feature_flag: 0,
    uptime_transition: 0,
    crash_anomaly: 0,
  };
}

/**
 * Merges 5 operational telemetry streams (Git commits, package releases, feature flag changes,
 * uptime state transitions, and crash anomaly spikes) onto one normalized time-scrubbing axis
 * and correlates potential root causes preceding each anomaly.
 */
export function buildUnifiedIncidentTimeline(input: TimelineInput): UnifiedIncidentTimeline {
  const nowMs = input.nowMs ?? Date.now();
  const windowHours = Math.max(1, Math.min(720, Math.round(input.windowHours ?? 168)));
  const bucketMinutes = selectBucketMinutes(windowHours);
  const bucketMs = bucketMinutes * 60_000;
  const windowStartMs = nowMs - windowHours * 3_600_000;
  const events: UnifiedTimelineEvent[] = [];

  const inWindow = (ms: number) => Number.isFinite(ms) && ms >= windowStartMs && ms <= nowMs + 300_000;

  // 1. Git commits / deployments & GitHub releases
  const seenReleaseKeys = new Set<string>();
  for (const dep of input.deployments ?? []) {
    const ms = parseTimeMs(dep.deployedAt);
    if (!inWindow(ms)) continue;
    const sha = dep.commitSha?.slice(0, 8) || dep.version;
    seenReleaseKeys.add(`${dep.version}:${dep.commitSha || ""}`);
    const isFailedOrRollback = dep.status === "failure" || dep.status === "rolled_back";
    events.push({
      id: `dep_${dep.id}`,
      stream: "git_commit",
      severity: isFailedOrRollback ? "warning" : "info",
      timestamp: new Date(ms).toISOString(),
      title: `Deploy ${dep.version}${dep.commitSha ? ` (${sha})` : ""}`,
      summary:
        dep.changelogSummary ||
        `${dep.status} on ${dep.branch || "main"}${dep.deployer ? ` by ${dep.deployer}` : ""}`,
      refId: dep.commitSha || dep.version,
      metadata: {
        commitSha: dep.commitSha ?? null,
        version: dep.version,
      },
    });
  }

  for (const rel of input.releases ?? []) {
    const ms = parseTimeMs(rel.releasedAt);
    if (!inWindow(ms)) continue;
    const dedupeKey = `${rel.version}:${rel.commitSha || ""}`;
    if (seenReleaseKeys.has(dedupeKey)) continue;

    const isRegistryRelease = REGISTRY_SOURCES.has(rel.source.toLowerCase());
    const sha = rel.commitSha?.slice(0, 8);
    events.push({
      id: `rel_${rel.id}`,
      stream: isRegistryRelease ? "package_release" : "git_commit",
      severity: "info",
      timestamp: new Date(ms).toISOString(),
      title: isRegistryRelease
        ? `Published ${rel.source} ${rel.version}`
        : `Commit ${sha || rel.version} (${rel.branch || "main"})`,
      summary:
        rel.commitMessage ||
        `${rel.source}${rel.commitAuthor ? ` by ${rel.commitAuthor}` : ""}`,
      refId: rel.commitSha || rel.version,
      metadata: {
        commitSha: rel.commitSha ?? null,
        version: rel.version,
        ecosystem: isRegistryRelease ? rel.source : null,
      },
    });
  }

  // 2. Package registry releases / version snapshots
  const seenPkgVersions = new Set<string>();
  for (const pkg of input.packageSnapshots ?? []) {
    const ms = parseTimeMs(pkg.fetchedAt) || parseTimeMs(`${pkg.snapshotDate}T00:00:00Z`);
    if (!inWindow(ms)) continue;
    const key = `${pkg.source}:${pkg.packageName}@${pkg.version}`;
    if (seenPkgVersions.has(key)) continue;
    seenPkgVersions.add(key);

    events.push({
      id: `pkg_${pkg.source}_${pkg.packageName}_${pkg.version}`,
      stream: "package_release",
      severity: "info",
      timestamp: new Date(ms).toISOString(),
      title: `${pkg.packageName}@${pkg.version} (${pkg.source})`,
      summary: `${(pkg.downloadsDay ?? 0).toLocaleString()} daily downloads (${(pkg.downloadsTotal ?? 0).toLocaleString()} total)`,
      refId: `${pkg.packageName}@${pkg.version}`,
      metadata: {
        ecosystem: pkg.source,
        packageName: pkg.packageName,
        version: pkg.version,
        downloadsDay: pkg.downloadsDay ?? 0,
      },
    });
  }

  // 3. Feature flag toggles & auto-rollbacks
  for (const flag of input.featureFlags ?? []) {
    const rollbackMs = parseTimeMs(flag.rolledBackAt);
    const updatedMs = parseTimeMs(flag.updatedAt || flag.createdAt);
    if (flag.status === "rolled_back" && inWindow(rollbackMs)) {
      events.push({
        id: `flag_rb_${flag.id}`,
        stream: "feature_flag",
        severity: "critical",
        timestamp: new Date(rollbackMs).toISOString(),
        title: `Auto-rollback on flag "${flag.key}"`,
        summary: flag.rollbackReason || `Flag paused after crash-rate threshold breach`,
        refId: flag.key,
        metadata: {
          flagKey: flag.key,
          rolloutPercent: flag.rolloutPercent,
        },
      });
    } else if (inWindow(updatedMs)) {
      events.push({
        id: `flag_${flag.id}`,
        stream: "feature_flag",
        severity: flag.isEnabled ? "info" : "warning",
        timestamp: new Date(updatedMs).toISOString(),
        title: `Flag "${flag.key}" ${flag.isEnabled ? `${flag.rolloutPercent}% rollout` : "disabled"}`,
        summary: `Status: ${flag.status} (${flag.rolloutPercent}% traffic)`,
        refId: flag.key,
        metadata: {
          flagKey: flag.key,
          rolloutPercent: flag.rolloutPercent,
        },
      });
    }
  }

  for (const log of input.flagAuditLogs ?? []) {
    const ms = parseTimeMs(log.createdAt);
    if (!inWindow(ms)) continue;
    events.push({
      id: `audit_flag_${log.id}`,
      stream: "feature_flag",
      severity: log.action.includes("rollback") ? "critical" : "warning",
      timestamp: new Date(ms).toISOString(),
      title: `Flag change: ${log.action}`,
      summary: `${log.actorUsername} updated ${log.resourceId || "feature flag"}`,
      refId: log.resourceId ?? null,
      metadata: {
        flagKey: log.resourceId ?? null,
      },
    });
  }

  // 4. Uptime monitor state transitions
  for (const inc of input.uptimeIncidents ?? []) {
    const startMs = parseTimeMs(inc.startedAt);
    if (inWindow(startMs)) {
      events.push({
        id: `uptime_start_${inc.id}`,
        stream: "uptime_transition",
        severity: inc.severity === "critical" ? "critical" : "warning",
        timestamp: new Date(startMs).toISOString(),
        title: `Uptime outage: ${inc.title}`,
        summary: inc.impactSummary || `Severity ${inc.severity} (${inc.status})`,
        refId: inc.id,
        metadata: {
          durationMinutes: inc.durationMinutes,
        },
      });
    }
    const resolvedMs = parseTimeMs(inc.resolvedAt);
    if (inWindow(resolvedMs)) {
      events.push({
        id: `uptime_res_${inc.id}`,
        stream: "uptime_transition",
        severity: "info",
        timestamp: new Date(resolvedMs).toISOString(),
        title: `Uptime recovered: ${inc.title}`,
        summary: `Resolved after ${inc.durationMinutes}m`,
        refId: inc.id,
        metadata: {
          durationMinutes: inc.durationMinutes,
        },
      });
    }
  }

  // 5. Bucket crash events & detect crash-rate anomaly spikes
  const alignedStart = Math.floor(windowStartMs / bucketMs) * bucketMs;
  const alignedEnd = Math.floor(nowMs / bucketMs) * bucketMs;
  const bucketMap = new Map<
    number,
    {
      crashCount: number;
      lostRevenueCents: number;
      affectedUsers: number;
      topError: {
        id: string;
        errorName: string;
        message: string;
        routePath?: string | null;
        commitSha?: string | null;
        version?: string | null;
        isRegression?: boolean | null;
        timestamp: string;
      } | null;
      streams: Record<TimelineStreamKind, number>;
    }
  >();

  for (let t = alignedStart; t <= alignedEnd; t += bucketMs) {
    bucketMap.set(t, {
      crashCount: 0,
      lostRevenueCents: 0,
      affectedUsers: 0,
      topError: null,
      streams: emptyStreamCounts(),
    });
  }

  for (const err of input.errorEvents ?? []) {
    const ms = parseTimeMs(err.createdAt);
    if (!inWindow(ms)) continue;
    const key = Math.floor(ms / bucketMs) * bucketMs;
    const bucket = bucketMap.get(key);
    if (!bucket) continue;

    bucket.crashCount += 1;
    const impact = computeBusinessImpact({
      routePath: err.routePath,
      message: err.message,
      affectedUsersCount: err.affectedUsersCount ?? 1,
      environment: err.environment,
    });
    const lostCents =
      typeof err.estimatedLostRevenueCents === "number" && err.estimatedLostRevenueCents > 0
        ? err.estimatedLostRevenueCents
        : impact.estimatedLostRevenueCents;
    bucket.lostRevenueCents += lostCents;
    bucket.affectedUsers += err.affectedUsersCount ?? 1;

    if (!bucket.topError || err.isRegression) {
      bucket.topError = {
        id: err.id,
        errorName: err.errorName,
        message: err.message,
        routePath: err.routePath,
        commitSha: err.commitSha,
        version: err.version,
        isRegression: err.isRegression,
        timestamp: new Date(ms).toISOString(),
      };
    }
  }

  const nonZeroCounts = [...bucketMap.values()]
    .map((b) => b.crashCount)
    .filter((c) => c > 0)
    .sort((a, b) => a - b);
  const medianBaseline =
    nonZeroCounts.length > 0 ? nonZeroCounts[Math.floor(nonZeroCounts.length / 2)] : 0;

  let totalLostRevenueCents = 0;
  for (const [bucketStartMs, bucket] of bucketMap.entries()) {
    if (bucket.crashCount === 0 || !bucket.topError) continue;
    const baseline = Math.max(1, medianBaseline);
    const multiplier = Number((bucket.crashCount / baseline).toFixed(1));
    const isAnomaly =
      Boolean(bucket.topError.isRegression) ||
      (bucket.crashCount >= 3 && multiplier >= 2) ||
      bucket.lostRevenueCents >= 10_000;

    if (!isAnomaly && bucket.crashCount < 2) continue;

    totalLostRevenueCents += bucket.lostRevenueCents;
    const funnel = classifyFunnelStep(bucket.topError.routePath, bucket.topError.message);

    events.push({
      id: `crash_spike_${bucketStartMs}_${bucket.topError.id}`,
      stream: "crash_anomaly",
      severity: isAnomaly && (multiplier >= 3 || bucket.lostRevenueCents >= 25_000) ? "critical" : "warning",
      timestamp: bucket.topError.timestamp,
      title: `${isAnomaly ? "Crash spike" : "Crash cluster"}: ${bucket.topError.errorName} (${bucket.crashCount}x)`,
      summary: `${bucket.affectedUsers} user(s) affected on ${funnel.funnelStepLabel}${bucket.lostRevenueCents > 0 ? ` · ~$${Math.round(bucket.lostRevenueCents / 100)} revenue impact` : ""}`,
      refId: bucket.topError.id,
      metadata: {
        crashCount: bucket.crashCount,
        spikeMultiplier: multiplier,
        lostRevenueCents: bucket.lostRevenueCents,
        affectedUsers: bucket.affectedUsers,
        suspectCommitSha: bucket.topError.commitSha ?? null,
        version: bucket.topError.version ?? null,
        funnelStep: funnel.funnelStepLabel,
      },
    });
  }

  // Fold all timeline events into time buckets
  for (const ev of events) {
    const ms = parseTimeMs(ev.timestamp);
    const key = Math.floor(ms / bucketMs) * bucketMs;
    const bucket = bucketMap.get(key);
    if (bucket) {
      bucket.streams[ev.stream] += 1;
    }
  }

  const buckets: TimelineBucket[] = [...bucketMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([startMs, b]) => {
      const totalBucketEvents = Object.values(b.streams).reduce((acc, v) => acc + v, 0);
      return {
        bucketStart: new Date(startMs).toISOString(),
        label: formatBucketLabel(startMs, windowHours),
        crashCount: b.crashCount,
        eventsCount: totalBucketEvents,
        anomaly: b.streams.crash_anomaly > 0 || b.streams.uptime_transition > 0,
        streams: b.streams,
      };
    });

  // Sort chronological descending for incident stream list
  events.sort((a, b) => parseTimeMs(b.timestamp) - parseTimeMs(a.timestamp));
  const cappedEvents = events.slice(0, 200);

  // Correlate each crash/uptime anomaly with candidate root causes up to 6h prior
  const correlations: TimelineCorrelation[] = [];
  const causeStreams = new Set<TimelineStreamKind>(["git_commit", "package_release", "feature_flag"]);
  const effectEvents = cappedEvents.filter(
    (e) => e.stream === "crash_anomaly" || (e.stream === "uptime_transition" && e.severity !== "info")
  );
  const causeEvents = cappedEvents.filter((e) => causeStreams.has(e.stream));

  for (const effect of effectEvents) {
    const effectMs = parseTimeMs(effect.timestamp);
    const suspectSha = effect.metadata.suspectCommitSha;

    let bestCause: { cause: UnifiedTimelineEvent; leadMinutes: number; confidence: "high" | "medium" } | null = null;
    for (const cause of causeEvents) {
      const causeMs = parseTimeMs(cause.timestamp);
      const diffMs = effectMs - causeMs;
      if (diffMs < -15 * 60_000 || diffMs > 6 * 3_600_000) continue;
      const leadMinutes = Math.max(0, Math.round(diffMs / 60_000));
      const exactShaMatch = Boolean(suspectSha && cause.metadata.commitSha && cause.metadata.commitSha === suspectSha);
      const confidence: "high" | "medium" = exactShaMatch || leadMinutes <= 45 ? "high" : "medium";
      if (!bestCause || (confidence === "high" && bestCause.confidence !== "high") || leadMinutes < bestCause.leadMinutes) {
        bestCause = { cause, leadMinutes, confidence };
      }
    }

    if (bestCause) {
      correlations.push({
        id: `corr_${bestCause.cause.id}_${effect.id}`,
        effectEventId: effect.id,
        effectTitle: effect.title,
        effectStream: effect.stream,
        causeEventId: bestCause.cause.id,
        causeTitle: bestCause.cause.title,
        causeStream: bestCause.cause.stream,
        leadMinutes: bestCause.leadMinutes,
        confidence: bestCause.confidence,
      });
    }
  }

  const countsByStream = emptyStreamCounts();
  for (const ev of cappedEvents) {
    countsByStream[ev.stream] += 1;
  }

  return {
    windowHours,
    bucketMinutes,
    generatedAt: new Date(nowMs).toISOString(),
    events: cappedEvents,
    buckets,
    correlations,
    summary: {
      totalEvents: cappedEvents.length,
      anomaliesDetected: countsByStream.crash_anomaly + countsByStream.uptime_transition,
      correlationsFound: correlations.length,
      lostRevenueCents: totalLostRevenueCents,
      countsByStream,
    },
  };
}

/**
 * Deterministic demo timeline showcasing all 5 correlated telemetry streams.
 */
export function buildDemoIncidentTimeline(windowHours = 72, nowMs = Date.now()): UnifiedIncidentTimeline {
  const iso = (minutesAgo: number) => new Date(nowMs - minutesAgo * 60_000).toISOString();

  return buildUnifiedIncidentTimeline({
    windowHours,
    nowMs,
    deployments: [
      {
        id: "dep_demo_241",
        version: "v2.4.1",
        commitSha: "9f3c1a2e7b44",
        branch: "main",
        deployer: "divyanshujethi",
        status: "success",
        changelogSummary: "feat(checkout): enable optimistic Dodo webhook pre-hydration",
        deployedAt: iso(195),
      },
      {
        id: "dep_demo_240",
        version: "v2.4.0",
        commitSha: "4c8e210ab911",
        branch: "main",
        deployer: "ritual-bot",
        status: "success",
        changelogSummary: "perf(ingest): stream edge envelope batching",
        deployedAt: iso(1440),
      },
    ],
    packageSnapshots: [
      {
        source: "npm",
        packageName: "@ritualdev-lab/devpulse",
        version: "1.0.3",
        snapshotDate: iso(360).slice(0, 10),
        downloadsDay: 4820,
        downloadsTotal: 112400,
        fetchedAt: iso(360),
      },
      {
        source: "pypi",
        packageName: "devpulse-sdk",
        version: "0.4.2",
        snapshotDate: iso(980).slice(0, 10),
        downloadsDay: 1940,
        downloadsTotal: 38900,
        fetchedAt: iso(980),
      },
    ],
    featureFlags: [
      {
        id: "flag_demo_checkout",
        key: "fast-checkout-hydration",
        isEnabled: false,
        rolloutPercent: 0,
        status: "rolled_back",
        rollbackReason: "Auto-paused after crash rate reached 6.2% on /checkout",
        rolledBackAt: iso(110),
        updatedAt: iso(110),
        createdAt: iso(220),
      },
      {
        id: "flag_demo_edge_cache",
        key: "edge-cache-v2",
        isEnabled: true,
        rolloutPercent: 50,
        status: "active",
        updatedAt: iso(620),
        createdAt: iso(1800),
      },
    ],
    uptimeIncidents: [
      {
        id: "up_demo_1",
        title: "EU-Central Checkout API latency spike",
        severity: "major",
        status: "resolved",
        durationMinutes: 14,
        impactSummary: "p95 climbed to 2,400ms after v2.4.1 before auto-rollback",
        startedAt: iso(150),
        resolvedAt: iso(136),
      },
    ],
    errorEvents: [
      ...Array.from({ length: 5 }, (_, idx) => ({
        id: `err_demo_spike_${idx}`,
        errorName: "TypeError",
        message: "Cannot read properties of undefined (reading 'paymentIntentId') in /checkout",
        runtime: "browser",
        version: "v2.4.1",
        environment: "production",
        commitSha: "9f3c1a2e7b44",
        routePath: "/checkout",
        affectedUsersCount: 24,
        estimatedLostRevenueCents: 31000,
        isRegression: idx === 0,
        createdAt: iso(165 - idx * 3),
      })),
      {
        id: "err_demo_base_1",
        errorName: "NetworkTimeoutError",
        message: "Upstream timeout fetching /api/v1/projects",
        runtime: "node",
        version: "v2.4.0",
        environment: "production",
        commitSha: "4c8e210ab911",
        routePath: "/dashboard",
        affectedUsersCount: 2,
        estimatedLostRevenueCents: 0,
        isRegression: false,
        createdAt: iso(900),
      },
    ],
  });
}
