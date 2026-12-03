import test from "node:test";
import assert from "node:assert/strict";
import { compileNlToSafeSql, validateReadOnlySelectSql } from "../src/lib/analytics/nl-explorer";
import { sanitizeProjectRow } from "../src/lib/security/sanitize-project";

test("validateReadOnlySelectSql blocks tautologies, non-allowlisted tables, and OR bypasses", () => {
  assert.equal(
    validateReadOnlySelectSql("SELECT * FROM users WHERE 'project_id=' = 'project_id='").valid,
    false,
  );
  assert.equal(
    validateReadOnlySelectSql("SELECT * FROM projects WHERE project_id = 'p1'").valid,
    false,
  );
  assert.equal(
    validateReadOnlySelectSql(
      "SELECT * FROM error_events WHERE project_id = 'p1' OR 1=1",
    ).valid,
    false,
  );
  assert.equal(
    validateReadOnlySelectSql(
      "SELECT error_name FROM error_events WHERE project_id = 'p1' UNION SELECT email FROM users",
    ).valid,
    false,
  );

  const compiled = compileNlToSafeSql("show mcp tool usage", "proj_abc");
  assert.equal(validateReadOnlySelectSql(compiled.sql).valid, true);
  assert.equal(validateReadOnlySelectSql(compiled.parameterizedSql).valid, true);
  assert.deepEqual(compiled.args, ["proj_abc"]);
  assert.match(compiled.parameterizedSql, /WHERE project_id = \?/);
  assert.doesNotMatch(compiled.parameterizedSql, /server_name/);
});

test("sanitizeProjectRow strips all encrypted secrets and webhook URLs", () => {
  const sanitized = sanitizeProjectRow({
    id: "prj_1",
    name: "Demo",
    slug: "demo",
    telemetryApiKey: "dp_live_1234567890abcdef",
    githubTokenEncrypted: "enc:ghp",
    npmTokenEncrypted: "enc:npm",
    stripeApiKey: "sk_live_secret",
    dodoPaymentsApiKey: "dodo_secret",
    opsgenieApiKeyEncrypted: "enc:og",
    emailApiKeyEncrypted: "enc:em",
    telegramBotToken: "123:abc",
    discordWebhookUrl: "https://discord.com/api/webhooks/1",
    slackWebhookUrl: "https://hooks.slack.com/services/1",
    genericWebhookUrl: "https://example.com/hook",
    pagerdutyRoutingKey: "pd_key",
    teamsWebhookUrl: "https://outlook.office.com/webhook/1",
  });

  assert.equal("githubTokenEncrypted" in sanitized, false);
  assert.equal("stripeApiKey" in sanitized, false);
  assert.equal("discordWebhookUrl" in sanitized, false);
  assert.equal("slackWebhookUrl" in sanitized, false);
  assert.equal("telegramBotToken" in sanitized, false);
  assert.equal(sanitized.telemetryApiKey, "dp_live_1234...");
  assert.equal(sanitized.hasGithubToken, true);
  assert.equal(sanitized.hasStripeKey, true);
});
