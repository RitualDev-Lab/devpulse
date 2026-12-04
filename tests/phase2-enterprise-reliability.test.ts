import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  computeIncidentSlaDeadlines,
  evaluateIncidentSlaStatus,
  generatePostmortemDraft,
} from "../src/lib/incidents/sla";
import { maskWebhookTarget } from "../src/lib/alerts/mask";
import { assessDeployCrashRegression } from "../src/lib/deployments/assessment";
import {
  decryptSecret,
  encryptSecret,
  isEncryptedValue,
  rotateSecretCiphertext,
} from "../src/lib/security/crypto";
import {
  computeAuditEntryHash,
  verifyAuditChainWithCheckpoint,
  type AuditChainRow,
} from "../src/lib/security/audit-chain";

test("incident SLA evaluation tracks ack deadlines, breaches, and postmortem generation", () => {
  const createdMs = Date.parse("2026-12-01T10:00:00.000Z");
  const { slaAckDeadlineAt, slaResolveDeadlineAt } = computeIncidentSlaDeadlines({
    severity: "critical",
    ackTimeoutMinutes: 10,
    createdAtMs: createdMs,
  });

  const pending = evaluateIncidentSlaStatus(
    {
      status: "triggered",
      lifecycleState: "open",
      slaAckDeadlineAt,
      slaResolveDeadlineAt,
      slaBreached: false,
      createdAt: "2026-12-01T10:00:00.000Z",
    },
    createdMs + 5 * 60_000
  );
  assert.equal(pending.slaBreached, false);
  assert.equal(pending.phase, "ack_due");

  const breached = evaluateIncidentSlaStatus(
    {
      status: "triggered",
      lifecycleState: "open",
      slaAckDeadlineAt,
      slaResolveDeadlineAt,
      slaBreached: false,
      createdAt: "2026-12-01T10:00:00.000Z",
    },
    createdMs + 15 * 60_000
  );
  assert.equal(breached.slaBreached, true);
  assert.equal(breached.phase, "breached");

  const draft = generatePostmortemDraft({
    projectName: "DevPulse Core",
    incident: {
      id: "inc_test123",
      title: "API Checkout Error Spike",
      source: "alert_rule",
      severity: "critical",
      triggerValue: "14 crashes / 5m",
      lifecycleState: "resolved",
      ownerUsername: "alice",
      slaBreached: false,
      createdAt: "2026-12-01T10:00:00.000Z",
      acknowledgedAt: "2026-12-01T10:03:00.000Z",
      acknowledgedBy: "alice",
      mitigatedAt: "2026-12-01T10:08:00.000Z",
      resolvedAt: "2026-12-01T10:15:00.000Z",
    },
    recentDeploys: [
      {
        version: "v2.4.1",
        commitSha: "abcdef1234567",
        deployedAt: "2026-12-01T09:56:00.000Z",
        provider: "github_actions",
      },
    ],
    topIssues: [{ errorName: "TypeError", occurrenceCount: 14, fingerprint: "fp_1234567890abcdef" }],
  });

  assert.match(draft, /# Postmortem: API Checkout Error Spike/);
  assert.match(draft, /inc_test123/);
  assert.match(draft, /v2\.4\.1/);
  assert.match(draft, /abcdef1/);
  assert.match(draft, /15 minute\(s\)/);
});

test("maskWebhookTarget strips secret webhook tokens and paths", () => {
  const maskedDiscord = maskWebhookTarget(
    "discord",
    "https://discord.com/api/webhooks/1234567890/super-secret-token-xyz987"
  );
  assert.equal(maskedDiscord, "https://discord.com…xyz987");
  assert.doesNotMatch(maskedDiscord, /super-secret-token/);

  const maskedKey = maskWebhookTarget("pagerduty", "pd_routing_secret_4567");
  assert.equal(maskedKey, "pagerduty:****4567");
});

test("assessDeployCrashRegression correlates deploy commit SHA and version with crash spikes", () => {
  const assessment = assessDeployCrashRegression({
    version: "v1.9.0",
    commitSha: "deadbeef123456",
    crashes: [
      {
        id: "err_1",
        version: "v1.9.0",
        commitSha: "deadbeef",
        errorName: "ReferenceError",
        message: "x is not defined",
        stackTrace: "at handler (index.js:12:4)",
        createdAt: "2026-12-01T10:01:00.000Z",
      },
      {
        id: "err_2",
        version: "v1.9.0",
        commitSha: null,
        errorName: "TypeError",
        message: "cannot read properties",
        stackTrace: "at checkout (index.js:44:2)",
        createdAt: "2026-12-01T10:02:00.000Z",
      },
    ],
  });

  assert.equal(assessment.matchedCrashCount, 2);
  assert.equal(assessment.isRegressionSpike, true);
  assert.equal(assessment.suspectedCommitSha, "deadbeef123456");
});

test("crypto.ts supports KMS envelope encryption when DEVPULSE_KMS_PROVIDER=local-wrap and rotates enc:v1 secrets", async () => {
  const prevSecret = process.env.SECRET_ENCRYPTION_KEY;
  const prevKms = process.env.DEVPULSE_KMS_PROVIDER;
  process.env.SECRET_ENCRYPTION_KEY = "a".repeat(64);
  delete process.env.DEVPULSE_KMS_PROVIDER;

  try {
    const legacyEnc = await encryptSecret("ghp_legacy_secret_value");
    assert.ok(legacyEnc && legacyEnc.startsWith("enc:v1:"));
    assert.equal(isEncryptedValue(legacyEnc), true);

    process.env.DEVPULSE_KMS_PROVIDER = "local-wrap";
    const kmsEnc = await encryptSecret("ghp_kms_secret_value");
    assert.ok(kmsEnc && kmsEnc.startsWith("kms:v1:"));
    assert.equal(isEncryptedValue(kmsEnc), true);
    assert.equal(await decryptSecret(kmsEnc), "ghp_kms_secret_value");

    const rotated = await rotateSecretCiphertext(legacyEnc);
    assert.ok(rotated && rotated.startsWith("kms:v1:"));
    assert.equal(await decryptSecret(rotated), "ghp_legacy_secret_value");
  } finally {
    if (prevSecret === undefined) delete process.env.SECRET_ENCRYPTION_KEY;
    else process.env.SECRET_ENCRYPTION_KEY = prevSecret;
    if (prevKms === undefined) delete process.env.DEVPULSE_KMS_PROVIDER;
    else process.env.DEVPULSE_KMS_PROVIDER = prevKms;
  }
});

test("verifyAuditChain validates multi-chunk paginated audit chains via checkpoints", async () => {
  process.env.AUDIT_CHAIN_KEY = "k".repeat(40);
  const rows: AuditChainRow[] = [];
  let prevHash = "GENESIS";

  for (let seq = 1; seq <= 6; seq++) {
    const base = {
      id: `aud_chunk_${seq}`,
      seq,
      prevHash,
      userId: "usr_1",
      actorUsername: "alice",
      organizationId: "org_1",
      workspaceId: null,
      projectId: "prj_1",
      action: "incident.acknowledged",
      resourceType: "alert_incident",
      resourceId: `inc_${seq}`,
      status: "success" as const,
      ipAddress: "127.0.0.1",
      userAgent: "node-test",
      metadataJson: null,
      createdAt: `2026-12-01 12:00:0${seq}`,
    };
    const entryHash = await computeAuditEntryHash(base, 2);
    rows.push({ ...base, chainVersion: 2, entryHash });
    prevHash = entryHash;
  }

  const chunk1 = await verifyAuditChainWithCheckpoint(rows.slice(0, 3));
  assert.equal(chunk1.valid, true);
  assert.equal(chunk1.checked, 3);
  assert.ok(chunk1.nextCheckpoint);

  const chunk2 = await verifyAuditChainWithCheckpoint(rows.slice(3), chunk1.nextCheckpoint);
  assert.equal(chunk2.valid, true);
  assert.equal(chunk2.checked, 3);

  const tampered = [...rows];
  tampered[4] = { ...tampered[4], action: "secret.exfiltrated" };
  const badChunk2 = await verifyAuditChainWithCheckpoint(tampered.slice(3), chunk1.nextCheckpoint);
  assert.equal(badChunk2.valid, false);
  assert.equal(badChunk2.brokenAtId, "aud_chunk_5");
});

test("infrastructure configs fix Terraform HCL syntax, Helm health probes, and Docker Compose libSQL", () => {
  const root = process.cwd();
  const tf = fs.readFileSync(path.join(root, "deploy/terraform/main.tf"), "utf8");
  assert.doesNotMatch(tf, /protocol:\s*=/);

  const helm = fs.readFileSync(
    path.join(root, "deploy/helm/devpulse/templates/deployment.yaml"),
    "utf8"
  );
  assert.match(helm, /path:\s*\/api\/healthz/);
  assert.match(helm, /path:\s*\/api\/readyz/);

  const compose = fs.readFileSync(path.join(root, "docker-compose.yml"), "utf8");
  assert.match(compose, /libsql:/);
  assert.match(compose, /ghcr\.io\/tursodatabase\/libsql-server/);
});
