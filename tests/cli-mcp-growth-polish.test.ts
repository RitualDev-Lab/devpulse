import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawnSync, spawn } from "node:child_process";

const ROOT = process.cwd();
const CLI_BIN = path.join(ROOT, "cli/bin/devpulse.js");
const MCP_BIN = path.join(ROOT, "packages/devpulse-mcp/index.mjs");

function runNodeAsync(args: string[], env: NodeJS.ProcessEnv): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

test("devpulse demo runs zero-config in default, --markdown, and --json modes", () => {
  const emptyConfigDir = fs.mkdtempSync(path.join(os.tmpdir(), "devpulse-demo-cfg-"));
  const env = {
    ...process.env,
    DEVPULSE_API_KEY: "",
    DEVPULSE_TOKEN: "",
    DEVPULSE_CONFIG_DIR: emptyConfigDir,
  };

  try {
    const plain = spawnSync(process.execPath, [CLI_BIN, "demo"], { env, encoding: "utf8" });
    assert.equal(plain.status, 0, plain.stderr);
    assert.match(plain.stdout, /fp_9f2a8c1d/);
    assert.match(plain.stdout, /LCP P95/);
    assert.match(plain.stdout, /Uptime/i);
    assert.match(plain.stdout, /npx -y @ritualdev-lab\/devpulse-cli init/);

    const md = spawnSync(process.execPath, [CLI_BIN, "demo", "--markdown"], { env, encoding: "utf8" });
    assert.equal(md.status, 0, md.stderr);
    assert.doesNotMatch(md.stdout, /\x1b\[/, "Markdown output must not contain ANSI escapes");
    assert.match(md.stdout, /### DevPulse Local Simulation/);
    assert.match(md.stdout, /`fp_9f2a8c1d`/);
    assert.match(md.stdout, /LCP \(P95\)/);
    assert.match(md.stdout, /30d Availability/);
    assert.match(md.stdout, /npx -y @ritualdev-lab\/devpulse-cli init/);

    const jsonRes = spawnSync(process.execPath, [CLI_BIN, "demo", "--json"], { env, encoding: "utf8" });
    assert.equal(jsonRes.status, 0, jsonRes.stderr);
    const parsed = JSON.parse(jsonRes.stdout);
    assert.equal(parsed.apiKeyRequired, false);
    assert.equal(parsed.crash.fingerprint, "fp_9f2a8c1d");
    assert.equal(typeof parsed.webVitals.lcpP95Ms, "number");
    assert.equal(typeof parsed.uptime.availability30dPct, "number");
    assert.equal(parsed.nextStep, "npx -y @ritualdev-lab/devpulse-cli init");
  } finally {
    fs.rmSync(emptyConfigDir, { recursive: true, force: true });
  }
});

test("devpulse doctor --markdown emits GitHub-ready table and masks API key", async () => {
  const emptyConfigDir = fs.mkdtempSync(path.join(os.tmpdir(), "devpulse-doctor-cfg-"));
  const server = http.createServer((req, res) => {
    if (req.url?.startsWith("/api/v1/event")) {
      const auth = req.headers.authorization || "";
      if (auth === "Bearer dp_live_secret_token_987654") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ events: [] }));
        return;
      }
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "unauthorized" }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  const endpoint = `http://127.0.0.1:${port}`;

  try {
    const okRun = await runNodeAsync(
      [CLI_BIN, "doctor", "--markdown", "--endpoint", endpoint, "--key", "dp_live_secret_token_987654"],
      { ...process.env, DEVPULSE_CONFIG_DIR: emptyConfigDir }
    );
    assert.equal(okRun.status, 0, okRun.stderr);
    assert.doesNotMatch(okRun.stdout, /\x1b\[/);
    assert.match(okRun.stdout, /### DevPulse Environment Doctor/);
    assert.match(okRun.stdout, /\| Target Endpoint \| ✅ \|/);
    assert.match(okRun.stdout, /`dp_live_secr\.\.\.`/);
    assert.ok(!okRun.stdout.includes("dp_live_secret_token_987654"), "Full API key must never be echoed");
    assert.match(okRun.stdout, /\| Edge API Ping \| ✅ \| Reachable \(HTTP 200\) \|/);
    assert.match(okRun.stdout, /\| Key Check \| ✅ \| Accepted \|/);
    assert.match(okRun.stdout, /Overall: \*\*Healthy\*\*/);

    const missingKeyRun = await runNodeAsync(
      [CLI_BIN, "doctor", "--markdown", "--endpoint", endpoint],
      {
        ...process.env,
        DEVPULSE_API_KEY: "",
        DEVPULSE_TOKEN: "",
        DEVPULSE_CONFIG_DIR: emptyConfigDir,
      }
    );
    assert.equal(missingKeyRun.status, 1);
    assert.match(missingKeyRun.stdout, /\| Telemetry Key \| ❌ \|/);
    assert.match(missingKeyRun.stdout, /Overall: \*\*Action Required\*\*/);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(emptyConfigDir, { recursive: true, force: true });
  }
});

test("devpulse-mcp reports dynamic version from package.json on initialize", async () => {
  const mcpPkg = JSON.parse(
    fs.readFileSync(path.join(ROOT, "packages/devpulse-mcp/package.json"), "utf8")
  );

  const response = await new Promise<any>((resolve, reject) => {
    const child = spawn(process.execPath, [MCP_BIN], {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, DEVPULSE_API_KEY: "" },
    });

    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`Timed out waiting for MCP initialize response. stderr=${stderr}`));
    }, 5000);

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      const line = stdout.split(/\r?\n/).find((l) => l.trim().length > 0);
      if (line) {
        clearTimeout(timer);
        child.kill();
        try {
          resolve(JSON.parse(line));
        } catch (err) {
          reject(err);
        }
      }
    });

    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });

    child.stdin.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1.0.0" } },
      }) + "\n"
    );
  });

  assert.equal(response.id, 1);
  assert.equal(response.result?.serverInfo?.name, "devpulse-mcp");
  assert.equal(response.result?.serverInfo?.version, mcpPkg.version);
});

