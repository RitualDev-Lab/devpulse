import test from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@libsql/client";

import { buildCrateVersionDownloads } from "../src/lib/integrations/crates";
import { buildRubyGemVersionTotals } from "../src/lib/integrations/rubygems";
import { normalizeVersionKey, recordVersionCounts, shiftUtcDate } from "../src/lib/distribution/version-snapshots";
import { initDb } from "../src/db/setup";
import { ensurePhase4Schema } from "../src/db/ensure-phase4-schema";

// Uses the real migration path so the test covers the DDL that ships in ensure-phase4-schema.ts.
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

async function rows(client: ReturnType<typeof createClient>) {
  const result = await client.execute(
    "SELECT version, snapshot_date, downloads_total, downloads_day FROM package_version_snapshots ORDER BY version, snapshot_date"
  );
  return result.rows.map((r) => ({
    version: String(r.version),
    date: String(r.snapshot_date),
    total: r.downloads_total === null ? null : Number(r.downloads_total),
    day: r.downloads_day === null ? null : Number(r.downloads_day),
  }));
}

test("normalizeVersionKey strips a leading v and rejects empty input", () => {
  assert.equal(normalizeVersionKey("v1.2.0"), "1.2.0");
  assert.equal(normalizeVersionKey("V2"), "2");
  assert.equal(normalizeVersionKey("  0.9.1 "), "0.9.1");
  assert.equal(normalizeVersionKey(""), null);
  assert.equal(normalizeVersionKey(undefined), null);
});

test("shiftUtcDate moves whole UTC days across month boundaries", () => {
  assert.equal(shiftUtcDate("2024-03-01", -1), "2024-02-29");
  assert.equal(shiftUtcDate("2024-01-01", -30), "2023-12-02");
});

test("buildCrateVersionDownloads maps version ids to numbers and sums daily rows", () => {
  const versions = {
    versions: [
      { id: 11, num: "1.0.0", downloads: 500 },
      { id: 12, num: "1.1.0", downloads: 200 },
      { id: 13, num: "not-counted" },
    ],
  };
  const downloads = {
    version_downloads: [
      { version: 11, downloads: 30, date: "2024-05-01" },
      { version: 11, downloads: 12, date: "2024-05-01" },
      { version: 12, downloads: 7, date: "2024-05-02" },
      { version: 99, downloads: 5, date: "2024-05-02" },
      { version: 11, downloads: 4, date: "05/03/2024" },
    ],
  };
  const out = buildCrateVersionDownloads(versions, downloads);
  assert.deepEqual(
    out.totals.map((t) => [t.version, t.downloads]),
    [
      ["1.0.0", 500],
      ["1.1.0", 200],
    ]
  );
  assert.deepEqual(out.daily, [
    { version: "1.0.0", date: "2024-05-01", downloads: 42 },
    { version: "1.1.0", date: "2024-05-02", downloads: 7 },
  ]);
});

test("buildCrateVersionDownloads tolerates malformed payloads", () => {
  assert.deepEqual(buildCrateVersionDownloads(null, undefined), { totals: [], daily: [] });
});

test("buildRubyGemVersionTotals maps number and downloads_count and drops bad entries", () => {
  const json = [
    { number: "2.0.0", downloads_count: 1200, created_at: "2024-01-01T00:00:00Z" },
    { number: "v1.9.0", downloads_count: 40 },
    { number: "", downloads_count: 5 },
    { number: "1.8.0", downloads_count: -3 },
    { number: "1.7.0" },
  ];
  assert.deepEqual(buildRubyGemVersionTotals(json), [
    { version: "2.0.0", downloads: 1200 },
    { version: "1.9.0", downloads: 40 },
  ]);
  assert.deepEqual(buildRubyGemVersionTotals({ error: "not found" }), []);
});

