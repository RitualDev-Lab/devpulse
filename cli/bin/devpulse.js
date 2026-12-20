#!/usr/bin/env node

/**
 * DevPulse Maintainer Terminal CLI
 * Check package downloads, GitHub stars, and crash logs directly from your terminal.
 * Built by ritualdev-lab
 */

const https = require("node:https");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { compileSymCacheFromFile } = require("../lib/symcache");
const {
  buildSentryMigrationPayload,
  buildPostHogMigrationPayload,
  pushMigrationPayloadToDevPulse,
} = require("../lib/importers");
const {
  readCredentials,
  writeCredentials,
  deleteCredentials,
  resolveApiKey,
  isWellFormedKey,
  readSecret,
  credentialsPath,
  readManagedConfig,
  ensureFleetEnrolled,
} = require("../lib/credentials");
const { version: CLI_VERSION } = require("../package.json");

const DEFAULT_HOST =
  process.env.DEVPULSE_HOST ||
  readCredentials()?.endpoint ||
  readManagedConfig()?.endpoint ||
  "https://devpulse.ritualdev.in";
const DEFAULT_SLUG = process.env.DEVPULSE_PROJECT || "ritual-core";

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    const client = url.startsWith("https") ? https : http;
    client
      .get(url, (res) => {
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          if (res.statusCode < 200 || res.statusCode >= 300) return resolve(null);
          try {
            resolve(JSON.parse(data));
          } catch {
            resolve(null);
          }
        });
      })
      .on("error", reject);
  });
}

function printHeader() {
  console.log("\n\x1b[35m⚡ DevPulse Maintainer CLI\x1b[0m \x1b[90m(ritualdev-lab)\x1b[0m");
  console.log("\x1b[90m────────────────────────────────────────────────────\x1b[0m");
}

async function handleStatus(slug) {
  printHeader();
  console.log(`📡 Fetching status for project: \x1b[36m${slug}\x1b[0m\n`);

  try {
    // 1. Fetch public npm metrics
    const npmRes = await fetchJson(`https://api.npmjs.org/downloads/point/last-month/${slug}`);
    const npmWeek = await fetchJson(`https://api.npmjs.org/downloads/point/last-week/${slug}`);
    
    // 2. Fetch public PyPI metrics
    const pypiRes = await fetchJson(`https://pypistats.org/api/packages/${slug}/recent`);

    console.log("\x1b[1m📦 Package Metrics Summary:\x1b[0m");
    if (npmRes && typeof npmRes.downloads === "number") {
      console.log(`   \x1b[31mnpm\x1b[0m  • Last 7 Days: \x1b[32m${(npmWeek?.downloads || 0).toLocaleString()}\x1b[0m | Last 30 Days: \x1b[32m${npmRes.downloads.toLocaleString()}\x1b[0m`);
    } else {
      console.log(`   \x1b[31mnpm\x1b[0m  • Package: ${slug} (no public download data; not published or lookup failed)`);
    }

    if (pypiRes && pypiRes.data) {
      console.log(`   \x1b[34mPyPI\x1b[0m • Last 7 Days: \x1b[32m${(pypiRes.data.last_week || 0).toLocaleString()}\x1b[0m | Last 30 Days: \x1b[32m${(pypiRes.data.last_month || 0).toLocaleString()}\x1b[0m`);
    } else {
      console.log(`   \x1b[34mPyPI\x1b[0m • Package: ${slug} (no public download data; not published or lookup failed)`);
    }

    console.log("\n\x1b[1m🌐 Web Dashboard & Badges:\x1b[0m");
    console.log(`   • Dashboard:   \x1b[4m${DEFAULT_HOST}\x1b[0m`);
    console.log(`   • Downloads:   \x1b[4m${DEFAULT_HOST}/api/badge/downloads/${slug}.svg\x1b[0m`);
    console.log(`   • Health:      \x1b[4m${DEFAULT_HOST}/api/badge/health/${slug}.svg\x1b[0m`);
    console.log(`   • Bug Portal:  \x1b[4m${DEFAULT_HOST}/report/${slug}\x1b[0m\n`);
  } catch (err) {
    console.error("❌ Failed to query metrics:", err.message);
  }
}

