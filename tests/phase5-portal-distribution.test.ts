import test from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@libsql/client";

import {
  buildPortalDistribution,
  loadPortalDistribution,
  PORTAL_TOP_VERSIONS,
  type PortalVersionTotalRow,
} from "../src/lib/distribution/portal-stats";
import { buildReadmeBadges } from "../src/lib/distribution/readme-badges";
import { initDb } from "../src/db/setup";
import { ensurePhase4Schema } from "../src/db/ensure-phase4-schema";

const NOW = Date.parse("2024-05-10T12:00:00Z");

function version(partial: Partial<PortalVersionTotalRow> & Pick<PortalVersionTotalRow, "version">): PortalVersionTotalRow {
  return {
    source: "crates",
    packageName: "devpulse-core",
    snapshotDate: "2024-05-09",
    downloadsTotal: 0,
    ...partial,
  };
}

test("buildPortalDistribution groups by source and package and sorts by total", () => {
  const result = buildPortalDistribution({
    versions: [
      version({ version: "1.0.0", downloadsTotal: 40 }),
      version({ version: "1.1.0", downloadsTotal: 60, snapshotDate: "2024-05-10" }),
      version({ source: "rubygems", packageName: "devpulse", version: "2.0.0", downloadsTotal: 500 }),
    ],
    windows: [{ source: "crates", packageName: "devpulse-core", downloadsLast30: 12 }],
  });

  assert.equal(result.sources.length, 2);
  assert.equal(result.sources[0].source, "rubygems");
  assert.equal(result.sources[0].last30Days, null);

  const crates = result.sources[1];
  assert.equal(crates.source, "crates");
  assert.equal(crates.totalDownloads, 100);
  assert.equal(crates.last30Days, 12);
  assert.equal(crates.versionCount, 2);
  assert.equal(crates.asOf, "2024-05-10");
  assert.deepEqual(crates.topVersions, [
    { version: "1.1.0", downloadsTotal: 60 },
    { version: "1.0.0", downloadsTotal: 40 },
  ]);
  assert.deepEqual(result.caveats.length, 2);
});

test("buildPortalDistribution caps the version list", () => {
  const versions = Array.from({ length: PORTAL_TOP_VERSIONS + 5 }, (_, i) =>
    version({ version: `0.${i}.0`, downloadsTotal: i })
  );
  const [only] = buildPortalDistribution({ versions, windows: [] }).sources;
  assert.equal(only.versionCount, PORTAL_TOP_VERSIONS + 5);
  assert.equal(only.topVersions.length, PORTAL_TOP_VERSIONS);
  assert.equal(only.topVersions[0].downloadsTotal, PORTAL_TOP_VERSIONS + 4);
});

test("buildReadmeBadges builds encoded markdown snippets from the app origin", () => {
  const badges = buildReadmeBadges("https://devpulse.example/", "my app/v2");
  assert.equal(badges.length, 4);
  const downloads = badges.find((b) => b.type === "downloads");
  assert.ok(downloads);
  assert.equal(downloads.imageUrl, "https://devpulse.example/api/badge/downloads/my%20app%2Fv2.svg");
  assert.equal(
    downloads.markdown,
    "![DevPulse Downloads](https://devpulse.example/api/badge/downloads/my%20app%2Fv2.svg)"
  );
});

// Uses the real migration path so the loader reads the same table the refresh path writes.
async function seededClient() {
  const client = createClient({ url: ":memory:" });
  await initDb(client as never);
  await ensurePhase4Schema(client as never);
  await client.execute("INSERT INTO users (id, github_username) VALUES ('u_a', 'a')");
  await client.execute(
    "INSERT INTO projects (id, user_id, name, slug, telemetry_api_key) VALUES ('prj_a', 'u_a', 'A', 'a', 'key_a')"
  );
  await client.execute(
    "INSERT INTO projects (id, user_id, name, slug, telemetry_api_key) VALUES ('prj_b', 'u_a', 'B', 'b', 'key_b')"
  );
  const insert = (projectId: string, pkg: string, v: string, date: string, total: number | null, day: number | null) =>
    client.execute({
      sql: `INSERT INTO package_version_snapshots (project_id, source, package_name, version, snapshot_date, downloads_total, downloads_day)
            VALUES (?, 'crates', ?, ?, ?, ?, ?)`,
      args: [projectId, pkg, v, date, total, day],
    });
  // Latest total wins per version; older snapshot rows are ignored for the total.
  await insert("prj_a", "devpulse-core", "1.0.0", "2024-05-08", 80, 4);
  await insert("prj_a", "devpulse-core", "1.0.0", "2024-05-09", 100, 20);
  await insert("prj_a", "devpulse-core", "1.1.0", "2024-05-10", 30, null);
  // Day rows older than the 30-day window are excluded from last30Days.
  await insert("prj_a", "devpulse-core", "0.9.0", "2024-03-01", 10, 999);
  // Another project's rows never leak in.
  await insert("prj_b", "other", "9.9.9", "2024-05-09", 5000, 5000);
  return client;
}

test("loadPortalDistribution returns latest totals and a 30-day window per project", async () => {
  const client = await seededClient();
  const result = await loadPortalDistribution(client as never, "prj_a", NOW);
  assert.ok(result);
  assert.equal(result.sources.length, 1);

  const crates = result.sources[0];
  assert.equal(crates.packageName, "devpulse-core");
  assert.equal(crates.totalDownloads, 100 + 30 + 10);
  assert.equal(crates.versionCount, 3);
  assert.equal(crates.asOf, "2024-05-10");
  assert.equal(crates.last30Days, 4 + 20);
  assert.equal(crates.topVersions[0].version, "1.0.0");
});

test("loadPortalDistribution returns an empty section for a project with no snapshots", async () => {
  const client = await seededClient();
  const result = await loadPortalDistribution(client as never, "prj_empty_no_rows", NOW);
  assert.ok(result);
  assert.deepEqual(result.sources, []);
});

test("loadPortalDistribution returns null when the snapshot table is missing", async () => {
  const client = createClient({ url: ":memory:" });
  assert.equal(await loadPortalDistribution(client as never, "prj_a", NOW), null);
});
