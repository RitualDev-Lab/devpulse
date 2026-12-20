"use strict";

/**
 * Fetches read-only releases, alert rules, and daily stats from Sentry REST API
 * and transforms them into a DevPulse migration payload.
 */
async function buildSentryMigrationPayload({
  token,
  org,
  project,
  sentryHost = "https://sentry.io",
  fetchFn = globalThis.fetch,
}) {
  if (!token || !org || !project) {
    throw new Error("Sentry import requires --token, --org, and --project");
  }
  const base = sentryHost.replace(/\/+$/, "");
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
  };

  const getJson = async (url) => {
    const res = await fetchFn(url, { headers });
    if (!res.ok) {
      throw new Error(`Sentry API ${url} returned HTTP ${res.status}`);
    }
    return res.json();
  };

  const [releasesRaw, rulesRaw, statsRaw] = await Promise.all([
    getJson(`${base}/api/0/projects/${encodeURIComponent(org)}/${encodeURIComponent(project)}/releases/`).catch(() => []),
    getJson(`${base}/api/0/projects/${encodeURIComponent(org)}/${encodeURIComponent(project)}/rules/`).catch(() => []),
    getJson(`${base}/api/0/projects/${encodeURIComponent(org)}/${encodeURIComponent(project)}/stats/?stat=received`).catch(() => []),
  ]);

  const releases = (Array.isArray(releasesRaw) ? releasesRaw : []).slice(0, 50).map((r) => ({
    version: String(r.version || r.shortVersion || "1.0.0").slice(0, 100),
    commitSha: Array.isArray(r.commitMappings) && r.commitMappings[0]?.commitId
      ? String(r.commitMappings[0].commitId)
      : r.lastCommit?.id
        ? String(r.lastCommit.id)
        : null,
    releasedAt: String(r.dateReleased || r.dateCreated || new Date().toISOString()),
    source: "sentry_import",
  }));

  const alertRules = (Array.isArray(rulesRaw) ? rulesRaw : []).slice(0, 30).map((rule) => {
    const name = String(rule.name || "Imported Sentry Alert").slice(0, 100);
    const freqMin = Math.max(1, Math.min(1440, Number(rule.frequency || 10)));
    return {
      name,
      ruleType: "session_impact",
      thresholdPercent: 1.5,
      windowMinutes: freqMin,
      channels: ["slack"],
    };
  });

  const byDate = new Map();
  for (const pt of Array.isArray(statsRaw) ? statsRaw : []) {
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const tsMs = Number(pt[0]) * 1000;
    const count = Math.max(0, Math.round(Number(pt[1]) || 0));
    if (!Number.isFinite(tsMs) || tsMs <= 0) continue;
    const date = new Date(tsMs).toISOString().slice(0, 10);
    byDate.set(date, (byDate.get(date) || 0) + count);
  }
  const dailyBaselines = Array.from(byDate.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-90)
    .map(([date, value]) => ({
      date,
      source: "web",
      metricType: "views",
      value,
    }));

  return {
    provider: "sentry",
    sourceProject: `${org}/${project}`,
    releases,
    alertRules,
    featureFlags: [],
    dailyBaselines,
  };
}

/**
 * Fetches read-only feature flags, releases/annotations, and daily event trends from PostHog API
 * and transforms them into a DevPulse migration payload.
 */
