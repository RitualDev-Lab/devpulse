import test from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@libsql/client";

import { initDb } from "../src/db/setup";
import {
  claimSeoAuditRun,
  createSeoAuditRun,
  ensureSeoAuditSchema,
  executeSeoAuditRun,
  getSeoAuditRun,
  listSeoAuditRuns,
  readSeoAuditRun,
  SEO_AUDIT_FAILURE_MESSAGE,
  SEO_AUDIT_STALE_MS,
} from "../src/lib/seo/audit/runs";
import type { PageFetcher } from "../src/lib/seo/audit/fetcher";

const NOW = Date.UTC(2026, 0, 31, 12, 0, 0);

const homeOnly: PageFetcher = async (url) => {
  if (url === "https://example.com/") {
    return {
      ok: true,
      status: 200,
      contentType: "text/html",
      body: "<html><head><title>Home</title></head><body><h1>Hi</h1></body></html>",
      finalUrl: url,
    };
  }
  return { ok: false, error: "not found" };
};

async function setup(prefix: string) {
  const client = createClient({ url: ":memory:" });
  await initDb(client as never);
  await client.execute(`INSERT INTO users (id, github_username) VALUES ('u_${prefix}', '${prefix}')`);
  for (const id of [`prj_${prefix}`, `prj_${prefix}_other`]) {
    await client.execute(
      `INSERT INTO projects (id, user_id, name, slug, telemetry_api_key) VALUES ('${id}', 'u_${prefix}', '${id}', '${id}', 'key_${id}')`
    );
  }
  return client;
}

test("createSeoAuditRun stores a queued run and ensureSeoAuditSchema is idempotent", async () => {
  const client = await setup("runs1");
  await ensureSeoAuditSchema(client as never);
  await ensureSeoAuditSchema(client as never);

  const run = await createSeoAuditRun(client as never, {
    id: "sar_1",
    projectId: "prj_runs1",
    startUrl: "https://example.com/",
    maxPages: 10,
    requestedBy: "u_runs1",
    now: NOW,
  });
  assert.equal(run.status, "queued");
  assert.equal(run.createdAt, "2026-01-31 12:00:00");

  const stored = await readSeoAuditRun(client as never, "sar_1");
  assert.equal(stored?.status, "queued");
  assert.equal(stored?.maxPages, 10);
  assert.equal(stored?.requestedBy, "u_runs1");
});

test("claimSeoAuditRun succeeds once and refuses a fresh claim held by another worker", async () => {
  const client = await setup("runs2");
  await createSeoAuditRun(client as never, {
    id: "sar_2",
    projectId: "prj_runs2",
    startUrl: "https://example.com/",
    maxPages: 5,
    requestedBy: null,
    now: NOW,
  });

  assert.equal(await claimSeoAuditRun(client as never, "sar_2", NOW), true);
  assert.equal(await claimSeoAuditRun(client as never, "sar_2", NOW + 1000), false);
  // A claim left behind by a crashed worker can be taken over once it is stale.
  assert.equal(await claimSeoAuditRun(client as never, "sar_2", NOW + SEO_AUDIT_STALE_MS + 1000), true);
});

test("executeSeoAuditRun stores the report and skips runs that are already finished", async () => {
  const client = await setup("runs3");
  await createSeoAuditRun(client as never, {
    id: "sar_3",
    projectId: "prj_runs3",
    startUrl: "https://example.com/",
    maxPages: 5,
    requestedBy: null,
    now: NOW,
  });

  assert.equal(await executeSeoAuditRun(client as never, "sar_3", homeOnly, NOW), "done");
  assert.equal(await executeSeoAuditRun(client as never, "sar_3", homeOnly, NOW), "skipped");

  const run = await getSeoAuditRun(client as never, "sar_3", "prj_runs3");
  assert.equal(run?.status, "done");
  assert.equal(run?.error, null);
  assert.ok(run?.report);
  assert.equal(run?.report.pagesChecked, 1);
  assert.equal(run?.report.startUrl, "https://example.com/");
});

test("executeSeoAuditRun marks the run failed with a generic message when the crawl throws", async () => {
  const client = await setup("runs4");
  await createSeoAuditRun(client as never, {
    id: "sar_4",
    projectId: "prj_runs4",
    startUrl: "https://example.com/",
    maxPages: 5,
    requestedBy: null,
    now: NOW,
  });
  // Breaking the traffic read makes the run throw inside the crawl.
  await client.execute(`DROP TABLE pageviews`);

  const originalError = console.error;
  console.error = () => {};
  try {
    assert.equal(await executeSeoAuditRun(client as never, "sar_4", homeOnly, NOW), "failed");
  } finally {
    console.error = originalError;
  }

  const run = await getSeoAuditRun(client as never, "sar_4", "prj_runs4");
  assert.equal(run?.status, "failed");
  assert.equal(run?.error, SEO_AUDIT_FAILURE_MESSAGE);
  assert.equal(run?.report, null);
});

test("getSeoAuditRun and listSeoAuditRuns never cross projects", async () => {
  const client = await setup("runs5");
  await createSeoAuditRun(client as never, {
    id: "sar_old",
    projectId: "prj_runs5",
    startUrl: "https://example.com/",
    maxPages: 5,
    requestedBy: null,
    now: NOW - 86_400_000,
  });
  await createSeoAuditRun(client as never, {
    id: "sar_new",
    projectId: "prj_runs5",
    startUrl: "https://example.com/",
    maxPages: 5,
    requestedBy: null,
    now: NOW,
  });
  await createSeoAuditRun(client as never, {
    id: "sar_foreign",
    projectId: "prj_runs5_other",
    startUrl: "https://example.org/",
    maxPages: 5,
    requestedBy: null,
    now: NOW,
  });

  assert.equal(await getSeoAuditRun(client as never, "sar_foreign", "prj_runs5"), null);
  const runs = await listSeoAuditRuns(client as never, "prj_runs5");
  assert.deepEqual(
    runs.map((r) => r.id),
    ["sar_new", "sar_old"]
  );
  assert.equal(runs.every((r) => r.projectId === "prj_runs5"), true);
});
