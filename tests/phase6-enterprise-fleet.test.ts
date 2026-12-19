import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { eq } from "drizzle-orm";

const require = createRequire(import.meta.url);

// Safe placeholder DB env for transitive @/db imports during unit test initialization
process.env.TURSO_DATABASE_URL ||= "http://127.0.0.1:0";
process.env.TURSO_AUTH_TOKEN ||= "test-token";

import * as schema from "../src/db/schema";
import {
  buildEnterpriseSigningCommands,
  buildLinuxMdmArtifacts,
  buildMacosMdmArtifacts,
  buildManagedJsonString,
  buildSelfHostLaunchers,
  buildWindowsIntuneScript,
  MANAGED_CONFIG_OS_PATHS,
} from "../src/lib/fleet/mdm-payloads";

const { initDb } = require("../src/db/setup") as typeof import("../src/db/setup");
const { ensurePhase4Schema } = require("../src/db/ensure-phase4-schema") as typeof import("../src/db/ensure-phase4-schema");
const { hashApiKey } = require("../src/lib/security/api-keys") as typeof import("../src/lib/security/api-keys");
const {
  buildDefaultOrgPolicy,
  normalizeOrgPolicyInput,
} = require("../src/lib/security/org-policy") as typeof import("../src/lib/security/org-policy");

const cliCreds = require("../cli/lib/credentials.js") as {
  credentialsPath: () => string;
  readCredentials: () => { apiKey: string; endpoint?: string; deviceId?: string; policy?: Record<string, unknown> } | null;
  readManagedConfig: () => { path: string; orgEnrollmentToken: string; endpoint?: string; policy?: Record<string, unknown> } | null;
  ensureFleetEnrolled: (opts?: {
    endpoint?: string;
    cliVersion?: string;
    rotateKey?: boolean;
  }) => Promise<{
    status: string;
    apiKey?: string;
    deviceId?: string;
    policy?: Record<string, unknown> | null;
  }>;
};

function makeDynamicToken(prefix: string): string {
  return `${prefix}${crypto.randomBytes(16).toString("hex")}`;
}

test("MDM zero-touch payload generators emit OS-specific paths, mobileconfig, Intune ps1, Ansible YAML, and self-host launchers", () => {
  const token = makeDynamicToken("dp_enroll_");
  const policy = buildDefaultOrgPolicy("org_acme");
  const opts = {
    orgEnrollmentToken: token,
    endpoint: "https://telemetry.acme.internal/",
    organizationId: "org_acme",
    organizationName: "Acme Corp",
    projectId: "proj_core",
    projectSlug: "acme-core",
    policy,
  };

  const managedJson = buildManagedJsonString(opts);
  const parsedManaged = JSON.parse(managedJson);
  assert.equal(parsedManaged.endpoint, "https://telemetry.acme.internal");
  assert.equal(parsedManaged.orgEnrollmentToken, token);
  assert.equal(parsedManaged.policy.enforcePiiScrubbing, true);

  const macos = buildMacosMdmArtifacts(opts);
  assert.ok(macos.mobileconfigXml.includes("<!DOCTYPE plist"));
  assert.ok(macos.mobileconfigXml.includes("Acme Corp"));
  const b64Match = macos.mobileconfigXml.match(/<key>ManagedJsonBase64<\/key>\s*<string>([^<]+)<\/string>/);
  assert.ok(b64Match, "mobileconfig should embed ManagedJsonBase64");
  assert.equal(Buffer.from(b64Match[1], "base64").toString("utf8"), managedJson);
  assert.ok(macos.installScriptSh.includes(MANAGED_CONFIG_OS_PATHS.macos));
  assert.ok(macos.installScriptSh.includes("devpulse doctor --markdown"));

  const win = buildWindowsIntuneScript(opts);
  assert.ok(win.includes(MANAGED_CONFIG_OS_PATHS.windows));
  assert.ok(win.includes("winget install"));
  assert.ok(win.includes("devpulse doctor --markdown"));

  const linux = buildLinuxMdmArtifacts(opts);
  assert.ok(linux.curlScriptSh.includes(MANAGED_CONFIG_OS_PATHS.linux));
  assert.ok(linux.ansibleYaml.includes("ansible.builtin.copy"));
  assert.ok(linux.ansibleYaml.includes(MANAGED_CONFIG_OS_PATHS.linux));

  const launchers = buildSelfHostLaunchers("https://telemetry.acme.internal/");
  assert.ok(launchers.cloudflareDeployUrl.startsWith("https://deploy.workers.cloudflare.com/"));
  assert.ok(launchers.dockerOneLinerSh.includes("scripts/install-selfhost.sh"));
  assert.ok(launchers.helmOciInstallCmd.includes("oci://ghcr.io/ritualdev-lab/charts/devpulse"));
  assert.ok(launchers.helmOciInstallCmd.includes("telemetry.acme.internal"));
  assert.ok(launchers.helmAirgapInstallCmd.includes("networkPolicy.airgappedZeroEgress=true"));

  assert.ok(macos.installScriptSh.includes("npm audit signatures"));
  assert.ok(win.includes("SecurityProtocolType]::Tls12"));
  assert.ok(linux.curlScriptSh.includes("npm audit signatures"));

  const signing = buildEnterpriseSigningCommands("1.0.2");
  assert.ok(signing.macosMobileconfigSignCmd.includes("security cms -S"));
  assert.ok(signing.macosPkgSignCmd.includes("productsign"));
  assert.ok(signing.windowsAuthenticodeCmd.includes("Set-AuthenticodeSignature"));
  assert.ok(signing.helmOciCosignVerifyCmd.includes("cosign verify ghcr.io/ritualdev-lab/charts/devpulse:1.0.2"));
});