async function handleCrashes(rawArgs) {
  const { flags, positional } = parseArgs(rawArgs);
  const slug = flags.project || positional[0] || DEFAULT_SLUG;
  const apiKey = resolveApiKey(flags.key);
  const host = (flags.endpoint || DEFAULT_HOST).replace(/\/$/, "");
  const limit = Math.min(100, Math.max(1, Number(flags.limit || 20)));
  const status = flags.status || "all";
  const tail = flags.tail === "true" || flags.tail === true;
  const jsonMode = flags.json === "true" || flags.json === true;

  if (!apiKey) {
    console.error("❌ Authentication required: run `devpulse login`, pass --key <telemetryApiKey>, or set DEVPULSE_API_KEY.");
    process.exit(1);
  }

  if (!jsonMode) {
    printHeader();
    console.log(`🚨 Fetching crash feed for \x1b[36m${slug}\x1b[0m${tail ? " (\x1b[33m--tail live mode\x1b[0m)" : ""}...\n`);
  }

  let lastSeenCreatedAt = "";
  // `since` is inclusive (gte), so events sharing the boundary timestamp are re-sent; dedupe by id.
  let seenIds = new Set();

  const pollOnce = async () => {
    const qs = new URLSearchParams({
      project: slug,
      status,
      limit: String(limit),
    });
    if (lastSeenCreatedAt) qs.set("since", lastSeenCreatedAt);

    const res = await fetch(`${host}/api/v1/event?${qs.toString()}`, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
      },
    });

    if (!res.ok) {
      const errText = await res.text();
      const err = new Error(`HTTP ${res.status}: ${errText}`);
      err.status = res.status;
      throw err;
    }

    const data = await res.json();
    const events = Array.isArray(data.events) ? [...data.events].reverse() : [];

    if (events.length === 0) {
      if (!lastSeenCreatedAt && !jsonMode) {
        console.log("\x1b[32m✔ Zero matching crashes recorded.\x1b[0m\n");
      }
      return;
    }

    for (const ev of events) {
      if (ev.id && seenIds.has(ev.id)) continue;
      if (ev.createdAt !== lastSeenCreatedAt) seenIds = new Set();
      if (ev.id) seenIds.add(ev.id);
      if (jsonMode) {
        console.log(JSON.stringify(ev));
      } else {
        const badge =
          ev.status === "resolved"
            ? "\x1b[32m[RESOLVED]\x1b[0m"
            : ev.status === "ignored"
            ? "\x1b[90m[IGNORED]\x1b[0m"
            : "\x1b[31m[UNRESOLVED]\x1b[0m";
        const fp = ev.fingerprint ? ` \x1b[90m(${ev.fingerprint})\x1b[0m` : "";
        console.log(
          `${badge} \x1b[1m${ev.errorName}\x1b[0m${fp} \x1b[36m[${ev.platform || ev.runtime}]\x1b[0m ${ev.createdAt}`
        );
        console.log(`   ${ev.message}`);
      }
      if (!lastSeenCreatedAt || ev.createdAt > lastSeenCreatedAt) {
        lastSeenCreatedAt = ev.createdAt;
      }
    }
  };

  try {
    await pollOnce();
  } catch (err) {
    console.error("❌ Failed to fetch crashes:", err.message);
    process.exit(1);
  }
  if (!tail) return;

  // Live mode: transient network/server errors are retried; auth errors are fatal.
  // eslint-disable-next-line no-constant-condition
  while (true) {
    await new Promise((r) => setTimeout(r, 3000));
    try {
      await pollOnce();
    } catch (err) {
      if (err.status === 401 || err.status === 403) {
        console.error("❌ Failed to fetch crashes:", err.message);
        process.exit(1);
      }
      console.error(`⚠️  Poll failed, retrying in 3s: ${err.message}`);
    }
  }
}

// Flags that never take a value, so a following positional (e.g. a slug) is not swallowed.
const BOOLEAN_FLAGS = new Set(["json", "markdown", "tail", "no-symcache"]);

function parseArgs(argv) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) {
      positional.push(a);
      continue;
    }
    const k = a.slice(2);
    const next = argv[i + 1];
    if (BOOLEAN_FLAGS.has(k) || next === undefined || next.startsWith("--")) {
      flags[k] = "true";
    } else {
      flags[k] = argv[++i];
    }
  }
  return { flags, positional };
}

function parseFlags(argv) {
  return parseArgs(argv).flags;
}

function collectUploadableArtifacts(dir, baseDir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(baseDir, full).replace(/\\/g, "/");
    if (entry.isDirectory()) {
      if (entry.name.endsWith(".dSYM")) {
        acc.push({ kind: "native", fullPath: full, relPath: `${rel}.symcache.json` });
      } else {
        collectUploadableArtifacts(full, baseDir, acc);
      }
    } else if (
      entry.name.endsWith(".map") ||
      entry.name.endsWith(".dwarf.json") ||
      entry.name.endsWith(".sym.json") ||
      entry.name.endsWith(".symcache.json") ||
      entry.name === "mapping.txt" ||
      /^proguard.*\.txt$/i.test(entry.name)
    ) {
      acc.push({ kind: "json", fullPath: full, relPath: rel });
    } else if (
      entry.name.endsWith(".dwarf") ||
      entry.name.endsWith(".debug") ||
      entry.name.endsWith(".elf") ||
      entry.name.endsWith(".so") ||
      entry.name.endsWith(".sym")
    ) {
      acc.push({ kind: "native", fullPath: full, relPath: `${rel}.symcache.json` });
    }
  }
  return acc;
}