test("published npm packages enforce public publishConfig, node >=20 engines, and verify:pack scripts", () => {
  const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.ok(typeof rootPkg.scripts["verify:pack"] === "string");

  for (const rel of [
    "packages/devpulse-js/package.json",
    "packages/devpulse-mcp/package.json",
    "packages/devpulse-next/package.json",
    "packages/devpulse-react-native/package.json",
    "cli/package.json",
  ]) {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"));
    assert.equal(pkg.publishConfig?.access, "public", `${rel} must set publishConfig.access=public`);
    assert.equal(pkg.engines?.node, ">=20.0.0", `${rel} must set engines.node=>=20.0.0`);
    assert.ok(
      typeof pkg.scripts?.["verify:pack"] === "string" && pkg.scripts["verify:pack"].includes("npm pack --dry-run"),
      `${rel} must define verify:pack`
    );
  }

  // Phase 3 Marketplace & MCP Registry manifests
  const mcpServerJson = JSON.parse(
    fs.readFileSync(path.join(ROOT, "packages/devpulse-mcp/server.json"), "utf8")
  );
  assert.equal(mcpServerJson.packages?.[0]?.identifier, "@ritualdev-lab/devpulse-mcp");
  assert.ok(fs.existsSync(path.join(ROOT, "packages/devpulse-mcp/smithery.yaml")));
  assert.ok(fs.existsSync(path.join(ROOT, "packages/devpulse-mcp/glama.json")));
  const actionYml = fs.readFileSync(path.join(ROOT, ".github/actions/devpulse-action/action.yml"), "utf8");
  assert.ok(actionYml.includes("branding:"));
});