test("normalizeOrgPolicyInput validates approved preset, modules, MCP allowlist, and GitHub org sync", () => {
  const valid = normalizeOrgPolicyInput("org_acme", {
    enforcePiiScrubbing: true,
    approvedPreset: "mcp",
    approvedModules: ["overview", "mcp", "defense", "unknown_ignored_module"],
    mcpAllowedTools: ["query_crashes", "list_projects"],
    autoSyncGithubOrg: true,
    githubOrgLogin: "@RitualDev-Lab",
  });

  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.policy.approvedPreset, "mcp");
    assert.ok(valid.policy.approvedModules.includes("mcp"));
    assert.ok(valid.policy.approvedModules.includes("defense"));
    assert.deepEqual(valid.policy.mcpAllowedTools, ["query_crashes", "list_projects"]);
    assert.equal(valid.policy.autoSyncGithubOrg, true);
    assert.equal(valid.policy.githubOrgLogin, "RitualDev-Lab");
  }

  const invalid = normalizeOrgPolicyInput("org_acme", {
    mcpAllowedTools: "not-an-array-or-valid-object",
  });
  assert.equal(invalid.ok, false);
});

test("in-memory SQLite schema supports fleet enrollment tokens, device inventory, revocation cascade, and org_policies", async () => {
  const client = createClient({ url: ":memory:" });
  await initDb(client as never);
  await ensurePhase4Schema(client as never);
  const memDb = drizzle(client, { schema });

  const now = new Date().toISOString();
  const projectKey = makeDynamicToken("dp_live_");
  await client.execute({
    sql: `INSERT INTO users (id, github_username, created_at) VALUES (?, ?, ?)`,
    args: ["usr_cto_1", "cto-admin", now],
  });
  await client.execute({
    sql: `INSERT INTO organizations (id, name, slug, owner_user_id, created_at) VALUES (?, ?, ?, ?, ?)`,
    args: ["org_fleet_1", "Fleet Corp", "fleet-corp", "usr_cto_1", now],
  });
  await client.execute({
    sql: `INSERT INTO projects (id, user_id, organization_id, name, slug, telemetry_api_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    args: ["proj_fleet_1", "usr_cto_1", "org_fleet_1", "Fleet Core", "fleet-core", projectKey, now],
  });

  const enrollRaw = makeDynamicToken("dp_enroll_");
  const enrollHash = await hashApiKey(enrollRaw);
  await memDb.insert(schema.fleetEnrollmentTokens).values({
    id: "fen_1",
    organizationId: "org_fleet_1",
    projectId: "proj_fleet_1",
    createdByUserId: "usr_cto_1",
    label: "Corporate Laptops",
    tokenPrefix: enrollRaw.slice(0, 14) + "...",
    tokenHash: enrollHash,
    maxDevices: 1000,
    status: "active",
    createdAt: now,
  });

  const machineRaw = makeDynamicToken("dp_live_");
  const machineHash = await hashApiKey(machineRaw);
  await memDb.insert(schema.telemetryKeys).values({
    id: "key_machine_1",
    projectId: "proj_fleet_1",
    createdByUserId: "usr_cto_1",
    name: "Fleet: mbp-01",
    keyPrefix: machineRaw.slice(0, 12) + "...",
    keyHash: machineHash,
    scope: "ingest_only",
    status: "active",
    createdAt: now,
  });

  await memDb.insert(schema.fleetDevices).values({
    id: "fdev_1",
    organizationId: "org_fleet_1",
    projectId: "proj_fleet_1",
    enrollmentTokenId: "fen_1",
    telemetryKeyId: "key_machine_1",
    hostname: "mbp-01.corp.local",
    osPlatform: "darwin",
    osVersion: "15.2",
    arch: "arm64",
    cliVersion: "1.0.2",
    status: "active",
    lastSeenAt: now,
    enrolledAt: now,
  });

  // Simulate remote 1-click revoke of laptop + machine key
  await memDb
    .update(schema.fleetDevices)
    .set({ status: "revoked", revokedAt: now })
    .where(eq(schema.fleetDevices.id, "fdev_1"));
  await memDb
    .update(schema.telemetryKeys)
    .set({ status: "revoked", revokedAt: now })
    .where(eq(schema.telemetryKeys.id, "key_machine_1"));

  const [revokedDevice] = await memDb
    .select()
    .from(schema.fleetDevices)
    .where(eq(schema.fleetDevices.id, "fdev_1"));
  const [revokedKey] = await memDb
    .select()
    .from(schema.telemetryKeys)
    .where(eq(schema.telemetryKeys.id, "key_machine_1"));

  assert.equal(revokedDevice.status, "revoked");
  assert.equal(revokedKey.status, "revoked");

  await memDb.insert(schema.orgPolicies).values({
    organizationId: "org_fleet_1",
    enforcePiiScrubbing: true,
    approvedPreset: "saas",
    approvedModulesJson: JSON.stringify(["overview", "crashes"]),
    autoSyncGithubOrg: true,
    githubOrgLogin: "fleet-corp",
    updatedByUserId: "usr_cto_1",
    updatedAt: now,
  });
  const [storedPolicy] = await memDb
    .select()
    .from(schema.orgPolicies)
    .where(eq(schema.orgPolicies.organizationId, "org_fleet_1"));
  assert.equal(storedPolicy.enforcePiiScrubbing, true);
  assert.equal(storedPolicy.githubOrgLogin, "fleet-corp");

  client.close();
});

test("CLI ensureFleetEnrolled discovers managed.json, posts enrollment once, and caches machine key + policy", async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "devpulse-fleet-cli-"));
  const managedFile = path.join(tempRoot, "managed.json");
  const configDir = path.join(tempRoot, "config");

  const enrollToken = makeDynamicToken("dp_enroll_");
  const returnedMachineKey = makeDynamicToken("dp_live_");
  const rotatedMachineKey = makeDynamicToken("dp_live_");

  const receivedBodies: Array<Record<string, unknown>> = [];

  const server = http.createServer((req, res) => {
    if (req.method === "POST" && req.url === "/api/v1/fleet/enroll") {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        receivedBodies.push(parsed);
        const keyToSend = parsed.rotateKey ? rotatedMachineKey : returnedMachineKey;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            enrolled: true,
            deviceId: "fdev_cli_test",
            organizationId: "org_cli_test",
            organizationName: "CLI Test Org",
            projectId: "proj_cli_test",
            machineApiKey: keyToSend,
            policy: { enforcePiiScrubbing: true, approvedPreset: "mcp" },
          })
        );
      });
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as net.AddressInfo).port;
  const endpoint = `http://127.0.0.1:${port}`;

  fs.writeFileSync(
    managedFile,
    JSON.stringify({
      version: 1,
      endpoint,
      organizationId: "org_cli_test",
      projectId: "proj_cli_test",
      orgEnrollmentToken: enrollToken,
      policy: { enforcePiiScrubbing: true, approvedPreset: "mcp" },
    }),
    "utf8"
  );

  const prevConfigDir = process.env.DEVPULSE_CONFIG_DIR;
  const prevManaged = process.env.DEVPULSE_MANAGED_CONFIG;
  process.env.DEVPULSE_CONFIG_DIR = configDir;
  process.env.DEVPULSE_MANAGED_CONFIG = managedFile;

  try {
    const managed = cliCreds.readManagedConfig();
    assert.ok(managed);
    assert.equal(managed.orgEnrollmentToken, enrollToken);
    assert.equal(managed.endpoint, endpoint);

    const first = await cliCreds.ensureFleetEnrolled({ cliVersion: "1.0.2" });
    assert.equal(first.status, "enrolled");
    assert.equal(first.apiKey, returnedMachineKey);
    assert.equal(receivedBodies.length, 1);
    assert.equal(receivedBodies[0]?.orgEnrollmentToken, enrollToken);

    const stored = cliCreds.readCredentials();
    assert.ok(stored);
    assert.equal(stored.apiKey, returnedMachineKey);
    assert.equal(stored.deviceId, "fdev_cli_test");

    // Second call uses cached machine credentials without re-enrolling
    const second = await cliCreds.ensureFleetEnrolled({ cliVersion: "1.0.2" });
    assert.equal(second.status, "already-enrolled");
    assert.equal(second.apiKey, returnedMachineKey);
    assert.equal(receivedBodies.length, 1);

    // Explicit rotateKey issues fresh key
    const rotated = await cliCreds.ensureFleetEnrolled({ cliVersion: "1.0.2", rotateKey: true });
    assert.equal(rotated.status, "enrolled");
    assert.equal(rotated.apiKey, rotatedMachineKey);
    assert.equal(receivedBodies.length, 2);
  } finally {
    if (prevConfigDir === undefined) delete process.env.DEVPULSE_CONFIG_DIR;
    else process.env.DEVPULSE_CONFIG_DIR = prevConfigDir;

    if (prevManaged === undefined) delete process.env.DEVPULSE_MANAGED_CONFIG;
    else process.env.DEVPULSE_MANAGED_CONFIG = prevManaged;

    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("enterprise installer packager emits verified scripts, SHA256SUMS, and CI workflows include Helm OCI + release signing", () => {
  const tempOut = fs.mkdtempSync(path.join(os.tmpdir(), "devpulse-ent-pkg-"));
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  try {
    execFileSync(
      process.execPath,
      [path.join(rootDir, "scripts", "package-enterprise-installers.mjs"), "--out-dir", tempOut, "--version", "1.0.2"],
      { stdio: "pipe" }
    );

    const manifestPath = path.join(tempOut, "enterprise-installers.manifest.json");
    const sumsPath = path.join(tempOut, "SHA256SUMS.installers.txt");
    assert.ok(fs.existsSync(manifestPath));
    assert.ok(fs.existsSync(sumsPath));

    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
      version: string;
      helmChartOci: string;
      artifacts: Array<{ filename: string; sha256: string; bytes: number }>;
    };
    assert.equal(manifest.version, "1.0.2");
    assert.equal(manifest.helmChartOci, "oci://ghcr.io/ritualdev-lab/charts/devpulse:1.0.2");
    assert.ok(manifest.artifacts.length >= 5);

    const sumsLines = fs.readFileSync(sumsPath, "utf8").trim().split(/\r?\n/);
    assert.equal(sumsLines.length, manifest.artifacts.length);
    for (const item of manifest.artifacts) {
      const actualHash = crypto
        .createHash("sha256")
        .update(fs.readFileSync(path.join(tempOut, item.filename)))
        .digest("hex");
      assert.equal(item.sha256, actualHash);
      assert.ok(sumsLines.some((line) => line.startsWith(actualHash) && line.endsWith(item.filename)));
    }

    const publishGhcr = fs.readFileSync(path.join(rootDir, ".github", "workflows", "publish-ghcr.yml"), "utf8");
    assert.ok(publishGhcr.includes("helm-ghcr:"));
    assert.ok(publishGhcr.includes("oci://ghcr.io/${OWNER_LOWER}/charts"));
    assert.ok(publishGhcr.includes("cosign sign --yes"));

    const slsaRelease = fs.readFileSync(path.join(rootDir, ".github", "workflows", "slsa-release.yml"), "utf8");
    assert.ok(slsaRelease.includes("scripts/package-enterprise-installers.mjs"));
    assert.ok(slsaRelease.includes("dist/enterprise-installers/*"));
    assert.ok(slsaRelease.includes("macos-pkg-installer:"));
    assert.ok(slsaRelease.includes("windows-signed-installer:"));
  } finally {
    fs.rmSync(tempOut, { recursive: true, force: true });
  }
});

test("ensurePhase4Schema heals missing error_events.assigned_to and legacy audit_logs_user_seq_chain_idx", async () => {
  const client = createClient({ url: ":memory:" });
  await client.execute(`
    CREATE TABLE error_events (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      error_name TEXT NOT NULL,
      message TEXT NOT NULL,
      stack_trace TEXT,
      runtime TEXT DEFAULT 'node' NOT NULL,
      version TEXT,
      os TEXT,
      environment TEXT DEFAULT 'production',
      status TEXT DEFAULT 'unresolved' NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    )
  `);
  await client.execute(`
    CREATE TABLE audit_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      actor_username TEXT NOT NULL,
      organization_id TEXT,
      project_id TEXT,
      action TEXT NOT NULL,
      resource_type TEXT NOT NULL,
      resource_id TEXT,
      status TEXT DEFAULT 'success' NOT NULL,
      ip_address TEXT,
      user_agent TEXT,
      metadata_json TEXT,
      seq INTEGER DEFAULT 0 NOT NULL,
      prev_hash TEXT,
      entry_hash TEXT,
      chain_version INTEGER DEFAULT 0 NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    )
  `);
  await client.execute(`
    CREATE TABLE crash_issues (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      fingerprint TEXT NOT NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'unresolved',
      event_count INTEGER NOT NULL DEFAULT 1,
      first_seen TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      last_seen TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    )
  `);
  await client.execute(`
    CREATE TABLE alert_rules (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      name TEXT NOT NULL,
      metric TEXT NOT NULL,
      threshold REAL NOT NULL,
      enabled INTEGER DEFAULT 1 NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    )
  `);
  await client.execute(`
    CREATE TABLE projects (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      slug TEXT NOT NULL,
      telemetry_api_key TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    )
  `);
  // Legacy user seq index missing `AND organization_id IS NULL`
  await client.execute(
    `CREATE UNIQUE INDEX audit_logs_user_seq_chain_idx ON audit_logs (user_id, seq) WHERE chain_version > 0`
  );
  await client.execute(
    `INSERT INTO audit_logs (id, user_id, actor_username, organization_id, action, resource_type, seq, chain_version) VALUES ('aud_personal_1', 'usr_1', 'alice', NULL, 'project.created', 'project', 1, 2)`
  );

  await ensurePhase4Schema(client as never);

  const errCols = await client.execute("PRAGMA table_info(error_events)");
  const errColNames = new Set(errCols.rows.map((r) => String(r.name)));
  assert.ok(errColNames.has("assigned_to"));
  assert.ok(errColNames.has("fingerprint"));
  assert.ok(errColNames.has("pending_symbolication"));

  // Org-scoped seq=1 must succeed alongside personal seq=1 for the same user_id
  await client.execute(
    `INSERT INTO audit_logs (id, user_id, actor_username, organization_id, action, resource_type, seq, chain_version) VALUES ('aud_org_1', 'usr_1', 'alice', 'org_1', 'org.policy_updated', 'org_policy', 1, 2)`
  );

  const idxRows = await client.execute(
    `SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'audit_logs'`
  );
  const byName = new Map(idxRows.rows.map((r) => [String(r.name), String(r.sql || "")]));
  assert.match(byName.get("audit_logs_user_seq_chain_idx") || "", /organization_id\s+is\s+null/i);
  assert.match(byName.get("audit_logs_org_seq_chain_idx") || "", /organization_id\s+is\s+not\s+null/i);
});