async function handleUploadSourcemaps(rawArgs) {
  printHeader();
  const flags = parseFlags(rawArgs);
  const apiKey = resolveApiKey(flags.key);
  const release = flags.release;
  const targetDir = path.resolve(flags.dir || "./dist");
  const endpoint = (flags.endpoint || DEFAULT_HOST).replace(/\/$/, "");
  const skipSymcache = flags["no-symcache"] === "true";

  if (!apiKey || !release) {
    console.error("❌ Error: --key <apiKey> and --release <version> are required.");
    process.exit(1);
  }
  if (!fs.existsSync(targetDir)) {
    console.error(`❌ Directory not found: ${targetDir}`);
    process.exit(1);
  }

  const artifacts = collectUploadableArtifacts(targetDir, targetDir);
  console.log(`📦 Found ${artifacts.length} source map / SymCache / DWARF artifact(s) for release ${release}\n`);
  if (artifacts.length === 0) {
    console.error(`❌ No uploadable artifacts found in ${targetDir}. Check --dir.`);
    process.exit(1);
  }

  let uploaded = 0;
  let failed = 0;
  for (const art of artifacts) {
    try {
      let content;
      if (art.kind === "native" && !skipSymcache) {
        const symcache = compileSymCacheFromFile(art.fullPath);
        content = JSON.stringify(symcache);
        console.log(
          `   ⚡ Compiled SymCache ${art.relPath} (${symcache.arch}, ${symcache.symbols.length} symbols, ${Math.round(content.length / 1024)} KB from ${Math.round(symcache.sourceBytes / 1024)} KB)`
        );
      } else {
        content = fs.readFileSync(art.fullPath, "utf8");
      }

      // Key goes in the Authorization header, not the request body (bodies get logged).
      const res = await fetch(`${endpoint}/api/v1/releases`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          action: "upload_sourcemap",
          version: release,
          filePath: art.relPath,
          content,
        }),
      });
      if (res.ok) {
        uploaded++;
        console.log(`   \x1b[32m✔\x1b[0m Uploaded ${art.relPath}`);
      } else {
        failed++;
        console.error(`   \x1b[31m✖\x1b[0m Failed ${art.relPath} (${res.status}): ${await res.text()}`);
      }
    } catch (err) {
      failed++;
      console.error(`   \x1b[31m✖\x1b[0m Failed ${art.relPath}: ${err.message}`);
    }
  }

  console.log(`\n✨ Done: ${uploaded}/${artifacts.length} artifacts uploaded${failed ? `, ${failed} failed` : ""}.\n`);
  // Non-zero exit on any failure so CI steps stop instead of shipping without symbols.
  if (failed > 0) process.exitCode = 1;
}

async function handleReleaseGate(rawArgs) {
  const sub = rawArgs[0] === "gate" ? rawArgs.slice(1) : rawArgs;
  const flags = parseFlags(sub);
  const apiKey = resolveApiKey(flags.key);
  const endpoint = (flags.endpoint || DEFAULT_HOST).replace(/\/$/, "");
  const minCrashFree = Number(flags["min-crash-free"] || "99.5");
  const maxBurnRate = Number(flags["max-burn-rate"] || "14.4");
  const jsonMode = flags.json === "true" || flags.json === true;

  if (!apiKey) {
    console.error("❌ Authentication required: run `devpulse login`, pass --key <telemetryApiKey>, or set DEVPULSE_API_KEY.");
    process.exit(1);
  }

  const res = await fetch(`${endpoint}/api/v1/releases/gate`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      release: flags.release || undefined,
      minCrashFree,
      maxBurnRate,
    }),
  });

  if (!res.ok) {
    console.error(`❌ Release gate check failed (${res.status}): ${await res.text()}`);
    process.exit(1);
  }

  const verdict = await res.json();
  if (jsonMode) {
    console.log(JSON.stringify(verdict));
  } else {
    printHeader();
    console.log(
      verdict.passed
        ? `✅ Release Gate PASSED for ${verdict.version} (crash-free=${verdict.crashFreeRate}%, burn1h=${verdict.burnRate1h}x)`
        : `❌ Release Gate BLOCKED for ${verdict.version}: ${(verdict.reasons || []).join("; ")}`
    );
  }
  if (!verdict.passed) {
    process.exit(1);
  }
}