async function buildPostHogMigrationPayload({
  token,
  projectId,
  posthogHost = "https://us.posthog.com",
  fetchFn = globalThis.fetch,
}) {
  if (!token || !projectId) {
    throw new Error("PostHog import requires --token and --project <posthog_project_id>");
  }
  const base = posthogHost.replace(/\/+$/, "");
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
  };

  const getJson = async (url) => {
    const res = await fetchFn(url, { headers });
    if (!res.ok) {
      throw new Error(`PostHog API ${url} returned HTTP ${res.status}`);
    }
    return res.json();
  };

  const [flagsResp, insightsResp, annotationsResp] = await Promise.all([
    getJson(`${base}/api/projects/${encodeURIComponent(projectId)}/feature_flags/?limit=100`).catch(() => ({ results: [] })),
    getJson(`${base}/api/projects/${encodeURIComponent(projectId)}/insights/?limit=20`).catch(() => ({ results: [] })),
    getJson(`${base}/api/projects/${encodeURIComponent(projectId)}/annotations/?limit=30`).catch(() => ({ results: [] })),
  ]);

  const rawFlags = Array.isArray(flagsResp?.results) ? flagsResp.results : Array.isArray(flagsResp) ? flagsResp : [];
  const featureFlags = rawFlags.slice(0, 100).map((f) => {
    const rollout =
      f.filters?.groups?.[0]?.rollout_percentage != null
        ? Number(f.filters.groups[0].rollout_percentage)
        : f.active
          ? 100
          : 0;
    const multivariates = Array.isArray(f.filters?.multivariate?.variants)
      ? f.filters.multivariate.variants.map((v) => ({
          name: String(v.key || "control"),
          weight: Number(v.rollout_percentage ?? 50),
        }))
      : [
          { name: "control", weight: 50 },
          { name: "treatment", weight: 50 },
        ];
    return {
      key: String(f.key || "").slice(0, 100),
      description: f.name ? String(f.name).slice(0, 240) : "Imported from PostHog",
      isEnabled: Boolean(f.active),
      rolloutPercent: Math.max(0, Math.min(100, Math.round(rollout))),
      variants: multivariates,
    };
  }).filter((f) => f.key.length > 0);

  const rawAnnotations = Array.isArray(annotationsResp?.results) ? annotationsResp.results : [];
  const releases = rawAnnotations.slice(0, 40).map((a, idx) => ({
    version: String(a.content || `posthog-release-${idx + 1}`).slice(0, 80),
    commitSha: null,
    releasedAt: String(a.date_marker || a.created_at || new Date().toISOString()),
    source: "posthog_import",
  }));

  const byDate = new Map();
  const rawInsights = Array.isArray(insightsResp?.results) ? insightsResp.results : [];
  for (const ins of rawInsights) {
    const series = Array.isArray(ins.result) ? ins.result : [];
    for (const s of series) {
      const days = Array.isArray(s.days) ? s.days : [];
      const data = Array.isArray(s.data) ? s.data : [];
      days.forEach((d, i) => {
        const cleanDate = String(d).slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
          byDate.set(cleanDate, (byDate.get(cleanDate) || 0) + Math.max(0, Math.round(Number(data[i]) || 0)));
        }
      });
    }
  }

  const dailyBaselines = Array.from(byDate.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-90)
    .map(([date, value]) => ({
      date,
      source: "web",
      metricType: "pageviews",
      value,
    }));

  return {
    provider: "posthog",
    sourceProject: String(projectId),
    releases,
    alertRules: [],
    featureFlags,
    dailyBaselines,
  };
}

async function pushMigrationPayloadToDevPulse({
  endpoint,
  apiKey,
  payload,
  dryRun = false,
  fetchFn = globalThis.fetch,
}) {
  if (dryRun) {
    return {
      dryRun: true,
      provider: payload.provider,
      imported: {
        releases: payload.releases.length,
        alertRules: payload.alertRules.length,
        featureFlags: payload.featureFlags.length,
        dailyBaselines: payload.dailyBaselines.length,
      },
      payload,
    };
  }

  if (!apiKey) {
    throw new Error("DEVPULSE_API_KEY (or --key) is required unless --dry-run is set");
  }

  const base = endpoint.replace(/\/+$/, "");
  const res = await fetchFn(`${base}/api/v1/projects/import`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(payload),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json.error || `DevPulse import endpoint returned HTTP ${res.status}`);
  }
  return json;
}

module.exports = {
  buildSentryMigrationPayload,
  buildPostHogMigrationPayload,
  pushMigrationPayloadToDevPulse,
};
