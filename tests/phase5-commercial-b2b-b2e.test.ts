import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto, { generateKeyPairSync } from "node:crypto";
import { createClient } from "@libsql/client";
import { SignedXml } from "xml-crypto";

import {
  ADDONS,
  PLANS,
  getEffectiveEntitlements,
  getPlanQuotas,
} from "../src/lib/billing/plans";
import {
  hasFieldPermission,
  resolveAbacFieldPermissions,
  resolveRoleFieldPermissions,
} from "../src/lib/security/org-roles";
import {
  buildSignedAlertActionUrl,
  computeMuteUntilIso,
  signAlertActionToken,
  verifyAlertActionToken,
  verifySlackRequestSignature,
} from "../src/lib/alerts/interactive";
import {
  buildVantaSoc2EvidenceBundle,
  formatAuditLogsCef,
  formatAuditLogsNdjson,
} from "../src/lib/security/audit-siem";
import {
  compileNlToSafeSql,
  validateReadOnlySelectSql,
} from "../src/lib/analytics/nl-explorer";
import { parseSamlResponse, type SamlConfigRecord } from "../src/lib/saml/saml-core";
import { ensureTenantDatabaseSchema } from "../src/lib/db/tenant-router";
import {
  buildServiceTopologySnapshot,
  parseCatalogInfoYaml,
  parseCodeowners,
} from "../src/lib/idp/topology";
import {
  mapTrackerStateToCrashStatus,
  resolveSafeJiraTenantHost,
  verifyJiraWebhookToken,
  verifyLinearWebhookSignature,
} from "../src/lib/integrations/issue-tracker";

const ROOT = process.cwd();

test("Phase 5 metered quotas enforce 50k/1M/5M/25M envelopes and remove Unlimited Projects", () => {
  assert.equal(PLANS.free.maxEventsPerMonth, 50_000);
  assert.equal(PLANS.free.maxProjects, 5);
  assert.equal(PLANS.pro.maxEventsPerMonth, 1_000_000);
  assert.equal(PLANS.pro.priceMonthlyUsd, 14);
  assert.equal(PLANS.team.maxEventsPerMonth, 5_000_000);
  assert.equal(PLANS.team.maxProjects, 50);
  assert.equal(PLANS.team.priceMonthlyUsd, 49);
  assert.equal(PLANS.business.maxEventsPerMonth, 25_000_000);
  assert.equal(PLANS.business.maxProjects, 250);
  assert.equal(PLANS.business.priceMonthlyUsd, 199);
  assert.equal(PLANS.business.allowSsoScim, true);
  assert.equal(PLANS.business.allowDedicatedDb, true);
  assert.equal(PLANS.business.slaTargetPercent, 99.9);
  assert.equal(ADDONS.extra_events.unitPriceUsd, 10);

  const stacked = getEffectiveEntitlements({
    storageTier: "team",
    extraCustomDomains: 2,
    extraStorageGb: 50,
    extraEventsMillions: 3,
  });
  assert.equal(stacked.maxEventsPerMonth, 8_000_000);
  assert.equal(stacked.maxCustomDomains, 7);

  assert.equal(getPlanQuotas("business").maxEventsPerMonth, 25_000_000);
  assert.equal(getEffectiveEntitlements({ storageTier: "enterprise" }).allowDedicatedDb, true);

  for (const rel of [
    "src/lib/billing/plans.ts",
    "src/components/dashboard/BillingModal.tsx",
    "src/app/page.tsx",
  ]) {
    const content = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.equal(
      /unlimited projects/i.test(content),
      false,
      `${rel} must not advertise 'Unlimited Projects'`
    );
  }
});

test("Phase 5 DB-per-tenant provisioning initializes full schema on isolated Turso/libSQL instance", async () => {
  const memClient = createClient({ url: ":memory:" });
  await ensureTenantDatabaseSchema(memClient as any);
  const res = await memClient.execute(
    "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
  );
  const tableNames = new Set(res.rows.map((r) => String(r.name)));
  for (const required of [
    "projects",
    "error_events",
    "pageviews",
    "structured_logs",
    "audit_logs",
    "otel_traces",
    "tenant_databases",
  ]) {
    assert.equal(tableNames.has(required), true, `Missing tenant table ${required}`);
  }
});

