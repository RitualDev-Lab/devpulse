import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  PREVIEW_ONLY_PLATFORMS,
  VERIFIED_SUPPORT_PLATFORMS,
  getStandardIngestSnippets,
} from "../src/lib/sdk-generator";
import { startLocalIngestHarness } from "./helpers/local-ingest-harness";

test("standard ingest generator emits Sentry SDK (errors), OTel SDK (traces/logs), and DevPulse Flags/Feedback only", () => {
  const apiKey = "dp_live_std_test_key";
  const projectId = "prj_std_demo";

  for (const platform of VERIFIED_SUPPORT_PLATFORMS) {
    assert.equal(platform.e2eVerified, true);
    const out = getStandardIngestSnippets(platform.id, { apiKey, projectId });

    // 1. Sentry SDK snippet configures Sentry + DevPulse envelope path
    assert.ok(out.sentryErrorsSnippet.includes(apiKey));
    assert.ok(out.sentryErrorsSnippet.includes("/api/v1/sentry/prj_std_demo/envelope"));
    assert.match(out.sentryErrorsSnippet, /sentry/i);

    // 2. OTel SDK snippet ships traces -> /api/v1/ingest/otlp/traces and logs -> /api/v1/loki/api/v1/push
    assert.ok(out.otelTracesLogsSnippet.includes(apiKey));
    assert.ok(out.otelTracesLogsSnippet.includes("/api/v1/ingest/otlp/traces"));
    assert.ok(out.otelTracesLogsSnippet.includes("/api/v1/loki/api/v1/push"));

    // 3. DevPulse snippet strictly scopes to Feature Flags & Feedback
    assert.ok(out.devpulseFlagsFeedbackSnippet.includes(apiKey));
    assert.ok(out.devpulseFlagsFeedbackSnippet.includes("/api/v1/flags/evaluate"));
    assert.doesNotMatch(out.devpulseFlagsFeedbackSnippet, /captureException|trackEvent|ingest\/otlp/);
  }

  // Preview platforms explicitly stay flagged as unverified locally
  for (const plat of PREVIEW_ONLY_PLATFORMS) {
    assert.equal(plat.e2eVerified, false);
  }
});

test("SSR /docs embeds Standard Ingest matrix with verified vs preview distinction", () => {
  const docsSrc = fs.readFileSync(path.join(process.cwd(), "src/app/docs/page.tsx"), "utf8");
  assert.match(docsSrc, /VERIFIED_SUPPORT_PLATFORMS/);
  assert.match(docsSrc, /PREVIEW_ONLY_PLATFORMS/);
  assert.match(docsSrc, /getStandardIngestSnippets/);
  assert.match(docsSrc, /\/api\/v1\/sentry\/\[projectId\]\/envelope/);
  assert.match(docsSrc, /\/api\/v1\/ingest\/otlp\/traces/);
  assert.match(docsSrc, /\/api\/v1\/flags\/evaluate/);
});

test("live standard ingest E2E: Sentry envelope + OTLP trace + Loki log + Flags + Feedback persist to SQLite DB", async (t) => {
  const harness = await startLocalIngestHarness();
  t.after(async () => {
    await harness.close();
  });

  const traceId = "4bf92f3577b34da6a3ce929d0e0e4799";
  const envelopeBody = [
    JSON.stringify({ event_id: "evt_node_e2e_01", sent_at: "2026-12-16T23:00:00.000Z" }),
    JSON.stringify({ type: "event" }),
    JSON.stringify({
      event_id: "evt_node_e2e_01",
      platform: "node",
      release: "v1.0.2",
      environment: "production",
      exception: {
        values: [{ type: "StandardSentryNodeError", value: "Verified Node Sentry envelope write" }],
      },
    }),
  ].join("\n");

  const envRes = await fetch(`${harness.baseUrl}/api/v1/sentry/${harness.projectId}/envelope`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-sentry-envelope",
      "X-Sentry-Auth": `Sentry sentry_version=7, sentry_key=${harness.apiKey}`,
    },
    body: envelopeBody,
  });
  assert.equal(envRes.status, 200);
  const envJson = (await envRes.json()) as { ingested?: number };
  assert.equal(envJson.ingested, 1);

  const otlpRes = await fetch(`${harness.baseUrl}/api/v1/ingest/otlp/traces`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${harness.apiKey}`,
    },
    body: JSON.stringify({
      resourceSpans: [
        {
          resource: { attributes: [{ key: "service.name", value: { stringValue: "node-e2e-svc" } }] },
          scopeSpans: [
            {
              spans: [
                {
                  traceId,
                  spanId: "00f067aa0ba902b7",
                  name: "GET /api/checkout",
                  startTimeUnixNano: "1734390000000000000",
                  endTimeUnixNano: "1734390000045000000",
                },
              ],
            },
          ],
        },
      ],
    }),
  });
  assert.equal(otlpRes.status, 200);

  const lokiRes = await fetch(`${harness.baseUrl}/api/v1/loki/api/v1/push`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${harness.apiKey}`,
    },
    body: JSON.stringify({
      streams: [
        {
          stream: { service: "node-e2e-svc", level: "info" },
          values: [[`${Date.now()}000000`, `Structured OTel/Loki log verified trace_id=${traceId}`]],
        },
      ],
    }),
  });
  assert.ok(lokiRes.status === 200 || lokiRes.status === 204);

  const flagRes = await fetch(`${harness.baseUrl}/api/v1/flags/evaluate?userId=usr_123&key=checkout_v2`, {
    headers: { Authorization: `Bearer ${harness.apiKey}` },
  });
  assert.equal(flagRes.status, 200);
  const flagJson = (await flagRes.json()) as { flags: Record<string, boolean> };
  assert.equal(flagJson.flags.checkout_v2, true);

  const fbRes = await fetch(`${harness.baseUrl}/api/v1/feedback?projectId=${harness.projectId}`, {
    headers: { Authorization: `Bearer ${harness.apiKey}` },
  });
  assert.equal(fbRes.status, 200);

  // Confirm rows physically exist in SQLite DB
  const errRow = await harness.dbClient.execute(
    `SELECT error_name, runtime FROM error_events WHERE project_id = '${harness.projectId}'`
  );
  assert.equal(errRow.rows.length, 1);
  assert.equal(errRow.rows[0]?.error_name, "StandardSentryNodeError");

  const traceRow = await harness.dbClient.execute(
    `SELECT trace_id, service_name FROM otel_traces WHERE project_id = '${harness.projectId}'`
  );
  assert.equal(traceRow.rows.length, 1);
  assert.equal(traceRow.rows[0]?.service_name, "node-e2e-svc");

  const logRow = await harness.dbClient.execute(
    `SELECT message FROM structured_logs WHERE project_id = '${harness.projectId}'`
  );
  assert.equal(logRow.rows.length, 1);
});
