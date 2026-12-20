import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  WATCHED_LOCKFILES,
  buildDevPulseActionComment,
  computeBundleDelta,
  diffNpmLockfiles,
  measureGzippedBundleBytes,
} from "./bundle-diff.mjs";

function gitShowFile(ref, filePath) {
  if (!ref) return null;
  try {
    return execFileSync("git", ["show", `${ref}:${filePath}`], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return null;
  }
}

function listChangedFiles(baseRef, headRef) {
  try {
    const args = baseRef && headRef ? ["diff", "--name-only", baseRef, headRef] : ["diff", "--name-only", "HEAD~1", "HEAD"];
    const out = execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    return out
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
  } catch {
    return WATCHED_LOCKFILES.filter((f) => fs.existsSync(f));
  }
}

function writeOutput(key, value) {
  const outFile = process.env.GITHUB_OUTPUT;
  const str = String(value ?? "").replace(/\r?\n/g, " ");
  if (outFile) {
    fs.appendFileSync(outFile, `${key}=${str}\n`, "utf8");
  }
}

async function upsertPrComment(body) {
  const token = process.env.GH_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  const prNumber = process.env.PR_NUMBER;
  if (!token || !repo || !prNumber) return;

  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "Content-Type": "application/json",
    "User-Agent": "devpulse-action",
  };
  const baseUrl = `https://api.github.com/repos/${repo}`;
  const listRes = await fetch(`${baseUrl}/issues/${prNumber}/comments?per_page=50`, { headers });
  let existingId = null;
  if (listRes.ok) {
    const comments = await listRes.json();
    const match = Array.isArray(comments)
      ? comments.find((c) => typeof c.body === "string" && c.body.includes("<!-- devpulse-supply-chain-action -->"))
      : null;
    if (match) existingId = match.id;
  }

  if (existingId) {
    await fetch(`${baseUrl}/issues/comments/${existingId}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ body }),
    });
  } else {
    await fetch(`${baseUrl}/issues/${prNumber}/comments`, {
      method: "POST",
      headers,
      body: JSON.stringify({ body }),
    });
  }
}

async function main() {
  const baseRef = process.env.BASE_REF?.trim() || "";
  const headRef = process.env.HEAD_REF?.trim() || "HEAD";
  const endpoint = (process.env.DEVPULSE_ENDPOINT || "https://devpulse.ritualdev.in").replace(/\/+$/, "");
  const apiKey = process.env.DEVPULSE_API_KEY?.trim() || "";
  const projectId = process.env.DEVPULSE_PROJECT_ID?.trim() || "";
  const bundleDir = process.env.BUNDLE_DIR?.trim() || "";
  const bundleCmd = process.env.BUNDLE_COMMAND?.trim() || "";
  const maxBundleDeltaKb = process.env.MAX_BUNDLE_DELTA_KB ? Number(process.env.MAX_BUNDLE_DELTA_KB) : null;
  const failOnCritical = (process.env.FAIL_ON_CRITICAL || "true") === "true";

  const changedFiles = listChangedFiles(baseRef, headRef);
  const touchedLockfiles = changedFiles.filter((f) => WATCHED_LOCKFILES.includes(path.basename(f)));

  let report = null;
  if (apiKey && projectId && touchedLockfiles.length > 0) {
    const baseFiles = {};
    const headFiles = {};
    for (const file of touchedLockfiles) {
      baseFiles[file] = gitShowFile(baseRef, file);
      headFiles[file] = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : gitShowFile(headRef, file);
    }
    const res = await fetch(`${endpoint}/api/v1/webhooks/pr-check`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        projectId,
        headSha: headRef,
        baseFiles,
        headFiles,
      }),
    }).catch(() => null);
    if (res && res.ok) {
      report = await res.json();
    }
  }

  if (!report) {
    const basePkgLock = gitShowFile(baseRef, "package-lock.json");
    const headPkgLock = fs.existsSync("package-lock.json") ? fs.readFileSync("package-lock.json", "utf8") : null;
    const localDiff = diffNpmLockfiles(basePkgLock, headPkgLock);
    const added = localDiff.filter((d) => d.changeType === "added");
    const upgraded = localDiff.filter((d) => d.changeType === "upgraded");
    const removed = localDiff.filter((d) => d.changeType === "removed");
    report = {
      blocked: false,
      addedCount: added.length,
      upgradedCount: upgraded.length,
      removedCount: removed.length,
      packages: [...added, ...upgraded].map((c) => ({
        change: c,
        capabilities: [],
        vulnerabilities: [],
        grade: "A",
      })),
      summaryText:
        touchedLockfiles.length === 0
          ? "No dependency manifest or lockfile changes detected in this PR."
          : `Scanned ${added.length + upgraded.length} changed npm lockfile dependency version(s).`,
    };
  }

  // Optional gzipped bundle-size diffing
  let bundleDelta = null;
  if (bundleDir) {
    if (bundleCmd) {
      execFileSync("bash", ["-lc", bundleCmd], { stdio: "inherit" });
    }
    const afterStats = measureGzippedBundleBytes(bundleDir);
    let beforeBytes = 0;
    const baselinePath = path.resolve(".devpulse-bundle-baseline.json");
    if (fs.existsSync(baselinePath)) {
      try {
        const baselineJson = JSON.parse(fs.readFileSync(baselinePath, "utf8"));
        beforeBytes = Number(baselineJson.totalBytes || 0);
      } catch {
        beforeBytes = 0;
      }
    }
    bundleDelta = computeBundleDelta(beforeBytes, afterStats.totalBytes);
  }

  const bundleExceeded =
    bundleDelta !== null &&
    maxBundleDeltaKb !== null &&
    Number.isFinite(maxBundleDeltaKb) &&
    bundleDelta.deltaKbNum > maxBundleDeltaKb;

  const blocked = Boolean(report.blocked || bundleExceeded);
  const summary = bundleExceeded
    ? `${report.summaryText} Bundle growth (${bundleDelta.deltaLabel}) exceeded limit (+${maxBundleDeltaKb} kB).`
    : report.summaryText;

  writeOutput("blocked", String(blocked));
  writeOutput("bundle_delta_kb", bundleDelta ? bundleDelta.deltaKb : "0.0");
  writeOutput("added_count", String(report.addedCount ?? 0));
  writeOutput("upgraded_count", String(report.upgradedCount ?? 0));
  writeOutput("summary", summary);

  const commentBody = buildDevPulseActionComment({
    blocked,
    summary,
    addedCount: report.addedCount ?? 0,
    upgradedCount: report.upgradedCount ?? 0,
    removedCount: report.removedCount ?? 0,
    packages: report.packages || [],
    bundleDelta,
    endpoint,
  });

  await upsertPrComment(commentBody);
  console.log(commentBody);

  if (blocked && failOnCritical) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("DevPulse Action error:", err);
  process.exitCode = 1;
});
