import test from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@libsql/client";
import { initDb } from "../src/db/setup";
import { parseSearchConsoleBacklinksCsv } from "../src/lib/seo/gsc/backlinks";
import {
  querySearchAnalytics,
  querySearchAnalyticsDaily,
  querySearchAnalyticsPages,
  type FetchLike,
} from "../src/lib/seo/gsc/google";
import { loadBacklinkSnapshot, saveBacklinkSnapshot } from "../src/lib/seo/gsc/store";

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

test("Search Analytics query returns aggregated query metrics and truncation metadata", async () => {
  let requestUrl = "";
  let requestBody: Record<string, unknown> = {};
  const fake: FetchLike = async (input, init) => {
    requestUrl = String(input);
    requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return jsonResponse({ rows: [{ keys: ["pricing"], clicks: 4, impressions: 12, ctr: 1 / 3, position: 2.5 }] });
  };
  const report = await querySearchAnalytics("token", "https://example.com/", { startDate: "2026-03-01", endDate: "2026-03-10" }, fake);
  assert.match(requestUrl, /searchAnalytics\/query$/);
  assert.deepEqual(requestBody.dimensions, ["query"]);
  assert.equal(report.rows[0].query, "pricing");
  assert.equal(report.rows[0].position, 2.5);
  assert.equal(report.truncated, false);

  const chartFake: FetchLike = async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as { dimensions: string[] };
    if (body.dimensions[0] === "date") {
      return jsonResponse({
        rows: [
          { keys: ["2026-03-03"], clicks: 5, impressions: 120, ctr: 0.04, position: 6.2 },
          { keys: ["2026-03-01"], clicks: 2, impressions: 40, ctr: 0.05, position: 8.4 },
        ],
      });
    }
    return jsonResponse({
      rows: [{ keys: ["https://example.com/docs"], clicks: 7, impressions: 160, ctr: 0.043, position: 7.0 }],
    });
  };
  const daily = await querySearchAnalyticsDaily("token", "https://example.com/", { startDate: "2026-03-01", endDate: "2026-03-10" }, chartFake);
  assert.deepEqual(daily.map((d) => d.date), ["2026-03-01", "2026-03-03"]);
  const pages = await querySearchAnalyticsPages("token", "https://example.com/", { startDate: "2026-03-01", endDate: "2026-03-10" }, chartFake);
  assert.equal(pages[0].page, "https://example.com/docs");
});

test("backlink CSV handles quoted fields, dedupes links, and rejects unsafe protocols", () => {
  const csv = 'Linking page,Target URL (if different),Anchor text\r\n"https://source.example/a?from=one\r\npart",https://site.example/pricing,"pricing, plans"\r\n"https://source.example/a?from=one\r\npart",https://site.example/pricing,"pricing, plans"\r\nfile:///etc/passwd,https://site.example/,bad';
  const result = parseSearchConsoleBacklinksCsv(csv, "2026-03-12T00:00:00.000Z");
  assert.equal(result.totalRows, 1);
  assert.equal(result.rows[0].anchorText, "pricing, plans");
  assert.equal(result.rows[0].sourceUrl, "https://source.example/a");
  assert.equal(result.rows[0].linkCount, null);
  const siteExport = parseSearchConsoleBacklinksCsv("Linking site,External links\nexample.com,5");
  assert.deepEqual(siteExport.rows[0], { sourceUrl: "https://example.com/", targetUrl: null, anchorText: null, linkCount: 5 });
  const topSitesExport = parseSearchConsoleBacklinksCsv("Top linking sites,Linking pages\nexample.org,7");
  assert.deepEqual(topSitesExport.rows[0], { sourceUrl: "https://example.org/", targetUrl: null, anchorText: null, linkCount: 7 });
  assert.throws(() => parseSearchConsoleBacklinksCsv("Domain,Links\nexample.com,2"), /Linking page or source URL/);
  assert.throws(() => parseSearchConsoleBacklinksCsv(`Linking page\n${"x".repeat(10_001)}`), /empty or malformed/);
});

test("backlink snapshot uses existing project snapshot storage", async () => {
  const client = createClient({ url: ":memory:" });
  try {
    await initDb(client as never);
    await client.execute(`INSERT INTO users (id, github_username) VALUES ('u_bl', 'bl')`);
    await client.execute(`INSERT INTO projects (id, user_id, name, slug, telemetry_api_key) VALUES ('prj_bl', 'u_bl', 'BL', 'bl', 'key_bl')`);
    const payload = parseSearchConsoleBacklinksCsv("Source URL,Target URL\nhttps://source.example/,https://site.example/", "2026-03-12T00:00:00.000Z");
    await saveBacklinkSnapshot(client as never, "prj_bl", payload);
    assert.deepEqual(await loadBacklinkSnapshot(client as never, "prj_bl"), payload);
  } finally {
    client.close();
  }
});