function handleSymcacheCommand(rawArgs) {
  printHeader();
  const { flags, positional } = parseArgs(rawArgs);
  const inputTarget = positional[0] || flags.input;
  if (!inputTarget || !fs.existsSync(inputTarget)) {
    console.error("Usage: devpulse symcache <binary-or-.dSYM-or-.dwarf> [--out <output.symcache.json>]");
    process.exit(1);
  }
  let compiled;
  try {
    compiled = compileSymCacheFromFile(inputTarget);
  } catch (err) {
    console.error(`❌ ${err.message}`);
    process.exit(1);
  }
  const outPath = flags.out ? path.resolve(flags.out) : `${path.resolve(inputTarget)}.symcache.json`;
  fs.writeFileSync(outPath, JSON.stringify(compiled), "utf8");
  console.log(
    `✔ Compiled ${compiled.format} (${compiled.arch}, debugId=${compiled.debugId}, ${compiled.symbols.length} symbols) -> ${outPath}\n`
  );
}

function maskKeyPreview(apiKey) {
  if (!apiKey) return "";
  return apiKey.length > 12 ? `${apiKey.slice(0, 12)}...` : `${apiKey.slice(0, 4)}...`;
}

async function handleDoctor(rawArgs) {
  const flags = parseFlags(rawArgs);
  const markdownMode = flags.markdown === "true" || flags.markdown === true;
  const managedConfig = readManagedConfig();
  let endpoint = (flags.endpoint || managedConfig?.endpoint || DEFAULT_HOST).replace(/\/$/, "");
  let apiKey = resolveApiKey(flags.key);
  let fleetEnrollNote = managedConfig ? `MDM payload detected (${managedConfig.path})` : "Not configured (standalone)";
  let orgPolicySummary = readCredentials()?.policy || managedConfig?.policy || null;

  if (!apiKey && managedConfig) {
    try {
      const enrolled = await ensureFleetEnrolled({
        endpoint,
        cliVersion: CLI_VERSION,
      });
      if (enrolled.status === "enrolled" && enrolled.apiKey) {
        apiKey = enrolled.apiKey;
        endpoint = enrolled.endpoint || endpoint;
        orgPolicySummary = enrolled.policy || orgPolicySummary;
        fleetEnrollNote = `Zero-touch auto-enrolled (${enrolled.deviceId || "machine-scoped"})`;
      } else if (enrolled.status === "already-enrolled" && enrolled.apiKey) {
        apiKey = enrolled.apiKey;
        fleetEnrollNote = `Enrolled via MDM (${managedConfig.path})`;
      } else if (enrolled.status === "error") {
        fleetEnrollNote = `MDM enroll failed: ${enrolled.error}`;
      }
    } catch (err) {
      fleetEnrollNote = `MDM enroll error: ${err.message}`;
    }
  }

  let failed = !apiKey;

  const keyPreview = maskKeyPreview(apiKey);
  let edgePingOk = false;
  let edgePingText = "";
  let keyCheckOk = false;
  let keyCheckStatus = "warn";
  let keyCheckText = "";

  // Authenticated read of the same endpoint `crashes` uses: checks reachability and the key together.
  try {
    const res = await fetch(`${endpoint}/api/v1/event?limit=1`, {
      headers: apiKey
        ? { Authorization: `Bearer ${apiKey}`, Accept: "application/json" }
        : { Accept: "application/json" },
      signal: AbortSignal.timeout(10000),
    });
    if (res.status >= 500) {
      failed = true;
      edgePingOk = false;
      edgePingText = `Server error (HTTP ${res.status})`;
    } else {
      edgePingOk = true;
      edgePingText = `Reachable (HTTP ${res.status})`;
    }
    if (!apiKey) {
      keyCheckStatus = "warn";
      keyCheckText = "Skipped (no key)";
    } else if (res.ok) {
      keyCheckOk = true;
      keyCheckStatus = "ok";
      keyCheckText = "Accepted";
    } else {
      failed = true;
      keyCheckStatus = "fail";
      keyCheckText = `Rejected (HTTP ${res.status}); verify the key and its read scope`;
    }
  } catch (err) {
    failed = true;
    edgePingOk = false;
    edgePingText = `Unreachable (${err.message})`;
    keyCheckStatus = "warn";
    keyCheckText = "Skipped (endpoint unreachable)";
  }

  const policyText = orgPolicySummary
    ? `piiScrubbing=${orgPolicySummary.enforcePiiScrubbing !== false}, preset=${orgPolicySummary.approvedPreset || "full"}`
    : "Default";

  if (markdownMode) {
    const lines = [
      "### DevPulse Environment Doctor",
      "",
      "| Check | Status | Details |",
      "| --- | --- | --- |",
      `| Target Endpoint | ${edgePingOk ? "✅" : "⚠️"} | \`${endpoint}\` |`,
      `| Telemetry Key | ${apiKey ? "✅" : "❌"} | ${apiKey ? `\`${keyPreview}\`` : "Missing (run `devpulse login` or set `DEVPULSE_API_KEY`)"} |`,
      `| MDM Zero-Touch | ${managedConfig ? "✅" : "ℹ️"} | ${fleetEnrollNote} |`,
      `| Org Policy | ℹ️ | ${policyText} |`,
      `| Node Runtime | ✅ | \`${process.version}\` (${process.platform}/${process.arch}) |`,
      `| Edge API Ping | ${edgePingOk ? "✅" : "❌"} | ${edgePingText} |`,
      `| Key Check | ${keyCheckOk ? "✅" : keyCheckStatus === "fail" ? "❌" : "⚠️"} | ${keyCheckText} |`,
      "",
      `> Overall: **${failed ? "Action Required" : "Healthy"}** — Generated by \`@ritualdev-lab/devpulse-cli doctor --markdown\``,
    ];
    console.log(lines.join("\n"));
  } else {
    printHeader();
    console.log("🩺 Running DevPulse Environment Doctor...\n");
    console.log(`   • Target Endpoint : ${endpoint}`);
    console.log(
      `   • Telemetry Key   : ${
        apiKey ? keyPreview : "❌ Missing (run devpulse login or set DEVPULSE_API_KEY)"
      }`
    );
    console.log(`   • MDM Zero-Touch  : ${fleetEnrollNote}`);
    console.log(`   • Org Policy      : ${policyText}`);
    console.log(`   • Node Runtime    : ${process.version}`);
    console.log(`   • Edge API Ping   : ${edgePingOk ? "✅" : "❌"} ${edgePingText}`);
    console.log(
      `   • Key Check       : ${
        keyCheckOk ? "✅" : keyCheckStatus === "fail" ? "❌" : "⚠️"
      } ${keyCheckText}`
    );
    console.log("");
  }

  if (failed) process.exitCode = 1;
}