test("Phase 5 RBAC + ABAC field permissions enforce pii:unmask, billing:read, and OpenFGA overrides", () => {
  const devPerms = resolveRoleFieldPermissions("developer");
  assert.equal(hasFieldPermission(devPerms, "alerts:ack"), true);
  assert.equal(hasFieldPermission(devPerms, "issues:write"), true);
  assert.equal(hasFieldPermission(devPerms, "pii:unmask"), false);
  assert.equal(hasFieldPermission(devPerms, "billing:read"), false);
  assert.equal(hasFieldPermission(devPerms, "audit:export"), false);

  const billingPerms = resolveRoleFieldPermissions("billing");
  assert.equal(hasFieldPermission(billingPerms, "billing:read"), true);
  assert.equal(hasFieldPermission(billingPerms, "billing:write"), true);
  assert.equal(hasFieldPermission(billingPerms, "pii:unmask"), false);
  assert.equal(hasFieldPermission(billingPerms, "issues:write"), false);

  // OpenFGA ABAC denial strips pii:unmask & secrets:read even from org admins
  const restrictedAdmin = resolveAbacFieldPermissions({
    role: "admin",
    canReadSecrets: false,
  });
  assert.equal(hasFieldPermission(restrictedAdmin, "pii:unmask"), false);
  assert.equal(hasFieldPermission(restrictedAdmin, "secrets:read"), false);
  assert.equal(hasFieldPermission(restrictedAdmin, "audit:export"), true);
});

test("Phase 5 interactive Slack/PagerDuty alert Ack & Mute HMAC tokens reject tampering and expiry", async () => {
  const secret = "devpulse-interactive-test-secret-key-2026";
  const nowSec = 1_800_000_000;
  const token = await signAlertActionToken(
    { incidentId: "alrt_123", projectId: "prj_abc", action: "mute_1h" },
    { ttlSeconds: 3600, nowEpochSec: nowSec, secret }
  );
  assert.ok(token);

  const valid = await verifyAlertActionToken({
    token: token!,
    incidentId: "alrt_123",
    projectId: "prj_abc",
    action: "mute_1h",
    nowEpochSec: nowSec + 60,
    secret,
  });
  assert.equal(valid.valid, true);

  const wrongAction = await verifyAlertActionToken({
    token: token!,
    incidentId: "alrt_123",
    projectId: "prj_abc",
    action: "resolve",
    nowEpochSec: nowSec + 60,
    secret,
  });
  assert.equal(wrongAction.valid, false);

  const expired = await verifyAlertActionToken({
    token: token!,
    incidentId: "alrt_123",
    projectId: "prj_abc",
    action: "mute_1h",
    nowEpochSec: nowSec + 7200,
    secret,
  });
  assert.equal(expired.valid, false);

  const url = await buildSignedAlertActionUrl({
    baseUrl: "https://devpulse.ritualdev.in/",
    incidentId: "alrt_123",
    projectId: "prj_abc",
    action: "ack",
    secret,
  });
  assert.match(url!, /^https:\/\/devpulse\.ritualdev\.in\/api\/v1\/alerts\/interactive\?.*action=ack/);

  const rawSlackBody = "payload=%7B%22actions%22%3A%5B%7B%22action_id%22%3A%22ack%22%7D%5D%7D";
  const slackSecret = "slack-signing-secret-xyz";
  const sigHex = crypto
    .createHmac("sha256", slackSecret)
    .update(`v0:${nowSec}:${rawSlackBody}`)
    .digest("hex");
  const okSlack = await verifySlackRequestSignature({
    rawBody: rawSlackBody,
    timestampHeader: String(nowSec),
    signatureHeader: `v0=${sigHex}`,
    signingSecret: slackSecret,
    nowEpochSec: nowSec + 10,
  });
  assert.equal(okSlack, true);
  assert.equal(Date.parse(computeMuteUntilIso("mute_24h", 1_000_000)) - 1_000_000, 86_400_000);
});

test("Phase 5 SIEM NDJSON, CEF escaping, and Vanta SOC 2 Type II evidence bundle", async () => {
  const sampleLogs = [
    {
      id: "aud_1",
      seq: 1,
      prevHash: "GENESIS",
      entryHash: "a".repeat(64),
      chainVersion: 2,
      userId: "usr_1",
      actorUsername: "alice|admin",
      organizationId: "org_1",
      workspaceId: "ws_1",
      projectId: "prj_1",
      action: "security.scim_synced",
      resourceType: "member",
      resourceId: "mem_1",
      status: "success" as const,
      ipAddress: "198.51.100.7",
      userAgent: "OktaSCIM/2.0",
      metadataJson: '{"role":"admin=1"}',
      createdAt: "2026-12-01 10:00:00",
    },
  ];

  const ndjson = formatAuditLogsNdjson(sampleLogs);
  const parsedNd = JSON.parse(ndjson);
  assert.equal(parsedNd.schema, "devpulse.audit.v1");
  assert.equal(parsedNd.entryHash, "a".repeat(64));

  const cef = formatAuditLogsCef(sampleLogs);
  assert.ok(cef.startsWith("CEF:0|RitualDev|DevPulse|2.0|security.scim_synced|"));
  assert.ok(cef.includes("suser=alice|admin"));
  assert.ok(cef.includes("cs1=org_1"));

  const vanta = await buildVantaSoc2EvidenceBundle({
    organizationId: "org_1",
    logs: sampleLogs,
    generatedAt: "2026-12-01T10:05:00.000Z",
  });
  assert.equal(vanta.framework, "SOC2_TYPE_II");
  assert.equal(vanta.controls.length, 4);
  assert.equal(vanta.controls[0].controlId, "CC6.1");
});