test("recordVersionCounts writes totals and is idempotent on re-run", async () => {
  const client = await freshClient();
  const input = {
    projectId: "prj_a",
    source: "rubygems" as const,
    packageName: "devpulse",
    asOfDate: "2024-05-10",
    totals: [
      { version: "1.0.0", downloads: 100 },
      { version: "v1.1.0", downloads: 40 },
    ],
    nowIso: "2024-05-10T00:00:00.000Z",
  };
  assert.equal(await recordVersionCounts(client, input), 2);
  assert.equal(await recordVersionCounts(client, { ...input, totals: [{ version: "1.0.0", downloads: 130 }] }), 1);
  assert.deepEqual(await rows(client), [
    { version: "1.0.0", date: "2024-05-10", total: 130, day: null },
    { version: "1.1.0", date: "2024-05-10", total: 40, day: null },
  ]);
});

test("recordVersionCounts derives downloads_day from the prior total when asked", async () => {
  const client = await freshClient();
  const base = { projectId: "prj_a", source: "github" as const, packageName: "acme/tool", derivesDaily: true };
  await recordVersionCounts(client, { ...base, asOfDate: "2024-05-01", totals: [{ version: "1.0.0", downloads: 100 }] });
  await recordVersionCounts(client, { ...base, asOfDate: "2024-05-02", totals: [{ version: "1.0.0", downloads: 135 }] });
  // A counter reset must never produce a negative day.
  await recordVersionCounts(client, { ...base, asOfDate: "2024-05-03", totals: [{ version: "1.0.0", downloads: 10 }] });
  assert.deepEqual(await rows(client), [
    { version: "1.0.0", date: "2024-05-01", total: 100, day: null },
    { version: "1.0.0", date: "2024-05-02", total: 135, day: 35 },
    { version: "1.0.0", date: "2024-05-03", total: 10, day: 0 },
  ]);
});

test("recordVersionCounts stores registry daily rows without touching totals", async () => {
  const client = await freshClient();
  const base = { projectId: "prj_a", source: "crates" as const, packageName: "devpulse-core", asOfDate: "2024-05-10" };
  await recordVersionCounts(client, { ...base, totals: [{ version: "0.3.0", downloads: 900 }] });
  await recordVersionCounts(client, {
    ...base,
    asOfDate: "2024-05-10",
    daily: [
      { version: "0.3.0", date: "2024-05-09", downloads: 12 },
      { version: "0.3.0", date: "not-a-date", downloads: 3 },
    ],
  });
  assert.deepEqual(await rows(client), [
    { version: "0.3.0", date: "2024-05-09", total: null, day: 12 },
    { version: "0.3.0", date: "2024-05-10", total: 900, day: null },
  ]);
});

test("recordVersionCounts rejects an invalid asOfDate and skips empty package names", async () => {
  const client = await freshClient();
  await assert.rejects(
    recordVersionCounts(client, { projectId: "prj_a", source: "github", packageName: "x", asOfDate: "10-05-2024" }),
    /Invalid asOfDate/
  );
  assert.equal(
    await recordVersionCounts(client, {
      projectId: "prj_a",
      source: "github",
      packageName: "   ",
      asOfDate: "2024-05-10",
      totals: [{ version: "1.0.0", downloads: 1 }],
    }),
    0
  );
});

test("buildGitHubReleaseTotals sums asset downloads per release and skips drafts", async () => {
  const { buildGitHubReleaseTotals } = await import("../src/lib/integrations/github-release-assets");
  const totals = buildGitHubReleaseTotals([
    { tag_name: "v1.2.0", draft: false, assets: [{ download_count: 10 }, { download_count: 5 }] },
    { tag_name: "v1.3.0", draft: true, assets: [{ download_count: 99 }] },
    { tag_name: "v1.1.0", assets: [] },
    { tag_name: "v1.0.0", assets: [{ download_count: "x" }, { download_count: -4 }, { download_count: 2 }] },
    { assets: [{ download_count: 1 }] },
  ]);
  assert.deepEqual(totals, [
    { version: "1.2.0", downloads: 15 },
    { version: "1.1.0", downloads: 0 },
    { version: "1.0.0", downloads: 2 },
  ]);
  assert.deepEqual(buildGitHubReleaseTotals({ message: "Not Found" }), []);
});
