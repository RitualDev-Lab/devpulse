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
const { readCredentials, writeCredentials, deleteCredentials, resolveApiKey, isWellFormedKey, readSecret, credentialsPath } = require("../lib/credentials");

const DEFAULT_HOST = process.env.DEVPULSE_HOST || readCredentials()?.endpoint || "https://devpulse.ritualdev.in";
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
const BOOLEAN_FLAGS = new Set(["json", "tail", "no-symcache"]);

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
      entry.name.endsWith(".symcache.json")
    ) {
      acc.push({ kind: "json", fullPath: full, relPath: rel });
    } else if (
      entry.name.endsWith(".dwarf") ||
      entry.name.endsWith(".debug") ||
      entry.name.endsWith(".elf")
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

async function handleDoctor(rawArgs) {
  printHeader();
  const flags = parseFlags(rawArgs);
  const endpoint = (flags.endpoint || DEFAULT_HOST).replace(/\/$/, "");
  const apiKey = resolveApiKey(flags.key);
  let failed = !apiKey;
  console.log("🩺 Running DevPulse Environment Doctor...\n");
  console.log(`   • Target Endpoint : ${endpoint}`);
  console.log(`   • Telemetry Key   : ${apiKey ? apiKey.slice(0, 12) + "..." : "❌ Missing (run devpulse login or set DEVPULSE_API_KEY)"}`);
  console.log(`   • Node Runtime    : ${process.version}`);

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
      console.log(`   • Edge API Ping   : ❌ Server error (HTTP ${res.status})`);
    } else {
      console.log(`   • Edge API Ping   : ✅ Reachable (HTTP ${res.status})`);
    }
    if (!apiKey) {
      console.log("   • Key Check       : ⚠️ Skipped (no key)");
    } else if (res.ok) {
      console.log("   • Key Check       : ✅ Accepted");
    } else {
      failed = true;
      console.log(`   • Key Check       : ❌ Rejected (HTTP ${res.status}); verify the key and its read scope`);
    }
  } catch (err) {
    failed = true;
    console.log(`   • Edge API Ping   : ❌ Unreachable (${err.message})`);
    console.log("   • Key Check       : ⚠️ Skipped (endpoint unreachable)");
  }
  console.log("");
  if (failed) process.exitCode = 1;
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
  console.log("  \x1b[36mlogin\x1b[0m             [flags] Store a telemetry key locally (hidden prompt; --endpoint)");
  console.log("  \x1b[36mlogout\x1b[0m                   Remove the stored telemetry key");
  console.log("  \x1b[36mdoctor\x1b[0m            [flags] Verify CLI keys, runtime & edge reachability");
  console.log("  \x1b[36mstatus\x1b[0m            [slug]  Print package downloads, release status & badges");
  console.log("  \x1b[36mcrashes\x1b[0m           [slug]  Stream live crashes (--key, --project, --tail, --json)");
  console.log("  \x1b[36mupload-sourcemaps\x1b[0m [flags] Upload .map & pre-compiled SymCache (.dSYM/.dwarf) files");
  console.log("  \x1b[36msymcache\x1b[0m          <path>  Pre-compile native DWARF/Mach-O/.dSYM binary into devpulse-symcache-v1");
  console.log("  \x1b[36mrelease gate\x1b[0m      [flags] Enforce --min-crash-free <pct> & --max-burn-rate <x> in CI");
  console.log("      --key <apiKey>          Project telemetry API key (or DEVPULSE_API_KEY)");
  console.log("      --release <version>     Release version tag (e.g. v1.4.2)");
  console.log("      --dir <distDir>         Build output directory (default: ./dist)");
  console.log("      Keys: run `devpulse login` once. Otherwise use DEVPULSE_API_KEY (or DEVPULSE_TOKEN); --key lands in shell history.");
  console.log("  \x1b[36mhelp\x1b[0m                      Display this help manual\n");
  console.log("Examples:");
  console.log("  $ npx @ritualdev-lab/devpulse-cli doctor --key dp_live_xxx");
  console.log("  $ devpulse upload-sourcemaps --key dp_live_xxx --release v1.2.0 --dir .next\n");
}

const args = process.argv.slice(2);
const command = args[0] || "status";
const targetSlug = args[1] || DEFAULT_SLUG;

switch (command) {
  case "init":
    handleInit();
    break;
  case "login":
    handleLogin(args.slice(1));
    break;
  case "logout":
    handleLogout();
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