function buildDemoReport() {
  return {
    mode: "local-simulation",
    apiKeyRequired: false,
    project: "demo-checkout-app",
    release: "v1.4.2",
    crash: {
      fingerprint: "fp_9f2a8c1d",
      errorName: "TypeError",
      message: "Cannot read properties of undefined (reading 'checkoutSession')",
      route: "/api/checkout",
      occurrences: 14,
      affectedUsers: 9,
      crashFreeRatePct: 99.64,
    },
    webVitals: {
      route: "/checkout",
      lcpP95Ms: 1420,
      inpP95Ms: 84,
      clsP95: 0.04,
      trace: {
        traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
        span: "POST /api/checkout -> pg.query SELECT orders",
        p95Ms: 184,
      },
    },
    uptime: {
      availability30dPct: 99.98,
      p95LatencyMs: 42,
      regions: [
        { code: "iad", status: "UP", latencyMs: 31 },
        { code: "fra", status: "UP", latencyMs: 44 },
        { code: "sin", status: "UP", latencyMs: 52 },
      ],
    },
    nextStep: "npx -y @ritualdev-lab/devpulse-cli init",
  };
}

function formatDemoMarkdown(report) {
  const regionsSummary = report.uptime.regions
    .map((r) => `\`${r.code}\` ${r.status} (${r.latencyMs}ms)`)
    .join(", ");
  return [
    "### DevPulse Local Simulation (`devpulse demo`)",
    "",
    "> Zero-config 5-second local simulation — no API key required.",
    "",
    "#### 1. Sample Crash Fingerprint",
    `- **Fingerprint:** \`${report.crash.fingerprint}\` (${report.crash.errorName})`,
    `- **Message:** \`${report.crash.message}\``,
    `- **Route & Release:** \`${report.crash.route}\` · \`${report.release}\` (${report.crash.occurrences} events, ${report.crash.affectedUsers} users, ${report.crash.crashFreeRatePct}% crash-free)`,
    "",
    "#### 2. Web Vitals P95 & OTel Trace",
    `| Metric | Value | Target |`,
    `| --- | --- | --- |`,
    `| LCP (P95) | \`${report.webVitals.lcpP95Ms}ms\` | \`< 2500ms\` |`,
    `| INP (P95) | \`${report.webVitals.inpP95Ms}ms\` | \`< 200ms\` |`,
    `| CLS (P95) | \`${report.webVitals.clsP95}\` | \`< 0.10\` |`,
    `- **Trace Span (\`${report.webVitals.trace.traceId}\`):** \`${report.webVitals.trace.span}\` — **${report.webVitals.trace.p95Ms}ms P95**`,
    "",
    "#### 3. Uptime Summary",
    `- **30d Availability:** **${report.uptime.availability30dPct}%** (Global P95: \`${report.uptime.p95LatencyMs}ms\`)`,
    `- **Edge Regions:** ${regionsSummary}`,
    "",
    "#### Next Step",
    "```bash",
    report.nextStep,
    "```",
  ].join("\n");
}

