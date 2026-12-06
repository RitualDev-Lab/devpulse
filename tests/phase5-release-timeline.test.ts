import test from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@libsql/client";

import { buildReleaseTimeline, loadReleaseTimeline, type TimelineVersionRow } from "../src/lib/distribution/release-timeline";
import { initDb } from "../src/db/setup";
import { ensurePhase4Schema } from "../src/db/ensure-phase4-schema";

const NOW = Date.parse("2024-05-10T12:00:00Z");

function row(partial: Partial<TimelineVersionRow> & Pick<TimelineVersionRow, "version" | "date">): TimelineVersionRow {
  return { source: "github", packageName: "acme/tool", total: null, day: null, ...partial };
}

// Uses the real migration path so the timeline reads the same tables production writes.
async function freshClient() {
  const client = createClient({ url: ":memory:" });
  await initDb(client as never);
  await ensurePhase4Schema(client as never);
  await client.execute("INSERT INTO users (id, github_username) VALUES ('u_a', 'a')");
  await client.execute(
    "INSERT INTO projects (id, user_id, name, slug, telemetry_api_key) VALUES ('prj_a', 'u_a', 'A', 'a', 'key_a')"
  );
  return client;
}

test("buildReleaseTimeline computes per-day share against all tracked versions", () => {
  const timeline = buildReleaseTimeline({
    projectId: "prj_a",
    version: "1.2.0",
    releasedAt: "2024-05-01T10:00:00.000Z",
    windowDays: 2,
    startDate: "2024-05-01",
    endDate: "2024-05-03",
    rows: [
      row({ version: "1.2.0", date: "2024-05-01", total: 100, day: null }),
      row({ version: "1.2.0", date: "2024-05-02", total: 130, day: 30 }),
      row({ version: "1.1.0", date: "2024-05-02", total: 500, day: 70 }),
    ],
    crashesByDay: [],
    newIssues: 0,
    lifetimeCrashes: 0,
    lifetimeSessions: 0,
  });

  assert.equal(timeline.downloads.length, 1);
  const source = timeline.downloads[0];
  assert.equal(source.source, "github");
  assert.equal(source.packageName, "acme/tool");
  assert.equal(source.total, 130);
  assert.deepEqual(source.daily, [
    { date: "2024-05-01", downloads: null, share: null },
    { date: "2024-05-02", downloads: 30, share: 0.3 },
    { date: "2024-05-03", downloads: null, share: null },
  ]);
});

test("buildReleaseTimeline omits package sources that never tracked the version", () => {
  const timeline = buildReleaseTimeline({
    projectId: "prj_a",
    version: "1.2.0",
    releasedAt: "2024-05-01T10:00:00.000Z",
    windowDays: 1,
    startDate: "2024-05-01",
    endDate: "2024-05-02",
    rows: [
      row({ source: "rubygems", packageName: "tool", version: "1.1.0", date: "2024-05-01", total: 9, day: 2 }),
    ],
    crashesByDay: [],
    newIssues: 0,
    lifetimeCrashes: 0,
    lifetimeSessions: 0,
  });
  assert.deepEqual(timeline.downloads, []);
});

test("buildReleaseTimeline fills crash days with zero and computes lifetime crash-free rate", () => {
  const timeline = buildReleaseTimeline({
    projectId: "prj_a",
    version: "1.2.0",
    releasedAt: "2024-05-01T10:00:00.000Z",
    windowDays: 2,
    startDate: "2024-05-01",
    endDate: "2024-05-03",
    rows: [],
    crashesByDay: [{ date: "2024-05-02", count: 4 }],
    newIssues: 2,
    lifetimeCrashes: 25,
    lifetimeSessions: 1000,
  });
  assert.deepEqual(timeline.crashes.daily, [
    { date: "2024-05-01", count: 0 },
    { date: "2024-05-02", count: 4 },
    { date: "2024-05-03", count: 0 },
  ]);
  assert.equal(timeline.crashes.windowTotal, 4);
  assert.equal(timeline.crashes.newIssues, 2);
  assert.deepEqual(timeline.crashFree, { lifetimeSessions: 1000, lifetimeCrashes: 25, rate: 97.5 });
  assert.equal(timeline.caveats.length, 3);
});