test("Pen-Test: NL-to-SQL AST validator blocks SQL injection, multi-statement, UNION & cross-table access", () => {
  const compiled = compileNlToSafeSql("show recent errors", "prj_safe");
  assert.equal(validateReadOnlySelectSql(compiled.sql, { expectedProjectId: "prj_safe" }).valid, true);

  const attackPayloads = [
    "SELECT * FROM error_events WHERE project_id = 'prj_safe' LIMIT 10; DROP TABLE error_events",
    "SELECT id, error_name FROM error_events WHERE project_id = 'prj_safe' UNION SELECT id, github_access_token FROM users LIMIT 10",
    "SELECT * FROM users WHERE id = 'usr_1' LIMIT 10",
    "SELECT * FROM audit_logs WHERE project_id = 'prj_safe' LIMIT 10",
    "PRAGMA table_info(users)",
    "SELECT error_name, load_extension('/tmp/evil.so') FROM error_events WHERE project_id = 'prj_safe' LIMIT 10",
    "SELECT id FROM error_events WHERE project_id = 'prj_safe' OR 1=1 LIMIT 10",
  ];

  for (const sql of attackPayloads) {
    const res = validateReadOnlySelectSql(sql, { expectedProjectId: "prj_safe" });
    assert.equal(res.valid, false, `Expected AST validator to block: ${sql}`);
  }
});

test("Pen-Test: SAML XML parser rejects XXE doctype injection and XML Signature Wrapping (XSW)", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  const privatePem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();

  const samlCfg: SamlConfigRecord = {
    idpEntityId: "https://idp.example.com/entity",
    idpSsoUrl: "https://idp.example.com/sso",
    idpCertificate: publicPem,
    spEntityId: "https://app.example.com/saml/sp",
    attributeEmail: "email",
    attributeName: "name",
    attributeRole: "role",
    defaultRole: "viewer",
    allowedDomains: "example.com",
  } as unknown as SamlConfigRecord;

  const acsUrl = "https://app.example.com/api/auth/saml";
  const reqId = "_pentest_req_1";
  const exp = new Date(Date.now() + 300_000).toISOString();
  const notBefore = new Date(Date.now() - 60_000).toISOString();

  // Vector 1: XXE <!DOCTYPE> injection attempt
  const xxeXml =
    `<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>` +
    `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="_r1" Version="2.0" IssueInstant="${notBefore}" Destination="${acsUrl}" InResponseTo="${reqId}">` +
    `<saml:Issuer>https://idp.example.com/entity</saml:Issuer>` +
    `<samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>` +
    `<saml:Assertion ID="_a1" Version="2.0" IssueInstant="${notBefore}"><saml:Issuer>https://idp.example.com/entity</saml:Issuer></saml:Assertion></samlp:Response>`;

  await assert.rejects(
    parseSamlResponse(Buffer.from(xxeXml).toString("base64"), samlCfg, {
      acsUrl,
      expectedRequest: { id: reqId, issuedAt: Date.now() },
    })
  );

  // Vector 2: XML Signature Wrapping (signed legit assertion + injected unsigned evil assertion)
  const legitAssertion =
    `<saml:Assertion ID="_legit" Version="2.0" IssueInstant="${notBefore}">` +
    `<saml:Issuer>https://idp.example.com/entity</saml:Issuer>` +
    `<saml:Subject><saml:NameID>alice@example.com</saml:NameID>` +
    `<saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><saml:SubjectConfirmationData NotOnOrAfter="${exp}" Recipient="${acsUrl}" InResponseTo="${reqId}"/></saml:SubjectConfirmation></saml:Subject>` +
    `<saml:Conditions NotBefore="${notBefore}" NotOnOrAfter="${exp}"><saml:AudienceRestriction><saml:Audience>https://app.example.com/saml/sp</saml:Audience></saml:AudienceRestriction></saml:Conditions>` +
    `<saml:AttributeStatement><saml:Attribute Name="email"><saml:AttributeValue>alice@example.com</saml:AttributeValue></saml:Attribute></saml:AttributeStatement>` +
    `</saml:Assertion>`;

  const evilUnsignedAssertion = legitAssertion
    .replace('ID="_legit"', 'ID="_evil"')
    .replace(/alice@example\.com/g, "evil-admin@example.com");

  const sig = new SignedXml({
    privateKey: privatePem,
    signatureAlgorithm: "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256",
    canonicalizationAlgorithm: "http://www.w3.org/2001/10/xml-exc-c14n#",
  });
  sig.addReference({
    xpath: "//*[local-name(.)='Assertion']",
    transforms: [
      "http://www.w3.org/2000/09/xmldsig#enveloped-signature",
      "http://www.w3.org/2001/10/xml-exc-c14n#",
    ],
    digestAlgorithm: "http://www.w3.org/2001/04/xmlenc#sha256",
  });
  sig.computeSignature(
    `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="_resp" Version="2.0" IssueInstant="${notBefore}" Destination="${acsUrl}" InResponseTo="${reqId}"><saml:Issuer>https://idp.example.com/entity</saml:Issuer><samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>${legitAssertion}</samlp:Response>`,
    { location: { reference: "//*[local-name(.)='Assertion']/*[local-name(.)='Issuer']", action: "after" } }
  );
  const xswWrapped = sig
    .getSignedXml()
    .replace("<saml:Assertion", `${evilUnsignedAssertion}<saml:Assertion`);

  await assert.rejects(
    parseSamlResponse(Buffer.from(xswWrapped).toString("base64"), samlCfg, {
      acsUrl,
      expectedRequest: { id: reqId, issuedAt: Date.now() },
    })
  );
});

