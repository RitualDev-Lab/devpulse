import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  createConcurrencyLimiter,
  fetchWithRetryAfter,
  parseRetryAfterMs,
  REGISTRY_SOCKET_CONCURRENCY,
  SYNC_QUEUE_BATCH_SIZE,
} from "../src/lib/sync/concurrency";
import { REGISTRY_ADAPTERS } from "../src/lib/integrations/registry-adapter";
import {
  getCliSnippet,
  getNodeSnippet,
  getPythonSnippet,
  getRustSnippet,
  getWebAppSnippet,
} from "../src/lib/sdk-generator";
import { STACK_PRESETS } from "../src/lib/dashboard/presets";
import { handleIngestQueue } from "../src/cloudflare/worker-extensions";

process.env.TURSO_DATABASE_URL ||= "http://127.0.0.1:0";
process.env.TURSO_AUTH_TOKEN ||= "test-token";

const ROOT = process.cwd();

test("Phase 4 SDK namespaces unify on @ritualdev-lab/devpulse-* & devpulse-sdk with SSR /docs", () => {
  const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.equal(rootPkg.name, "@ritualdev-lab/devpulse");

  const cliPkg = JSON.parse(fs.readFileSync(path.join(ROOT, "cli/package.json"), "utf8"));
  assert.equal(cliPkg.name, "@ritualdev-lab/devpulse-cli");

  const jsPkg = JSON.parse(fs.readFileSync(path.join(ROOT, "packages/devpulse-js/package.json"), "utf8"));
  assert.equal(jsPkg.name, "@ritualdev-lab/devpulse-js");

  const nextPkg = JSON.parse(fs.readFileSync(path.join(ROOT, "packages/devpulse-next/package.json"), "utf8"));
  assert.equal(nextPkg.name, "@ritualdev-lab/devpulse-next");

  const mcpPkg = JSON.parse(fs.readFileSync(path.join(ROOT, "packages/devpulse-mcp/package.json"), "utf8"));
  assert.equal(mcpPkg.name, "@ritualdev-lab/devpulse-mcp");

  const pyproject = fs.readFileSync(path.join(ROOT, "packages/devpulse-py/pyproject.toml"), "utf8");
  assert.match(pyproject, /name\s*=\s*"devpulse-sdk"/);

  const cargoToml = fs.readFileSync(path.join(ROOT, "packages/devpulse-rs/Cargo.toml"), "utf8");
  assert.match(cargoToml, /name\s*=\s*"devpulse-sdk"/);

  const publishWorkflow = fs.readFileSync(path.join(ROOT, ".github/workflows/publish-sdks.yml"), "utf8");
  assert.match(publishWorkflow, /--provenance/);
  assert.match(publishWorkflow, /attest-build-provenance/);
  assert.match(publishWorkflow, /@ritualdev-lab\/devpulse-mcp/);
  assert.match(publishWorkflow, /devpulse-sdk/);

  const docsPage = fs.readFileSync(path.join(ROOT, "src/app/docs/page.tsx"), "utf8");
  for (const needle of [
    "@ritualdev-lab/devpulse-cli",
    "@ritualdev-lab/devpulse-js",
    "@ritualdev-lab/devpulse-next",
    "@ritualdev-lab/devpulse-mcp",
    "pip install devpulse-sdk",
    "cargo add devpulse-sdk",
  ]) {
    assert.ok(docsPage.includes(needle), `SSR /docs must contain verbatim snippet for ${needle}`);
  }

  assert.match(getPythonSnippet("dp_live_123"), /pip install devpulse-sdk/);
  assert.match(getRustSnippet("dp_live_123"), /cargo add devpulse-sdk/);
  assert.match(getRustSnippet("dp_live_123"), /use devpulse_sdk::/);
  assert.match(getNodeSnippet("dp_live_123"), /@ritualdev-lab\/devpulse-js/);
  assert.match(getWebAppSnippet("dp_live_123"), /npx @ritualdev-lab\/devpulse-cli upload-sourcemaps/);
  assert.match(getCliSnippet("dp_live_123"), /\/api\/v1\/event/);
  assert.match(STACK_PRESETS.saas.buildSnippet("dp_live_123", "demo"), /@ritualdev-lab\/devpulse-js/);
  assert.doesNotMatch(STACK_PRESETS.package.buildSnippet("dp_live_123", "demo"), /@ritualdev\/devpulse/);
});

