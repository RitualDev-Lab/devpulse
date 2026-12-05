// Renders the sticky PR comment for the DevPulse release gate action.
// Inputs come from the environment so no secrets or raw shell text are interpolated:
//   GATE_VERDICT_FILE  path to the CLI --json output (may be missing or unparseable)
//   GATE_CLI_STATUS    CLI exit status
//   GATE_RELEASE       requested release input (may be empty)
//   GATE_MIN_CRASH_FREE, GATE_MAX_BURN_RATE  thresholds requested by the workflow
/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require("fs");

const MARKER = "<!-- devpulse-release-gate -->";

function readVerdict(file) {
  if (!file) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

// Inline code spans cannot hold backslash escapes, so strip the characters that would end them.
function codeSpan(value) {
  return String(value ?? "").replace(/[\r\n`]+/g, " ").slice(0, 120);
}

// Keep user-controlled text (release names, API reasons) from breaking the table or pinging users.
function escapeMd(value) {
  return String(value ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/[`|<>@\\[\]]/g, (c) => `\\${c}`)
    .slice(0, 300);
}

function render(env) {
  const verdict = readVerdict(env.GATE_VERDICT_FILE);
  const cliStatus = env.GATE_CLI_STATUS || "unknown";
  const passed = Boolean(verdict && verdict.passed === true && cliStatus === "0");
  const lines = [MARKER];

  if (!verdict) {
    lines.push("## DevPulse Release Gate: ⚠️ NOT EVALUATED", "");
    lines.push(
      `No verdict was returned by the DevPulse CLI (exit status \`${codeSpan(cliStatus)}\`). ` +
        "Check the workflow log for the error. The gate fails closed."
    );
    return lines.join("\n") + "\n";
  }

  const minCrashFree = typeof verdict.minCrashFreePercent === "number" ? verdict.minCrashFreePercent : env.GATE_MIN_CRASH_FREE;
  const maxBurnRate = typeof verdict.maxBurnRate === "number" ? verdict.maxBurnRate : env.GATE_MAX_BURN_RATE;
  const reasons = Array.isArray(verdict.reasons) ? verdict.reasons : [];
  const unverified = reasons.some((r) => /cannot be verified/i.test(String(r)));
  const crashFree = typeof verdict.crashFreeRate === "number" ? verdict.crashFreeRate : null;
  const burn = typeof verdict.burnRate1h === "number" ? verdict.burnRate1h : null;

  const crashResult = unverified
    ? "⚠️ unverified"
    : crashFree !== null && crashFree >= Number(minCrashFree)
      ? "✅"
      : "❌";
  const burnResult = burn !== null && burn <= Number(maxBurnRate) ? "✅" : "❌";

  const title = passed ? "✅ PASSED" : "❌ BLOCKED";
  lines.push(`## DevPulse Release Gate: ${title}`, "");
  lines.push(`Release: \`${codeSpan(verdict.version || env.GATE_RELEASE || "latest")}\``);
  lines.push(`CLI exit status: \`${codeSpan(cliStatus)}\``, "");
  lines.push("| SLO check | Observed | Threshold | Result |", "| --- | --- | --- | --- |");
  lines.push(
    `| Crash-free sessions | ${crashFree !== null && !unverified ? `${crashFree}%` : "unknown"} | ≥ ${escapeMd(minCrashFree)}% | ${crashResult} |`
  );
  lines.push(
    `| 1h error-budget burn rate | ${burn !== null ? `${burn}x` : "unknown"} | ≤ ${escapeMd(maxBurnRate)}x | ${burnResult} |`,
    ""
  );
  if (reasons.length) {
    lines.push("**Blocking reasons**", "");
    for (const reason of reasons) lines.push(`- ${escapeMd(reason)}`);
    lines.push("");
  }
  return lines.join("\n") + "\n";
}

if (require.main === module) {
  process.stdout.write(render(process.env));
}

module.exports = { render, escapeMd };