test("buildReleaseTimeline reports a null crash-free rate without sessions and clamps when crashes exceed sessions", () => {
  const base = {
    projectId: "prj_a",
    version: "1.2.0",
    releasedAt: "2024-05-01T10:00:00.000Z",
    windowDays: 0,
    startDate: "2024-05-01",
    endDate: "2024-05-01",
    rows: [],
    crashesByDay: [],
    newIssues: 0,
  };
  assert.equal(buildReleaseTimeline({ ...base, lifetimeCrashes: 0, lifetimeSessions: 0 }).crashFree.rate, null);
  assert.equal(buildReleaseTimeline({ ...base, lifetimeCrashes: 7, lifetimeSessions: 3 }).crashFree.rate, 0);
});

test("loadReleaseTimeline joins snapshots, crashes, and sessions for one release", async () => {
  const client = await freshClient();
  await client.execute(
    "INSERT INTO project_releases (id, project_id, version, released_at, total_sessions, crash_count) VALUES ('rel_1', 'prj_a', 'v1.2.0', '2024-05-01 10:00:00', 1000, 0)"
  );
  await client.execute(
    "INSERT INTO package_version_snapshots (project_id, source, package_name, version, snapshot_date, downloads_total, downloads_day) VALUES ('prj_a', 'github', 'acme/tool', '1.2.0', '2024-05-02', 130, 30)"
  );
  await client.execute(
    "INSERT INTO package_version_snapshots (project_id, source, package_name, version, snapshot_date, downloads_total, downloads_day) VALUES ('prj_a', 'github', 'acme/tool', '1.1.0', '2024-05-02', 500, 70)"
  );
  await client.execute(
    "INSERT INTO error_events (id, project_id, error_name, message, version, created_at) VALUES ('err_1', 'prj_a', 'TypeError', 'boom', '1.2.0', '2024-05-02 08:00:00')"
  );
  await client.execute(
    "INSERT INTO error_events (id, project_id, error_name, message, version, created_at) VALUES ('err_2', 'prj_a', 'TypeError', 'boom', 'v1.2.0', '2024-05-03 09:00:00')"
  );
  await client.execute(
    "INSERT INTO error_events (id, project_id, error_name, message, version, created_at) VALUES ('err_3', 'prj_a', 'TypeError', 'other', '1.1.0', '2024-05-02 08:00:00')"
  );
  await client.execute(
    "INSERT INTO crash_issues (id, project_id, fingerprint, error_name, first_release, first_seen_at) VALUES ('iss_1', 'prj_a', 'fp_1', 'TypeError', '1.2.0', '2024-05-02 08:00:00')"
  );

  // The request uses the "v"-prefixed tag; stored rows mix both forms and must still match.
  const timeline = await loadReleaseTimeline(client as never, "prj_a", "v1.2.0", 7, NOW);
  assert.ok(timeline);
  assert.equal(timeline.version, "1.2.0");
  assert.equal(timeline.releasedAt, "2024-05-01T10:00:00.000Z");
  assert.equal(timeline.startDate, "2024-05-01");
  assert.equal(timeline.endDate, "2024-05-08");
  assert.equal(timeline.downloads.length, 1);
  assert.equal(timeline.downloads[0].total, 130);
  assert.equal(timeline.downloads[0].daily[1].share, 0.3);
  assert.equal(timeline.crashes.windowTotal, 2);
  assert.equal(timeline.crashes.lifetimeTotal, 2);
  assert.equal(timeline.crashes.newIssues, 1);
  assert.equal(timeline.crashFree.rate, 99.8);
});

test("loadReleaseTimeline returns null for an unknown release and ends the window at today", async () => {
  const client = await freshClient();
  assert.equal(await loadReleaseTimeline(client as never, "prj_a", "9.9.9", 7, NOW), null);
  assert.equal(await loadReleaseTimeline(client as never, "prj_a", "  ", 7, NOW), null);

  await client.execute(
    "INSERT INTO project_releases (id, project_id, version, released_at, total_sessions, crash_count) VALUES ('rel_2', 'prj_a', '2.0.0', '2024-05-09 10:00:00', 0, 0)"
  );
  const early = await loadReleaseTimeline(client as never, "prj_a", "2.0.0", 30, NOW);
  assert.ok(early);
  assert.equal(early.endDate, "2024-05-10");
  assert.equal(early.crashFree.rate, null);
});