function handleDemo(rawArgs) {
  const flags = parseFlags(rawArgs);
  const jsonMode = flags.json === "true" || flags.json === true;
  const markdownMode = flags.markdown === "true" || flags.markdown === true;
  const report = buildDemoReport();

  if (jsonMode) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  if (markdownMode) {
    console.log(formatDemoMarkdown(report));
    return;
  }

  printHeader();
  console.log("🧪 DevPulse 5-Second Local Simulation (no API key required)\n");
  console.log("\x1b[1m1. Sample Crash Fingerprint\x1b[0m");
  console.log(`   • Fingerprint : \x1b[33m${report.crash.fingerprint}\x1b[0m (${report.crash.errorName})`);
  console.log(`   • Message     : ${report.crash.message}`);
  console.log(
    `   • Impact      : ${report.crash.route} · ${report.release} (${report.crash.occurrences} events, ${report.crash.affectedUsers} users, ${report.crash.crashFreeRatePct}% crash-free)\n`
  );
  console.log("\x1b[1m2. Web Vitals P95 & OTel Trace\x1b[0m");
  console.log(
    `   • Vitals (${report.webVitals.route}) : LCP P95 \x1b[32m${report.webVitals.lcpP95Ms}ms\x1b[0m | INP P95 \x1b[32m${report.webVitals.inpP95Ms}ms\x1b[0m | CLS P95 \x1b[32m${report.webVitals.clsP95}\x1b[0m`
  );
  console.log(
    `   • Trace Span  : ${report.webVitals.trace.span} (\x1b[36m${report.webVitals.trace.p95Ms}ms P95\x1b[0m, id=${report.webVitals.trace.traceId})\n`
  );
  console.log("\x1b[1m3. Uptime Summary\x1b[0m");
  console.log(
    `   • 30d Uptime  : \x1b[32m${report.uptime.availability30dPct}%\x1b[0m (Global P95: ${report.uptime.p95LatencyMs}ms)`
  );
  console.log(
    `   • Regions     : ${report.uptime.regions.map((r) => `${r.code}=${r.status} (${r.latencyMs}ms)`).join(" | ")}\n`
  );
  console.log("\x1b[1mNext Step:\x1b[0m");
  console.log(`   $ \x1b[36m${report.nextStep}\x1b[0m`);
  console.log("   Tip: pass --markdown to copy a shareable report, or --json for machine output.\n");
}

