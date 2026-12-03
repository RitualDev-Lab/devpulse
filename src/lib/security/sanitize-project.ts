/**
 * Sanitize project database rows before returning from public/API JSON endpoints
 * so encrypted credentials, webhook URLs, and raw secrets are never exposed.
 */
export function sanitizeProjectRow<T extends Record<string, any>>(
  project: T,
  options?: { includeTelemetryKey?: boolean },
): Record<string, unknown> {
  const {
    githubTokenEncrypted,
    npmTokenEncrypted,
    stripeApiKey,
    dodoPaymentsApiKey,
    opsgenieApiKeyEncrypted,
    emailApiKeyEncrypted,
    telegramBotToken,
    discordWebhookUrl,
    slackWebhookUrl,
    genericWebhookUrl,
    pagerdutyRoutingKey,
    teamsWebhookUrl,
    telemetryApiKey,
    ...safeFields
  } = project;

  const maskedTelemetryKey =
    typeof telemetryApiKey === "string" && telemetryApiKey.length > 0
      ? `${telemetryApiKey.slice(0, 12)}...`
      : null;

  return {
    ...safeFields,
    telemetryApiKey: options?.includeTelemetryKey ? telemetryApiKey : maskedTelemetryKey,
    hasGithubToken: Boolean(githubTokenEncrypted),
    hasNpmToken: Boolean(npmTokenEncrypted),
    hasStripeKey: Boolean(stripeApiKey),
    hasDodoKey: Boolean(dodoPaymentsApiKey),
  };
}
