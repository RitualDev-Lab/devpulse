import test from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@libsql/client";

import { validateUnifiedBatch, validateUnifiedEvent, MAX_BACKDATE_DAYS } from "../src/lib/events/contract";
import { countUnifiedEventsByKind, insertUnifiedEvents } from "../src/lib/events/store";
import { initDb } from "../src/db/setup";

const NOW = new Date("2025-06-01T12:00:00.000Z");
const ids = () => {
  let n = 0;
  return () => `evt_${++n}`;
};

test("valid error event is normalized, scrubbed and gets a generated id", () => {
  const result = validateUnifiedEvent(
    {
      kind: "error",
      name: "TypeError",
      path: "/checkout?token=secret#frag",
      release: "1.2.3",
      properties: { message: "boom" },
    },
    { now: NOW, newId: ids() }
  );
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.event.id, "evt_1");
  assert.equal(result.event.path, "/checkout", "query string and fragment are dropped");
  assert.equal(result.event.occurredAt, NOW.toISOString());
  assert.equal(result.event.amountMinor, null);
});

test("unknown fields are rejected, and IP or email fields get a privacy hint", () => {
  const ip = validateUnifiedEvent({ kind: "pageview", name: "view", ip: "203.0.113.5" }, { now: NOW });
  assert.equal(ip.ok, false);
  if (!ip.ok) assert.match(ip.error, /personal data is not accepted/);

  const plain = validateUnifiedEvent({ kind: "custom", name: "x", extra: 1 }, { now: NOW });
  assert.equal(plain.ok, false);
});

test("kind must be one of the supported kinds", () => {
  const result = validateUnifiedEvent({ kind: "click", name: "x" }, { now: NOW });
  assert.equal(result.ok, false);
});

test("revenue requires integer minor units and an ISO 4217 currency", () => {
  const ok = validateUnifiedEvent(
    { kind: "revenue", name: "purchase", amountMinor: 1999, currency: "USD" },
    { now: NOW }
  );
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.event.amountMinor, 1999);
    assert.equal(ok.event.currency, "USD");
  }

  assert.equal(validateUnifiedEvent({ kind: "revenue", name: "p", amountMinor: 19.99, currency: "USD" }, { now: NOW }).ok, false);
  assert.equal(validateUnifiedEvent({ kind: "revenue", name: "p", amountMinor: 100, currency: "usd" }, { now: NOW }).ok, false);
  assert.equal(validateUnifiedEvent({ kind: "revenue", name: "p", amountMinor: -1, currency: "USD" }, { now: NOW }).ok, false);
});

test("amount and currency are rejected on non-revenue events", () => {
  const result = validateUnifiedEvent({ kind: "download", name: "dmg", amountMinor: 5 }, { now: NOW });
  assert.equal(result.ok, false);
});

test("timestamps in the far future or too old are rejected", () => {
  const future = validateUnifiedEvent(
    { kind: "pageview", name: "v", occurredAt: "2030-01-01T00:00:00Z" },
    { now: NOW }
  );
  assert.equal(future.ok, false);

  const old = new Date(NOW.getTime() - (MAX_BACKDATE_DAYS + 1) * 86_400_000).toISOString();
  assert.equal(validateUnifiedEvent({ kind: "pageview", name: "v", occurredAt: old }, { now: NOW }).ok, false);
});

test("oversized properties and nested values are rejected", () => {
  assert.equal(
    validateUnifiedEvent({ kind: "custom", name: "x", properties: { nested: { a: 1 } } }, { now: NOW }).ok,
    false
  );
  const big: Record<string, string> = {};
  for (let i = 0; i < 25; i += 1) big[`k${i}`] = "v";
  assert.equal(validateUnifiedEvent({ kind: "custom", name: "x", properties: big }, { now: NOW }).ok, false);
});

test("sensitive property keys are redacted, other string values are scrubbed", () => {
  const result = validateUnifiedEvent(
    { kind: "custom", name: "x", properties: { token: "abc123", password: "hunter2", note: "ok" } },
    { now: NOW }
  );
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.event.properties.token, "[REDACTED]");
  assert.equal(result.event.properties.password, "[REDACTED]");
  assert.equal(result.event.properties.note, "ok");
});

test("batch validation keeps good items and reports bad ones by index", () => {
  const { accepted, rejected } = validateUnifiedBatch(
    [
      { kind: "pageview", name: "home", path: "/" },
      { kind: "bogus", name: "x" },
      { kind: "download", name: "installer" },
    ],
    { now: NOW, newId: ids() }
  );
  assert.equal(accepted.length, 2);
  assert.deepEqual(rejected.map((r) => r.index), [1]);
});

