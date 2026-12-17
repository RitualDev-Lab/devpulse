import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  SDK_DEPRECATION_SUPPORT_WINDOW_END,
  SDK_PACKAGE_CATALOG,
} from "../src/lib/sdk/catalog";

const ROOT_DIR = path.resolve(process.cwd());
const PACKAGES_DIR = path.join(ROOT_DIR, "packages");
const PACKAGES_README = path.join(PACKAGES_DIR, "README.md");

const EXPECTED_REPLACEMENTS: Record<
  string,
  { sentryTokens: string[]; otelTokens: string[] }
> = {
  "devpulse-go": {
    sentryTokens: ["github.com/getsentry/sentry-go"],
    otelTokens: ["go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp"],
  },
  "devpulse-jvm": {
    sentryTokens: ["io.sentry:sentry", "io.sentry:sentry-android"],
    otelTokens: ["io.opentelemetry:opentelemetry-exporter-otlp"],
  },
  "devpulse-php": {
    sentryTokens: ["sentry/sentry"],
    otelTokens: ["open-telemetry/exporter-otlp"],
  },
  "devpulse-rb": {
    sentryTokens: ["sentry-ruby"],
    otelTokens: ["opentelemetry-exporter-otlp"],
  },
  "devpulse-cpp": {
    sentryTokens: ["sentry-native"],
    otelTokens: ["opentelemetry-cpp"],
  },
  devpulse_flutter: {
    sentryTokens: ["sentry_flutter"],
    otelTokens: ["OpenTelemetry Dart OTLP/HTTP"],
  },
  "DevPulse.Sdk": {
    sentryTokens: ["Sentry"],
    otelTokens: ["OpenTelemetry.Exporter.OpenTelemetryProtocol"],
  },
  DevPulseSwift: {
    sentryTokens: ["sentry-cocoa"],
    otelTokens: ["opentelemetry-swift"],
  },
};

test("Phase 4: SDK_PACKAGE_CATALOG matches every package directory 1:1", () => {
  const actualDirs = fs
    .readdirSync(PACKAGES_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  const catalogDirs = SDK_PACKAGE_CATALOG.map((entry) => entry.directory).sort();
  assert.deepEqual(actualDirs, catalogDirs);
  assert.equal(SDK_DEPRECATION_SUPPORT_WINDOW_END, "2027-06-30");
});

test("Phase 4: packages/README.md documents active, kept, and deprecated statuses for all 13 packages", () => {
  assert.ok(fs.existsSync(PACKAGES_README), "packages/README.md must exist");
  const readme = fs.readFileSync(PACKAGES_README, "utf8");

  assert.match(readme, new RegExp(SDK_DEPRECATION_SUPPORT_WINDOW_END));

  for (const entry of SDK_PACKAGE_CATALOG) {
    assert.match(
      readme,
      new RegExp(`\\[\`${entry.directory.replace(".", "\\.")}\`\\].*\\*\\*${entry.status}\\*\\*`),
      `packages/README.md must list ${entry.directory} with status ${entry.status}`
    );
  }
});

test("Phase 4: kept packages declare KEPT status and standard ingest guidance", () => {
  const kept = SDK_PACKAGE_CATALOG.filter((entry) => entry.status === "kept");
  assert.deepEqual(
    kept.map((entry) => entry.directory).sort(),
    ["devpulse-py", "devpulse-rs"]
  );

  for (const entry of kept) {
    const readmePath = path.join(PACKAGES_DIR, entry.directory, "README.md");
    assert.ok(fs.existsSync(readmePath), `${entry.directory}/README.md must exist`);
    const content = fs.readFileSync(readmePath, "utf8");
    assert.match(content, /Status: `KEPT`/);
    assert.ok(
      content.includes(entry.standardSentrySdk),
      `${entry.directory}/README.md must reference ${entry.standardSentrySdk}`
    );
  }
});

test("Phase 4: deprecated packages document DEPRECATED status, support window, and Sentry/OTel replacements", () => {
  const deprecated = SDK_PACKAGE_CATALOG.filter(
    (entry) => entry.status === "deprecated"
  );
  assert.equal(deprecated.length, 8);

  for (const entry of deprecated) {
    assert.equal(entry.supportWindowEnds, SDK_DEPRECATION_SUPPORT_WINDOW_END);
    const readmePath = path.join(PACKAGES_DIR, entry.directory, "README.md");
    assert.ok(fs.existsSync(readmePath), `${entry.directory}/README.md must exist`);

    const content = fs.readFileSync(readmePath, "utf8");
    assert.match(content, /Status: DEPRECATED/);
    assert.ok(
      content.includes(SDK_DEPRECATION_SUPPORT_WINDOW_END),
      `${entry.directory}/README.md must state support window ${SDK_DEPRECATION_SUPPORT_WINDOW_END}`
    );
    assert.ok(
      content.includes("/api/v1/sentry/<projectId>/envelope"),
      `${entry.directory}/README.md must mention Sentry envelope endpoint`
    );
    assert.ok(
      content.includes("/api/v1/ingest/otlp/traces"),
      `${entry.directory}/README.md must mention OTLP traces endpoint`
    );

    const replacements = EXPECTED_REPLACEMENTS[entry.directory];
    assert.ok(replacements, `Missing expected replacements for ${entry.directory}`);
    for (const token of [...replacements.sentryTokens, ...replacements.otelTokens]) {
      assert.ok(
        content.includes(token),
        `${entry.directory}/README.md must reference replacement SDK token "${token}"`
      );
    }
  }
});
