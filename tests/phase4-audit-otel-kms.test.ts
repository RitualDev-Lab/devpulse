import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type net from "node:net";
import {
  computeAuditEntryHash,
  scopeAuditChainRowsByOrg,
  verifyOrgAuditChain,
  type AuditChainRow,
} from "../src/lib/security/audit-chain";
import {
  encryptWithKmsEnvelope,
  decryptWithKmsEnvelope,
  rotateKmsEnvelope,
} from "../src/lib/security/kms-envelope";
import {
  OtlpTraceExporter,
  PrometheusRegistry,
  extractOrCreateRequestId,
  parseTraceparent,
} from "../src/lib/telemetry/otel";

process.env.AUDIT_CHAIN_KEY = "k".repeat(40);

test("scopes and verifies audit log chains independently per organizationId", async () => {
  async function mkRow(seq: number, orgId: string, prevHash: string | null): Promise<AuditChainRow> {
    const base = {
      id: `aud_${orgId}_${seq}`,
      seq,
      prevHash,
      userId: seq % 2 === 0 ? "user-alice" : "user-bob",
      actorUsername: seq % 2 === 0 ? "alice" : "bob",
      organizationId: orgId,
      workspaceId: null,
      projectId: `proj_${orgId}`,
      action: "flag.deleted",
      resourceType: "feature_flag",
      resourceId: `flag_${seq}`,
      status: "success" as const,
      ipAddress: "10.0.0.2",
      userAgent: "node-test",
      metadataJson: null,
      createdAt: `2026-04-01 12:00:0${seq}`,
    };
    const entryHash = await computeAuditEntryHash(base, 2);
    return { ...base, chainVersion: 2, entryHash };
  }

  const orgA1 = await mkRow(1, "org_a", "GENESIS");
  const orgA2 = await mkRow(2, "org_a", orgA1.entryHash);
  const orgB1 = await mkRow(1, "org_b", "GENESIS");
  const mixed = [orgA2, orgB1, orgA1];

  const scopedA = scopeAuditChainRowsByOrg(mixed, "org_a");
  assert.equal(scopedA.length, 2);
  assert.equal((await verifyOrgAuditChain(mixed, "org_a")).valid, true);
  assert.equal((await verifyOrgAuditChain(mixed, "org_b")).valid, true);
});

test("supports Vault, AWS KMS, GCP KMS, and local-wrap envelope encryption and key rotation", async () => {
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => {
      raw += c;
    });
    req.on("end", () => {
      const body = raw ? (JSON.parse(raw) as Record<string, string>) : {};
      if (req.url?.includes("/v1/transit/encrypt/")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: { ciphertext: `vault:v1:${body.plaintext}` } }));
        return;
      }
      if (req.url?.includes("/v1/transit/decrypt/")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({ data: { plaintext: String(body.ciphertext || "").replace(/^vault:v1:/, "") } })
        );
        return;
      }
      if (req.headers["x-amz-target"] === "TrentService.Encrypt") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ CiphertextBlob: `aws:${body.Plaintext}` }));
        return;
      }
      if (req.headers["x-amz-target"] === "TrentService.Decrypt") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ Plaintext: String(body.CiphertextBlob || "").replace(/^aws:/, "") }));
        return;
      }
      if (req.url?.endsWith(":encrypt")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ciphertext: `gcp:${body.plaintext}` }));
        return;
      }
      if (req.url?.endsWith(":decrypt")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ plaintext: String(body.ciphertext || "").replace(/^gcp:/, "") }));
        return;
      }
      res.writeHead(404).end();
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as net.AddressInfo).port;
  const endpoint = `http://127.0.0.1:${port}`;

  try {
    const vaultCfg = { provider: "vault" as const, keyId: "dp-key", endpoint, authToken: "tok" };
    const awsCfg = { provider: "aws-kms" as const, keyId: "arn:aws:kms:1", endpoint };
    const gcpCfg = { provider: "gcp-kms" as const, keyId: "projects/p/cryptoKeys/k", endpoint };

    const envV = await encryptWithKmsEnvelope("db-secret-token", vaultCfg, "org-1");
    assert.equal(await decryptWithKmsEnvelope(envV, vaultCfg), "db-secret-token");

    const rotatedToAws = await rotateKmsEnvelope(envV, vaultCfg, { ...awsCfg, keyVersion: "v2" });
    assert.equal(rotatedToAws.provider, "aws-kms");
    assert.equal(rotatedToAws.keyVersion, "v2");
    assert.equal(await decryptWithKmsEnvelope(rotatedToAws, awsCfg), "db-secret-token");

    const envGcp = await encryptWithKmsEnvelope("gcp-payload", gcpCfg);
    assert.equal(await decryptWithKmsEnvelope(envGcp, gcpCfg), "gcp-payload");

    const localCfg = {
      provider: "local-wrap" as const,
      keyId: "local",
      masterWrapSecret: "secret-encryption-key-min-32-chars!!",
    };
    const localEnv = await encryptWithKmsEnvelope("local-secret", localCfg);
    assert.equal(await decryptWithKmsEnvelope(localEnv, localCfg), "local-secret");
  } finally {
    server.close();
  }
});

test("propagates correlation IDs, renders Prometheus metrics, and exports OTLP HTTP spans", async () => {
  const hdrs = new Headers({
    "x-request-id": "req-dp-99",
    traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
  });
  assert.equal(extractOrCreateRequestId(hdrs), "req-dp-99");
  const parsed = parseTraceparent(hdrs.get("traceparent"));
  assert.equal(parsed.traceId, "4bf92f3577b34da6a3ce929d0e0e4736");
  assert.equal(parsed.parentSpanId, "00f067aa0ba902b7");

  const prom = new PrometheusRegistry();
  prom.inc("devpulse_http_requests_total", { route: "/api/healthz", status: "200" }, 2);
  assert.ok(prom.toPrometheus().includes('devpulse_http_requests_total{route="/api/healthz",status="200"} 2'));

  const received: unknown[] = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => {
      body += c;
    });
    req.on("end", () => {
      received.push(JSON.parse(body));
      res.writeHead(200).end("ok");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as net.AddressInfo).port;

  try {
    const exporter = new OtlpTraceExporter({
      serviceName: "devpulse-test",
      tracesEndpoint: `http://127.0.0.1:${port}/v1/traces`,
    });
    const span = exporter.startSpan("GET /api/readyz", hdrs.get("traceparent"));
    span.setAttribute("http.status_code", 200);
    await span.end(1);
    assert.equal(received.length, 1);
  } finally {
    server.close();
  }
});
