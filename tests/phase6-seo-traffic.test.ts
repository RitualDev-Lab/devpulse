import test from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@libsql/client";

import { initDb } from "../src/db/setup";
import { loadPageTraffic, normalizeTrafficPath } from "../src/lib/seo/audit/traffic";
import { runSiteAudit, type AuditIssue } from "../src/lib/seo/audit/engine";
import type { PageFetcher } from "../src/lib/seo/audit/fetcher";

const NOW = Date.UTC(2026, 0, 31, 12, 0, 0);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");

test("normalizeTrafficPath strips trailing slashes except on the root", () => {
  assert.equal(normalizeTrafficPath("/pricing/"), "/pricing");
  assert.equal(normalizeTrafficPath("/pricing"), "/pricing");
  assert.equal(normalizeTrafficPath("/"), "/");
  assert.equal(normalizeTrafficPath("pricing"), "/pricing");
});

test("loadPageTraffic counts 30-day pageviews for one project, merging trailing-slash variants", async () => {
  const client = createClient({ url: ":memory:" });
  await initDb(client as never);
  await client.execute(`INSERT INTO users (id, github_username) VALUES ('u_seo', 'seo')`);
  await client.execute(
    `INSERT INTO projects (id, user_id, name, slug, telemetry_api_key) VALUES ('prj_seo', 'u_seo', 'SEO', 'seo', 'key_seo')`
  );
  await client.execute(
    `INSERT INTO projects (id, user_id, name, slug, telemetry_api_key) VALUES ('prj_other', 'u_seo', 'O', 'o', 'key_o')`
  );

  const rows: Array<[string, string, string, number]> = [
    ["prj_seo", "/pricing/", "pageview", NOW - 2 * 86_400_000],
    ["prj_seo", "/pricing", "pageview", NOW - 3 * 86_400_000],
    ["prj_seo", "/pricing", "pageview", NOW - 40 * 86_400_000], // outside the window
    ["prj_seo", "/docs", "custom", NOW - 1 * 86_400_000], // not a pageview event
    ["prj_other", "/pricing", "pageview", NOW - 1 * 86_400_000], // other project
  ];
  for (const [index, [projectId, path, eventName, at]] of rows.entries()) {
    await client.execute({
      sql: `INSERT INTO pageviews (id, project_id, path, event_name, created_at) VALUES (?, ?, ?, ?, ?)`,
      args: [`pv_${index}`, projectId, path, eventName, iso(at)],
    });
  }

  const traffic = await loadPageTraffic(client as never, "prj_seo", 30, NOW);
  assert.deepEqual([...traffic.entries()], [["/pricing", 2]]);
});

test("loadPageTraffic adds batch-API pageviews once and skips beacon hits already in pageviews", async () => {
  const client = createClient({ url: ":memory:" });
  await initDb(client as never);
  await client.execute(`INSERT INTO users (id, github_username) VALUES ('u_seo2', 'seo2')`);
  await client.execute(
    `INSERT INTO projects (id, user_id, name, slug, telemetry_api_key) VALUES ('prj_seo2', 'u_seo2', 'SEO', 'seo2', 'key_seo2')`
  );
  // Beacon hit: same id in pageviews and unified_events, must count once.
  await client.execute({
    sql: `INSERT INTO pageviews (id, project_id, path, event_name, created_at) VALUES ('pv_beacon', 'prj_seo2', '/docs', 'pageview', ?)`,
    args: [iso(NOW - 86_400_000)],
  });
  await client.execute({
    sql: `INSERT INTO unified_events (id, project_id, kind, name, occurred_at, path) VALUES ('pv_beacon', 'prj_seo2', 'pageview', 'pageview', ?, '/docs')`,
    args: [iso(NOW - 86_400_000)],
  });
  // Batch-API pageview: unified_events only.
  await client.execute({
    sql: `INSERT INTO unified_events (id, project_id, kind, name, occurred_at, path) VALUES ('ev_batch', 'prj_seo2', 'pageview', 'pageview', ?, '/docs/')`,
    args: [iso(NOW - 86_400_000)],
  });
  // Custom metric and out-of-window rows must not count.
  await client.execute({
    sql: `INSERT INTO unified_events (id, project_id, kind, name, occurred_at, path) VALUES ('ev_custom', 'prj_seo2', 'custom', 'x', ?, '/docs')`,
    args: [iso(NOW - 86_400_000)],
  });
  await client.execute({
    sql: `INSERT INTO unified_events (id, project_id, kind, name, occurred_at, path) VALUES ('ev_old', 'prj_seo2', 'pageview', 'pageview', ?, '/docs')`,
    args: [iso(NOW - 40 * 86_400_000)],
  });

  const traffic = await loadPageTraffic(client as never, "prj_seo2", 30, NOW);
  assert.deepEqual([...traffic.entries()], [["/docs", 2]]);
});

test("runSiteAudit weights a fix by the traffic of the affected page", async () => {
  const routes: Record<string, { status: number; body?: string }> = {
    "/": {
      status: 200,
      body: `<!doctype html><html lang="en"><head><title>Home</title><meta name="description" content="d">` +
        `<link rel="canonical" href="/"></head><body><a href="/about">about</a></body></html>`,
    },
    "/about": { status: 200, body: `<html lang="en"><head></head><body>no title</body></html>` },
  };
  const fetchPage: PageFetcher = async (url) => {
    const route = routes[new URL(url).pathname] ?? { status: 404 };
    if (route.status !== 200) return { ok: false, error: `HTTP ${route.status}` };
    return { ok: true, status: 200, contentType: "text/html", body: route.body ?? "", finalUrl: url };
  };
  const traffic = new Map([["/about", 7]]);
  const report = await runSiteAudit({ startUrl: "https://site.test/", fetchPage, trafficByPath: traffic });
  const titleIssues = report.issues.filter((issue: AuditIssue) => issue.code === "missing_title");
  assert.equal(titleIssues.length, 1);
  assert.equal(titleIssues[0].views, 7);
  const row = report.fixList.find((item) => item.code === "missing_title");
  assert.equal(row?.affectedViews, 7);
});