test("store writes a batch, is idempotent on id, and counts per kind", async () => {
  const client = createClient({ url: ":memory:" });
  await initDb(client as never);
  await client.execute(`INSERT INTO users (id, github_username) VALUES ('u_t', 'tester')`);
  await client.execute(
    `INSERT INTO projects (id, user_id, name, slug, telemetry_api_key) VALUES ('prj_t', 'u_t', 'T', 't', 'key_t')`
  );

  const events = validateUnifiedBatch(
    [
      { id: "evt_a", kind: "error", name: "E" },
      { id: "evt_b", kind: "pageview", name: "home", path: "/" },
      { id: "evt_c", kind: "revenue", name: "sale", amountMinor: 500, currency: "EUR" },
    ],
    { now: NOW }
  ).accepted;

  const written = await insertUnifiedEvents(client, "prj_t", events, NOW.toISOString());
  assert.equal(written, 3);
  await insertUnifiedEvents(client, "prj_t", events, NOW.toISOString());

  const counts = await countUnifiedEventsByKind(client, "prj_t", "2025-05-31T00:00:00.000Z");
  assert.deepEqual(counts, { error: 1, pageview: 1, download: 0, revenue: 1, custom: 0 });

  const row = await client.execute(`SELECT properties_json, amount_minor FROM unified_events WHERE id = 'evt_c'`);
  assert.equal(row.rows[0].properties_json, "{}");
  assert.equal(Number(row.rows[0].amount_minor), 500);
  client.close();
});

test("summary counts pageviews and visitors in the window, scoped per project", async () => {
  const { loadUnifiedSummary } = await import("../src/lib/events/store");
  const client = createClient({ url: ":memory:" });
  await initDb(client as never);
  await client.execute(`INSERT INTO users (id, github_username) VALUES ('u_s', 'summer')`);
  await client.execute(
    `INSERT INTO projects (id, user_id, name, slug, telemetry_api_key) VALUES ('prj_s', 'u_s', 'S', 's', 'key_s'), ('prj_o', 'u_s', 'O', 'o', 'key_o')`
  );

  const day = (iso: string) => iso;
  const batch = validateUnifiedBatch(
    [
      { id: "p1", kind: "pageview", name: "view", path: "/", visitorId: "aaaa", occurredAt: day("2025-05-30T10:00:00Z") },
      { id: "p2", kind: "pageview", name: "view", path: "/", visitorId: "aaaa", occurredAt: day("2025-05-31T10:00:00Z") },
      { id: "p3", kind: "pageview", name: "view", path: "/docs", visitorId: "bbbb", occurredAt: day("2025-05-31T11:00:00Z") },
      { id: "p4", kind: "pageview", name: "view", path: "/old", visitorId: "cccc", occurredAt: day("2025-04-01T10:00:00Z") },
      { id: "p5", kind: "pageview", name: "view", path: "/anon", occurredAt: day("2025-05-31T12:00:00Z") },
      { id: "c1", kind: "custom", name: "signup", occurredAt: day("2025-05-31T13:00:00Z") },
      { id: "e1", kind: "error", name: "TypeError", occurredAt: day("2025-05-31T13:00:00Z") },
    ],
    { now: NOW }
  ).accepted;
  await insertUnifiedEvents(client, "prj_s", batch, NOW.toISOString());
  await insertUnifiedEvents(client, "prj_o", validateUnifiedBatch([{ id: "x1", kind: "pageview", name: "v", visitorId: "zzzz", occurredAt: "2025-05-31T10:00:00Z" }], { now: NOW }).accepted, NOW.toISOString());

  const summary = await loadUnifiedSummary(client, "prj_s", "2025-05-01T00:00:00.000Z");
  assert.equal(summary.pageviews, 4, "old pageview outside the window is excluded");
  assert.equal(summary.uniqueVisitors, 2, "anonymous pageview is not counted as a visitor");
  assert.equal(summary.topPaths[0].path, "/");
  assert.equal(summary.topPaths[0].count, 2);
  assert.deepEqual(summary.topCustomEvents, [{ name: "signup", count: 1 }]);
  assert.deepEqual(summary.daily, [
    { date: "2025-05-30", pageviews: 1, uniqueVisitors: 1 },
    { date: "2025-05-31", pageviews: 3, uniqueVisitors: 2 },
  ]);
  assert.equal(summary.countsByKind.error, 1);
  client.close();
});