async function handleLogin(rawArgs) {
  printHeader();
  const { flags } = parseArgs(rawArgs);
  const endpoint = (flags.endpoint || DEFAULT_HOST).replace(/\/$/, "");
  console.log(`🔐 Logging in to ${endpoint}`);
  console.log("   Paste your project telemetry key (dp_live_...). Input is hidden; piped stdin also works.\n");

  let key = "";
  try {
    key = (await readSecret("   Telemetry key: ")).trim();
  } catch (err) {
    console.error(`❌ ${err.message}`);
    process.exit(1);
  }
  if (!isWellFormedKey(key)) {
    console.error("❌ That does not look like a DevPulse telemetry key. Nothing was saved.");
    process.exit(1);
  }

  // Verify against the authenticated read endpoint before storing anything.
  try {
    const res = await fetch(`${endpoint}/api/v1/event?limit=1`, {
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      console.error(`❌ Key rejected by ${endpoint} (HTTP ${res.status}). Nothing was saved.`);
      process.exit(1);
    }
  } catch (err) {
    console.error(`❌ Could not verify the key (${err.message}). Nothing was saved.`);
    process.exit(1);
  }

  const file = writeCredentials({ apiKey: key, endpoint });
  console.log(`\n✅ Logged in. Key stored at ${file}`);
  console.log("   Commands now use it automatically. Run `devpulse logout` to remove it.\n");
}

function handleLogout() {
  printHeader();
  if (deleteCredentials()) {
    console.log(`✅ Removed stored key (${credentialsPath()}).\n`);
  } else {
    console.log("No stored login found.\n");
  }
}

async function handleFleetEnroll(rawArgs) {
  const flags = parseFlags(rawArgs);
  const jsonMode = flags.json === "true" || flags.json === true;
  const rotateKey = flags.rotate === "true" || flags.rotate === true;
  const endpoint = flags.endpoint ? String(flags.endpoint).replace(/\/$/, "") : undefined;

  let result;
  try {
    result = await ensureFleetEnrolled({
      endpoint,
      cliVersion: CLI_VERSION,
      rotateKey,
    });
  } catch (err) {
    result = { status: "error", error: err.message };
  }

  if (jsonMode) {
    console.log(JSON.stringify(result, null, 2));
    if (result.status !== "enrolled" && result.status !== "already-enrolled") process.exit(1);
    return;
  }

  printHeader();
  if (result.status === "no-managed-config") {
    console.error("❌ No MDM managed.json payload found on this machine.");
    console.error("   Expected DEVPULSE_MANAGED_CONFIG or OS MDM path:");
    console.error("   - macOS  : /Library/Application Support/DevPulse/managed.json");
    console.error("   - Windows: C:\\ProgramData\\DevPulse\\managed.json");
    console.error("   - Linux  : /etc/devpulse/managed.json\n");
    process.exit(1);
  }
  if (result.status === "error") {
    console.error(`❌ Zero-touch enrollment failed: ${result.error}\n`);
    process.exit(1);
  }
  console.log(`✅ Machine ${result.status === "already-enrolled" ? "already enrolled" : "enrolled"} via MDM (${result.managedPath})`);
  if (result.deviceId) console.log(`   • Device ID    : ${result.deviceId}`);
  if (result.organizationId) console.log(`   • Organization : ${result.organizationName || result.organizationId}`);
  console.log(`   • Key Prefix   : ${maskKeyPreview(result.apiKey)}`);
  if (result.policy) {
    console.log(
      `   • Org Policy   : piiScrubbing=${result.policy.enforcePiiScrubbing !== false}, preset=${result.policy.approvedPreset || "full"}`
    );
  }
  console.log("");
}

async function handleImportCommand(rawArgs) {
  const provider = String(rawArgs[0] || "").toLowerCase();
  const flags = parseFlags(rawArgs.slice(1));
  const jsonMode = flags.json === "true" || flags.json === true;
  const dryRun = flags["dry-run"] === "true" || flags["dry-run"] === true;
  const apiKey = resolveApiKey(flags.key);
  const endpoint = (flags.endpoint || DEFAULT_HOST).replace(/\/$/, "");
  const sourceToken =
    flags.token ||
    (provider === "sentry" ? process.env.SENTRY_AUTH_TOKEN : process.env.POSTHOG_PERSONAL_API_KEY) ||
    "";

  if (!["sentry", "posthog"].includes(provider)) {
    console.error("Usage: devpulse import <sentry|posthog> --token <apiToken> --project <id-or-slug> [--org <sentry-org>] [--dry-run] [--json]");
    process.exit(1);
  }

  try {
    const payload =
      provider === "sentry"
        ? await buildSentryMigrationPayload({
            token: sourceToken,
            org: flags.org || process.env.SENTRY_ORG || "",
            project: flags.project || process.env.SENTRY_PROJECT || "",
            sentryHost: flags.host || "https://sentry.io",
          })
        : await buildPostHogMigrationPayload({
            token: sourceToken,
            projectId: flags.project || process.env.POSTHOG_PROJECT_ID || "",
            posthogHost: flags.host || "https://us.posthog.com",
          });

    const result = await pushMigrationPayloadToDevPulse({
      endpoint,
      apiKey,
      payload,
      dryRun,
    });

    if (jsonMode) {
      console.log(JSON.stringify(result, null, 2));
      return;
    }

    printHeader();
    const imp = result.imported || {};
    console.log(`${dryRun ? "🧪 Dry-run" : "✅ Imported"} ${provider} baseline into DevPulse:`);
    console.log(`   • Releases        : ${imp.releases ?? 0}`);
    console.log(`   • Alert Rules     : ${imp.alertRules ?? 0}`);
    console.log(`   • Feature Flags   : ${imp.featureFlags ?? 0}`);
    console.log(`   • Daily Baselines : ${imp.dailyBaselines ?? 0}\n`);
  } catch (err) {
    console.error(`❌ Import failed: ${err.message}`);
    process.exit(1);
  }
}

function handleInit() {
  printHeader();
  console.log("🚀 Quickstart Configuration (Zero-Leak Sovereign Telemetry):\n");
  console.log("  npm install @ritualdev-lab/devpulse-js");
  console.log("  # Next.js: npm install @ritualdev-lab/devpulse-next");
  console.log("  # Python:  pip install devpulse-sdk");
  console.log("  # Rust:    cargo add devpulse-sdk");
  console.log("  # Go:      go get github.com/RitualDev-Lab/devpulse-go\n");
  console.log("  # Upload Source Maps or pre-compiled DWARF/dSYM SymCaches during CI:");
  console.log("  npx @ritualdev-lab/devpulse-cli upload-sourcemaps --key $DEVPULSE_API_KEY --release $GIT_SHA --dir ./dist\n");
}

function handleHelp() {
  printHeader();
  console.log("Usage: devpulse <command> [options]\n");
  console.log("Commands:");
  console.log("  \x1b[36minit\x1b[0m                      Print SDK setup & CI quickstart");
  console.log("  \x1b[36mdemo\x1b[0m              [flags] Run zero-config local simulation (--markdown, --json)");
  console.log("  \x1b[36mlogin\x1b[0m             [flags] Store a telemetry key locally (hidden prompt; --endpoint)");
  console.log("  \x1b[36mlogout\x1b[0m                   Remove the stored telemetry key");
  console.log("  \x1b[36mfleet-enroll\x1b[0m      [flags] Zero-touch MDM workstation enrollment (--rotate, --json)");
  console.log("  \x1b[36mdoctor\x1b[0m            [flags] Verify CLI keys, runtime & edge reachability (--markdown)");
  console.log("  \x1b[36mstatus\x1b[0m            [slug]  Print package downloads, release status & badges");
  console.log("  \x1b[36mcrashes\x1b[0m           [slug]  Stream live crashes (--key, --project, --tail, --json)");
  console.log("  \x1b[36mupload-sourcemaps\x1b[0m [flags] Upload .map, ProGuard mapping.txt & SymCache (.dSYM/.so/.dwarf/.sym)");
  console.log("  \x1b[36msymcache\x1b[0m          <path>  Pre-compile native DWARF/Mach-O/.dSYM/Android NDK .so into devpulse-symcache-v1");
  console.log("  \x1b[36mrelease gate\x1b[0m      [flags] Enforce --min-crash-free <pct> & --max-burn-rate <x> in CI");
  console.log("  \x1b[36mimport\x1b[0m <sentry|posthog> Migrate releases, alert rules, feature flags & historical baselines");
  console.log("      --key <apiKey>          Project telemetry API key (or DEVPULSE_API_KEY)");
  console.log("      --release <version>     Release version tag (e.g. v1.4.2)");
  console.log("      --dir <distDir>         Build output directory (default: ./dist)");
  console.log("      Keys: run `devpulse login` once. Otherwise use DEVPULSE_API_KEY (or DEVPULSE_TOKEN); --key lands in shell history.");
  console.log("  \x1b[36mhelp\x1b[0m                      Display this help manual\n");
  console.log("Examples:");
  console.log("  $ npx -y @ritualdev-lab/devpulse-cli demo --markdown");
  console.log("  $ npx @ritualdev-lab/devpulse-cli doctor --key dp_live_xxx --markdown");
  console.log("  $ devpulse upload-sourcemaps --key dp_live_xxx --release v1.2.0 --dir .next\n");
}

const args = process.argv.slice(2);
const command = args[0] || "status";
const targetSlug = args[1] || DEFAULT_SLUG;

switch (command) {
  case "init":
    handleInit();
    break;
  case "demo":
    handleDemo(args.slice(1));
    break;
  case "login":
    handleLogin(args.slice(1));
    break;
  case "logout":
    handleLogout();
    break;
  case "fleet-enroll":
    handleFleetEnroll(args.slice(1));
    break;
  case "doctor":
    handleDoctor(args.slice(1));
    break;
  case "status":
    handleStatus(targetSlug);
    break;
  case "crashes":
  case "errors":
    handleCrashes(args.slice(1));
    break;
  case "upload-sourcemaps":
    handleUploadSourcemaps(args.slice(1));
    break;
  case "symcache":
    handleSymcacheCommand(args.slice(1));
    break;
  case "release":
    handleReleaseGate(args.slice(1));
    break;
  case "import":
    handleImportCommand(args.slice(1));
    break;
  case "sourcemaps":
    handleUploadSourcemaps(args[1] === "upload" ? args.slice(2) : args.slice(1));
    break;
  case "help":
  case "--help":
  case "-h":
    handleHelp();
    break;
  default:
    console.log(`Unknown command: ${command}`);
    handleHelp();
    process.exit(1);
}