test("Phase 5 Zero-egress Helm OpenFGA + Postgres RLS, IDP topology & Linear/Jira bidirectional sync", async () => {
  const openfgaManifest = fs.readFileSync(
    path.join(ROOT, "deploy/helm/devpulse/templates/openfga-sidecar.yaml"),
    "utf8"
  );
  const rlsManifest = fs.readFileSync(
    path.join(ROOT, "deploy/helm/devpulse/templates/postgres-rls.yaml"),
    "utf8"
  );
  assert.ok(openfgaManifest.includes("openfga-sidecar"));
  assert.ok(rlsManifest.includes("ENABLE ROW LEVEL SECURITY"));

  const catalogEntity = parseCatalogInfoYaml(`
apiVersion: backstage.io/v1alpha1
kind: Component
metadata:
  name: billing-worker
  annotations:
    github.com/project-slug: ritualdev-lab/billing-worker
spec:
  type: service
  lifecycle: production
  owner: group:platform-sec
  dependsOn:
    - resource:default/turso-dedicated
  providesApis:
    - billing-grpc-v1
`);
  assert.equal(catalogEntity.name, "billing-worker");
  assert.equal(catalogEntity.owner, "group:platform-sec");
  assert.deepEqual(catalogEntity.dependsOn, ["resource:default/turso-dedicated"]);
  assert.deepEqual(catalogEntity.providesApis, ["billing-grpc-v1"]);

  const codeowners = parseCodeowners(`
# Owners
* @platform-eng
/src/lib/security/** @appsec-team @ciso
`);
  assert.equal(codeowners.length, 2);
  assert.deepEqual(codeowners[1].owners, ["@appsec-team", "@ciso"]);

  const snap = buildServiceTopologySnapshot({
    projectName: "Billing Worker",
    projectSlug: "billing-worker",
    deployments: [{ status: "success", createdAtMs: Date.now() - 3600_000 }],
    defenseEngines: [
      { id: "agentshield", name: "AgentShield", status: "enforced", blocked24h: 12, ruleVersion: "2.4" },
      { id: "dbshield", name: "DBShield", status: "enforced", blocked24h: 4, ruleVersion: "1.9" },
    ],
  });
  assert.equal(snap.defense.totalBlocked24h, 16);
  assert.ok(snap.edges.some((e) => e.relation === "protectedBy"));

  assert.equal(mapTrackerStateToCrashStatus("linear", "Done"), "resolved");
  assert.equal(mapTrackerStateToCrashStatus("jira", "In Progress"), "unresolved");

  const linBody = '{"data":{"identifier":"DEV-42"}}';
  const linSecret = "linear-sec-123";
  const linMac = crypto.createHmac("sha256", linSecret).update(linBody).digest("hex");
  assert.equal(
    await verifyLinearWebhookSignature({
      rawBody: linBody,
      signatureHeader: linMac,
      secret: linSecret,
    }),
    true
  );
  assert.equal(verifyJiraWebhookToken("jira-tok-1", "jira-tok-1"), true);
  assert.equal(verifyJiraWebhookToken("bad-tok", "jira-tok-1"), false);
  assert.equal(resolveSafeJiraTenantHost("https://ritualdev.atlassian.net///"), "ritualdev");
  assert.throws(() => resolveSafeJiraTenantHost("https://169.254.169.254/latest"));
  assert.throws(() => resolveSafeJiraTenantHost("https://evil.example.com"));
});