test("summary breaks downloads and revenue down per name, release and currency, scoped per project", async () => {
  const { loadUnifiedSummary } = await import("../src/lib/events/store");
  const client = createClient({ url: ":memory:" });
  await initDb(client as never);
  await client.execute(`INSERT INTO users (id, github_username) VALUES ('u_b', 'breaker')`);
  await client.execute(
    `INSERT INTO projects (id, user_id, name, slug, telemetry_api_key) VALUES ('prj_b', 'u_b', 'B', 'b', 'key_b'), ('prj_c', 'u_b', 'C', 'c', 'key_c')`
  );
  const batch = validateUnifiedBatch(
    [
      { id: "d1", kind: "download", name: "app.dmg", release: "1.0.0", environment: "prod", occurredAt: "2025-05-31T10:00:00Z" },
      { id: "d2", kind: "download", name: "app.dmg", release: "1.0.0", occurredAt: "2025-05-31T11:00:00Z" },
      { id: "d3", kind: "download", name: "app.exe", occurredAt: "2025-05-30T10:00:00Z" },
      { id: "d4", kind: "download", name: "app.exe", release: "0.9.0", occurredAt: "2025-04-01T10:00:00Z" },
      { id: "r1", kind: "revenue", name: "pro", amountMinor: 1999, currency: "USD", occurredAt: "2025-05-31T10:00:00Z" },
      { id: "r2", kind: "revenue", name: "pro", amountMinor: 1999, currency: "USD", occurredAt: "2025-05-31T12:00:00Z" },
      { id: "r3", kind: "revenue", name: "team", amountMinor: 500, currency: "EUR", occurredAt: "2025-05-30T10:00:00Z" },
      { id: "r4", kind: "revenue", name: "pro", amountMinor: 900, currency: "EUR", occurredAt: "2025-04-01T10:00:00Z" },
    ],
    { now: NOW }
  ).accepted;
  await insertUnifiedEvents(client, "prj_b", batch, NOW.toISOString());
  await insertUnifiedEvents(client, "prj_c", validateUnifiedBatch([{ id: "o1", kind: "download", name: "other.dmg", occurredAt: "2025-05-31T10:00:00Z" }, { id: "o2", kind: "revenue", name: "pro", amountMinor: 1, currency: "USD", occurredAt: "2025-05-31T10:00:00Z" }], { now: NOW }).accepted, NOW.toISOString());

  const summary = await loadUnifiedSummary(client, "prj_b", "2025-05-01T00:00:00.000Z");
  assert.equal(summary.downloads.total, 3, "old download outside the window is excluded");
  assert.deepEqual(summary.downloads.byName, [
    { name: "app.dmg", count: 2 },
    { name: "app.exe", count: 1 },
  ]);
  assert.deepEqual(summary.downloads.byRelease, [{ release: "1.0.0", count: 2 }], "null releases are not listed");
  assert.deepEqual(summary.downloads.byEnvironment, [{ environment: "prod", count: 1 }]);
  assert.deepEqual(summary.revenue.byCurrency, [
    { currency: "USD", count: 2, amountMinor: 3998 },
    { currency: "EUR", count: 1, amountMinor: 500 },
  ]);
  assert.deepEqual(summary.revenue.byName[0], { name: "pro", currency: "USD", count: 2, amountMinor: 3998 });
  assert.deepEqual(summary.revenue.daily, [
    { date: "2025-05-30", currency: "EUR", count: 1, amountMinor: 500 },
    { date: "2025-05-31", currency: "USD", count: 2, amountMinor: 3998 },
  ]);
  client.close();
});

test("summary on a database without the unified table is empty, not an error", async () => {
  const { loadUnifiedSummary, isMissingUnifiedEventsTable, emptyUnifiedSummary } = await import(
    "../src/lib/events/store"
  );
  const bare = createClient({ url: ":memory:" });
  const since = "2025-05-01T00:00:00.000Z";
  await assert.rejects(loadUnifiedSummary(bare, "proj_x", since), (error: unknown) =>
    isMissingUnifiedEventsTable(error)
  );
  const empty = emptyUnifiedSummary(since);
  assert.equal(empty.pageviews, 0);
  assert.equal(empty.windowStart, since);
  assert.deepEqual(Object.keys(empty.countsByKind).sort(), ["custom", "download", "error", "pageview", "revenue"]);
  assert.equal(isMissingUnifiedEventsTable(new Error("SQLITE_ERROR: disk I/O")), false);
});