test("Phase 4 WCAG 2.2 AA grip handle isolation, live tail Pause shortcut (P) & empty state WS indicator", () => {
  const sortableCard = fs.readFileSync(
    path.join(ROOT, "src/components/dashboard/SortableCard.tsx"),
    "utf8"
  );
  assert.match(sortableCard, /data-drag-handle=\{id\}/);
  assert.match(sortableCard, /w-6 h-6 min-w-\[24px\] min-h-\[24px\]/);
  assert.match(sortableCard, /touch-none/);
  const outerDivLine = sortableCard.split("\n").find((line) => line.includes("data-widget-id={id}"));
  assert.ok(!outerDivLine?.includes("touch-none"), "Card wrapper must not disable touch scrolling");

  const grid = fs.readFileSync(
    path.join(ROOT, "src/components/dashboard/DragDropGrid.tsx"),
    "utf8"
  );
  assert.match(grid, /data-testid="grid-drop-preview"/);
  assert.match(grid, /Insert at col/);

  const states = fs.readFileSync(
    path.join(ROOT, "src/components/dashboard/ui/DashboardStates.tsx"),
    "utf8"
  );
  assert.match(states, /Listening for first event…/);
  assert.match(states, /data-testid="empty-state-listening-indicator"/);

  const onboarding = fs.readFileSync(
    path.join(ROOT, "src/components/dashboard/DashboardOnboardingView.tsx"),
    "utf8"
  );
  assert.match(onboarding, /useDevPulseLiveStream/);
  assert.match(onboarding, /Listening for first event…/);

  const logsView = fs.readFileSync(
    path.join(ROOT, "src/components/dashboard/pages/LogsFullView.tsx"),
    "utf8"
  );
  assert.match(logsView, /aria-live="off"/);
  assert.match(logsView, /aria-keyshortcuts="p"/);
  assert.match(logsView, /data-testid="pause-live-tail-toggle"/);
  assert.match(logsView, /e\.key !== "p" && e\.key !== "P"/);

  const liveStreamHook = fs.readFileSync(
    path.join(ROOT, "src/hooks/useDevPulseLiveStream.ts"),
    "utf8"
  );
  assert.doesNotMatch(
    liveStreamHook,
    /if \(!canUseWs\) return/,
    "useDevPulseLiveStream render output must be SSR/hydration deterministic"
  );
});

test("Phase 4 concurrency limiter caps sockets <= 4 and obeys HTTP 429 Retry-After", async () => {
  assert.equal(REGISTRY_SOCKET_CONCURRENCY, 4);
  assert.equal(SYNC_QUEUE_BATCH_SIZE, 5);
  assert.equal(Object.keys(REGISTRY_ADAPTERS).length, 41);

  const limit = createConcurrencyLimiter(4);
  let active = 0;
  let peakActive = 0;

  await Promise.all(
    Array.from({ length: 16 }, (_, idx) =>
      limit(async () => {
        active += 1;
        peakActive = Math.max(peakActive, active);
        await new Promise((r) => setTimeout(r, 8 + (idx % 3)));
        active -= 1;
        return idx;
      })
    )
  );
  assert.equal(peakActive, 4);
  assert.equal(active, 0);

  assert.equal(parseRetryAfterMs("3", 1000, 15000), 3000);
  assert.equal(parseRetryAfterMs("60", 1000, 15000), 15000);

  let calls = 0;
  const sleeps: number[] = [];
  const res = await fetchWithRetryAfter("https://registry.npmjs.org/example", {
    maxRetries: 2,
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) {
        return new Response("rate limited", {
          status: 429,
          headers: { "Retry-After": "2" },
        });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    },
    sleepImpl: async (ms) => {
      sleeps.push(ms);
    },
  });
  assert.equal(res.status, 200);
  assert.equal(calls, 2);
  assert.deepEqual(sleeps, [2000]);
});

test("Phase 4 Queue consumer handles registry_sync_shard cleanly with per-message ack", async () => {
  const { processIngestQueueBatch } = await import("../src/lib/ingest/processors");
  const ackedIds: string[] = [];
  const retriedIds: string[] = [];

  const outcome = await processIngestQueueBatch([
    {
      id: "msg_sync_empty",
      body: {
        kind: "registry_sync_shard",
        shardIndex: 0,
        totalShards: 1,
        projectIds: [],
        todayStr: "2026-12-05",
        requestedAt: new Date().toISOString(),
      },
      ack: () => ackedIds.push("msg_sync_empty"),
      retry: () => retriedIds.push("msg_sync_empty"),
    },
  ]);

  assert.equal(outcome.acked, 1);
  assert.equal(outcome.retried, 0);
  assert.deepEqual(ackedIds, ["msg_sync_empty"]);
  assert.deepEqual(retriedIds, []);
  assert.equal(typeof handleIngestQueue, "function");
});
