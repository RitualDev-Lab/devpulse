/**
 * DevPulse Instant Alert Dispatcher
 * Sends crash & bug reports to Discord, Slack, Telegram, PagerDuty, OpsGenie, MS Teams & Generic Webhooks
 * via centralized safeWebhookPost (SSRF/DNS-rebinding verification, timeouts, redirect blocking, circuit breaker).
 */

import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { projects, webhookDeliveries } from "@/db/schema";
import { decryptSecret } from "@/lib/security/crypto";
import { PUBLIC_APP_URL } from "@/lib/config/app-url";
import { safeWebhookPost } from "@/lib/security/safe-http";
import { buildSignedAlertActionUrl } from "./interactive";

type SafePostResult = Awaited<ReturnType<typeof safeWebhookPost>>;
import { maskWebhookTarget } from "./mask";

export { maskWebhookTarget };

export interface AlertPayload {
  projectId?: string;
  incidentId?: string;
  replayedFromId?: string;
  eventId?: string;
  fingerprint?: string;
  occurrenceCount?: number;
  projectName: string;
  projectSlug: string;
  errorName: string;
  message: string;
  runtime: string;
  version?: string | null;
  os?: string | null;
  environment?: string | null;
  reporterEmail?: string | null;
  r2ObjectKey?: string | null;
  payloadSizeBytes?: number;
  dashboardUrl?: string;
}

export interface WebhookConfig {
  discordWebhookUrl?: string | null;
  slackWebhookUrl?: string | null;
  telegramBotToken?: string | null;
  telegramChatId?: string | null;
  genericWebhookUrl?: string | null;
  pagerdutyRoutingKey?: string | null;
  opsgenieApiKey?: string | null;
  teamsWebhookUrl?: string | null;
}

export type AlertChannelId =
  | "discord"
  | "slack"
  | "telegram"
  | "generic"
  | "pagerduty"
  | "opsgenie"
  | "teams";

/**
 * Decrypts at-rest encrypted alert channel credentials from a project record.
 */
export async function resolveDecryptedWebhookConfig(proj: {
  discordWebhookUrl?: string | null;
  slackWebhookUrl?: string | null;
  telegramBotToken?: string | null;
  telegramChatId?: string | null;
  genericWebhookUrl?: string | null;
  pagerdutyRoutingKey?: string | null;
  opsgenieApiKeyEncrypted?: string | null;
  teamsWebhookUrl?: string | null;
}): Promise<WebhookConfig> {
  const [
    discordWebhookUrl,
    slackWebhookUrl,
    telegramBotToken,
    telegramChatId,
    genericWebhookUrl,
    pagerdutyRoutingKey,
    opsgenieApiKey,
    teamsWebhookUrl,
  ] = await Promise.all([
    decryptSecret(proj.discordWebhookUrl).catch(() => null),
    decryptSecret(proj.slackWebhookUrl).catch(() => null),
    decryptSecret(proj.telegramBotToken).catch(() => null),
    decryptSecret(proj.telegramChatId).catch(() => null),
    decryptSecret(proj.genericWebhookUrl).catch(() => null),
    decryptSecret(proj.pagerdutyRoutingKey).catch(() => null),
    decryptSecret(proj.opsgenieApiKeyEncrypted).catch(() => null),
    decryptSecret(proj.teamsWebhookUrl).catch(() => null),
  ]);

  return {
    discordWebhookUrl,
    slackWebhookUrl,
    telegramBotToken,
    telegramChatId,
    genericWebhookUrl,
    pagerdutyRoutingKey,
    opsgenieApiKey,
    teamsWebhookUrl,
  };
}

/**
 * Dispatch alerts to all configured webhooks concurrently.
 * Wrapped in Promise.allSettled so no single failure stops other channels.
 */
export async function dispatchCrashAlerts(
  config: WebhookConfig,
  payload: AlertPayload
) {
  return dispatchTargetedChannels(
    config,
    ["discord", "slack", "telegram", "generic", "pagerduty", "opsgenie", "teams"],
    payload
  );
}

/**
 * Strips any transport-only / circular fields and keeps canonical non-secret AlertPayload JSON for replay.
 */
function buildReplayablePayloadJson(data: AlertPayload): string {
  const canonical: AlertPayload = {
    projectId: data.projectId,
    incidentId: data.incidentId,
    eventId: data.eventId,
    fingerprint: data.fingerprint,
    occurrenceCount: data.occurrenceCount,
    projectName: data.projectName,
    projectSlug: data.projectSlug,
    errorName: data.errorName,
    message: data.message,
    runtime: data.runtime,
    version: data.version ?? null,
    os: data.os ?? null,
    environment: data.environment ?? null,
    reporterEmail: data.reporterEmail ?? null,
    r2ObjectKey: data.r2ObjectKey ?? null,
    payloadSizeBytes: data.payloadSizeBytes,
    dashboardUrl: data.dashboardUrl,
  };
  return JSON.stringify(canonical);
}

async function recordWebhookDelivery(params: {
  channel: AlertChannelId;
  target: string;
  data: AlertPayload;
  result: SafePostResult;
}): Promise<string | null> {
  const { channel, target, data, result } = params;
  if (!data.projectId) return null;

  const id = `whd_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
  const errorMessage = result.ok
    ? null
    : result.blockedReason || (result.circuitOpen ? "circuit_open" : "delivery_failed");

  try {
    await db.insert(webhookDeliveries).values({
      id,
      projectId: data.projectId,
      incidentId: data.incidentId ?? null,
      channel,
      targetMasked: maskWebhookTarget(channel, target),
      payloadJson: buildReplayablePayloadJson(data),
      httpStatus: result.status ?? null,
      ok: result.ok,
      errorMessage,
      replayedFromId: data.replayedFromId ?? null,
    });
    return id;
  } catch {
    return null;
  }
}

/**
 * Dispatches an alert strictly to the selected subset of channels (used by Step-1 / Step-2 Escalation Policies).
 */
export async function dispatchTargetedChannels(
  config: WebhookConfig,
  channels: readonly string[],
  payload: AlertPayload
) {
  const promises: Promise<boolean>[] = [];
  const wanted = new Set(channels.map((c) => c.toLowerCase()));

  if (wanted.has("discord") && config.discordWebhookUrl) {
    promises.push(sendDiscordAlert(config.discordWebhookUrl, payload));
  }
  if (wanted.has("slack") && config.slackWebhookUrl) {
    promises.push(sendSlackAlert(config.slackWebhookUrl, payload));
  }
  if (wanted.has("telegram") && config.telegramBotToken && config.telegramChatId) {
    promises.push(
      sendTelegramAlert(config.telegramBotToken, config.telegramChatId, payload)
    );
  }
  if (wanted.has("generic") && config.genericWebhookUrl) {
    promises.push(sendGenericWebhookAlert(config.genericWebhookUrl, payload));
  }
  if (wanted.has("pagerduty") && config.pagerdutyRoutingKey) {
    promises.push(sendPagerDutyAlert(config.pagerdutyRoutingKey, payload));
  }
  if (wanted.has("opsgenie") && config.opsgenieApiKey) {
    promises.push(sendOpsGenieAlert(config.opsgenieApiKey, payload));
  }
  if (wanted.has("teams") && config.teamsWebhookUrl) {
    promises.push(sendTeamsAlert(config.teamsWebhookUrl, payload));
  }

  return Promise.allSettled(promises);
}

/**
 * Replays a previously recorded webhook delivery using current project webhook credentials.
 */
export async function replayWebhookDelivery(params: {
  projectId: string;
  deliveryId: string;
}): Promise<{ ok: boolean; channel: string; error?: string; replayedFromId: string }> {
  const [delivery] = await db
    .select()
    .from(webhookDeliveries)
    .where(and(eq(webhookDeliveries.id, params.deliveryId), eq(webhookDeliveries.projectId, params.projectId)))
    .limit(1);

  if (!delivery) {
    return {
      ok: false,
      channel: "unknown",
      error: "Webhook delivery record not found",
      replayedFromId: params.deliveryId,
    };
  }

  const [proj] = await db
    .select()
    .from(projects)
    .where(eq(projects.id, params.projectId))
    .limit(1);

  if (!proj) {
    return {
      ok: false,
      channel: delivery.channel,
      error: "Project not found",
      replayedFromId: delivery.id,
    };
  }

  const parsedPayload = JSON.parse(delivery.payloadJson) as AlertPayload;
  const replayPayload: AlertPayload = {
    ...parsedPayload,
    projectId: params.projectId,
    incidentId: delivery.incidentId ?? parsedPayload.incidentId,
    replayedFromId: delivery.id,
  };

  const config = await resolveDecryptedWebhookConfig(proj);
  const results = await dispatchTargetedChannels(config, [delivery.channel], replayPayload);

  if (results.length === 0) {
    return {
      ok: false,
      channel: delivery.channel,
      error: `Channel '${delivery.channel}' is not currently configured on this project`,
      replayedFromId: delivery.id,
    };
  }

  const first = results[0];
  const delivered = first.status === "fulfilled" && first.value === true;
  return {
    ok: delivered,
    channel: delivery.channel,
    error: delivered ? undefined : `Replay delivery to ${delivery.channel} failed`,
    replayedFromId: delivery.id,
  };
}

/**
 * Send rich Discord Embed alert
 */
export async function sendDiscordAlert(webhookUrl: string, data: AlertPayload) {
  const url = data.dashboardUrl || `${PUBLIC_APP_URL}`;

  const body = {
    username: "DevPulse Alerts",
    avatar_url: "https://avatars.githubusercontent.com/u/105820465?v=4",
    embeds: [
      {
        title: `🚨 Crash Detected: ${data.projectName}`,
        description: `**${data.errorName}**\n\`\`\`\n${data.message.slice(0, 500)}\n\`\`\``,
        url,
        color: 0xef4444,
        fields: [
          { name: "Runtime", value: data.runtime, inline: true },
          { name: "Version", value: data.version || "N/A", inline: true },
          { name: "OS", value: data.os || "Unknown", inline: true },
          ...(data.reporterEmail
            ? [{ name: "Reported By", value: data.reporterEmail, inline: false }]
            : []),
        ],
        footer: {
          text: "DevPulse • ritualdev-lab Telemetry",
        },
        timestamp: new Date().toISOString(),
      },
    ],
  };

  const res = await safeWebhookPost({ url: webhookUrl, body, label: "Discord" });
  await recordWebhookDelivery({ channel: "discord", target: webhookUrl, data, result: res });
  return res.ok;
}

/**
 * Send Slack Block Kit alert
 */
export async function sendSlackAlert(webhookUrl: string, data: AlertPayload) {
  const url = data.dashboardUrl || `${PUBLIC_APP_URL}`;

  const body = {
    text: `🚨 [DevPulse] New crash reported in ${data.projectName}: ${data.errorName}`,
    blocks: [
      {
        type: "header",
        text: {
          type: "plain_text",
          text: `🚨 Crash in ${data.projectName}`,
          emoji: true,
        },
      },
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: `*Error:* \`${data.errorName}\`\n*Message:* ${data.message.slice(0, 400)}`,
        },
      },
      {
        type: "section",
        fields: [
          { type: "mrkdwn", text: `*Runtime:*\n${data.runtime}` },
          { type: "mrkdwn", text: `*Version:*\n${data.version || "N/A"}` },
          { type: "mrkdwn", text: `*Environment:*\n${data.environment || "production"}` },
          { type: "mrkdwn", text: `*OS:*\n${data.os || "Unknown"}` },
        ],
      },
      {
        type: "actions",
        elements: await (async () => {
          const baseButtons: Array<Record<string, unknown>> = [
            {
              type: "button",
              text: { type: "plain_text", text: "View in DevPulse" },
              url,
              style: "danger",
            },
          ];
          if (data.incidentId && data.projectId) {
            const [ackUrl, muteUrl] = await Promise.all([
              buildSignedAlertActionUrl({
                baseUrl: PUBLIC_APP_URL,
                incidentId: data.incidentId,
                projectId: data.projectId,
                action: "ack",
              }),
              buildSignedAlertActionUrl({
                baseUrl: PUBLIC_APP_URL,
                incidentId: data.incidentId,
                projectId: data.projectId,
                action: "mute_1h",
              }),
            ]);
            if (ackUrl) {
              baseButtons.push({
                type: "button",
                action_id: "ack",
                text: { type: "plain_text", text: "Acknowledge" },
                style: "primary",
                url: ackUrl,
                value: JSON.stringify({
                  incidentId: data.incidentId,
                  projectId: data.projectId,
                  action: "ack",
                }),
              });
            }
            if (muteUrl) {
              baseButtons.push({
                type: "button",
                action_id: "mute_1h",
                text: { type: "plain_text", text: "Mute 1h" },
                url: muteUrl,
                value: JSON.stringify({
                  incidentId: data.incidentId,
                  projectId: data.projectId,
                  action: "mute_1h",
                }),
              });
            }
          }
          return baseButtons;
        })(),
      },
    ],
  };

  const res = await safeWebhookPost({ url: webhookUrl, body, label: "Slack" });
  await recordWebhookDelivery({ channel: "slack", target: webhookUrl, data, result: res });
  return res.ok;
}

/**
 * Send Telegram Bot message alert
 */
export async function sendTelegramAlert(
  botToken: string,
  chatId: string,
  data: AlertPayload
) {
  const url = data.dashboardUrl || `${PUBLIC_APP_URL}`;
  const text = `🚨 *DevPulse Crash Alert*\n\n*Project:* ${data.projectName}\n*Error:* \`${data.errorName}\`\n*Runtime:* ${data.runtime} (${data.version || "N/A"})\n*OS:* ${data.os || "Unknown"}\n\n*Message:*\n_${data.message.slice(0, 300)}_\n\n[Open Dashboard](${url})`;

  const res = await safeWebhookPost({
    url: `https://api.telegram.org/bot${botToken}/sendMessage`,
    body: {
      chat_id: chatId,
      text,
      parse_mode: "Markdown",
      disable_web_page_preview: false,
    },
    label: "Telegram",
  });
  await recordWebhookDelivery({ channel: "telegram", target: chatId, data, result: res });
  return res.ok;
}

/**
 * Send standardized JSON payload to a Generic Webhook endpoint
 */
export async function sendGenericWebhookAlert(webhookUrl: string, data: AlertPayload) {
  const url = data.dashboardUrl || `${PUBLIC_APP_URL}/dashboard?project=${data.projectSlug}`;

  const body = {
    event: "crash.created",
    timestamp: new Date().toISOString(),
    eventId: data.eventId || null,
    project: {
      name: data.projectName,
      slug: data.projectSlug,
    },
    error: {
      name: data.errorName,
      message: data.message,
      runtime: data.runtime,
      version: data.version || null,
      os: data.os || null,
      environment: data.environment || "production",
      reporterEmail: data.reporterEmail || null,
    },
    storage: {
      r2ObjectKey: data.r2ObjectKey || null,
      payloadSizeBytes: data.payloadSizeBytes || 0,
    },
    dashboardUrl: url,
  };

  const res = await safeWebhookPost({
    url: webhookUrl,
    body,
    headers: {
      "User-Agent": "DevPulse-Alerts/1.0",
      "X-DevPulse-Event": "crash.created",
    },
    label: "Generic Webhook",
  });
  await recordWebhookDelivery({ channel: "generic", target: webhookUrl, data, result: res });
  return res.ok;
}

/**
 * Send PagerDuty Events API v2 Trigger Incident
 */
export async function sendPagerDutyAlert(routingKey: string, data: AlertPayload) {
  const url = data.dashboardUrl || `${PUBLIC_APP_URL}/dashboard?project=${data.projectSlug}`;

  const body = {
    routing_key: routingKey,
    event_action: "trigger",
    dedup_key: data.fingerprint || `${data.projectSlug}-${data.errorName}`.slice(0, 200),
    payload: {
      summary: `[${data.projectName}] ${data.errorName}: ${data.message.slice(0, 200)}`,
      severity: "error",
      source: data.projectSlug,
      component: data.runtime,
      custom_details: {
        errorName: data.errorName,
        message: data.message,
        runtime: data.runtime,
        version: data.version || "N/A",
        os: data.os || "Unknown",
        environment: data.environment || "production",
        r2ObjectKey: data.r2ObjectKey || null,
      },
    },
    links: await (async () => {
      const links = [{ href: url, text: "Open DevPulse Command Center" }];
      if (data.incidentId && data.projectId) {
        const [ackUrl, muteUrl] = await Promise.all([
          buildSignedAlertActionUrl({
            baseUrl: PUBLIC_APP_URL,
            incidentId: data.incidentId,
            projectId: data.projectId,
            action: "ack",
          }),
          buildSignedAlertActionUrl({
            baseUrl: PUBLIC_APP_URL,
            incidentId: data.incidentId,
            projectId: data.projectId,
            action: "mute_1h",
          }),
        ]);
        if (ackUrl) links.push({ href: ackUrl, text: "Acknowledge Alert" });
        if (muteUrl) links.push({ href: muteUrl, text: "Mute Rule (1h)" });
      }
      return links;
    })(),
  };

  const res = await safeWebhookPost({
    url: "https://events.pagerduty.com/v2/enqueue",
    body,
    label: "PagerDuty",
  });
  await recordWebhookDelivery({ channel: "pagerduty", target: routingKey, data, result: res });
  return res.ok;
}

/**
 * Send OpsGenie Alert API v2 Incident (EU/US compatible via OPSGENIE_API_BASE)
 */
export async function sendOpsGenieAlert(apiKey: string, data: AlertPayload) {
  const url = data.dashboardUrl || `${PUBLIC_APP_URL}/dashboard?project=${data.projectSlug}`;
  const baseUrl = process.env.OPSGENIE_API_BASE || "https://api.opsgenie.com";

  const body = {
    message: `[${data.projectName}] ${data.errorName}: ${data.message.slice(0, 110)}`,
    alias: data.eventId || `${data.projectSlug}-${data.errorName}`.slice(0, 200),
    description: `${data.message}\n\nRuntime: ${data.runtime}\nVersion: ${data.version || "N/A"}\nDashboard: ${url}`,
    priority: "P1",
    source: "DevPulse",
    tags: ["devpulse", data.projectSlug, data.environment || "production"],
    details: {
      project: data.projectName,
      runtime: data.runtime,
      version: data.version || "N/A",
      os: data.os || "Unknown",
      dashboardUrl: url,
    },
  };

  const res = await safeWebhookPost({
    url: `${baseUrl}/v2/alerts`,
    body,
    headers: { Authorization: `GenieKey ${apiKey}` },
    timeoutMs: 4000,
    label: "OpsGenie",
  });
  await recordWebhookDelivery({ channel: "opsgenie", target: apiKey, data, result: res });
  return res.ok;
}

/**
 * Send Microsoft Teams Webhook MessageCard Alert
 */
export async function sendTeamsAlert(webhookUrl: string, data: AlertPayload) {
  const url = data.dashboardUrl || `${PUBLIC_APP_URL}/dashboard?project=${data.projectSlug}`;

  const body = {
    "@type": "MessageCard",
    "@context": "http://schema.org/extensions",
    themeColor: "EF4444",
    summary: `[DevPulse] ${data.projectName}: ${data.errorName}`,
    sections: [
      {
        activityTitle: `🚨 ${data.projectName} — ${data.errorName}`,
        activitySubtitle: `${data.environment || "production"} • ${data.runtime} (${data.version || "N/A"})`,
        text: data.message.slice(0, 800),
        facts: [
          { name: "Runtime", value: data.runtime },
          { name: "Version", value: data.version || "N/A" },
          { name: "OS", value: data.os || "Unknown" },
        ],
        markdown: true,
      },
    ],
    potentialAction: [
      {
        "@type": "OpenUri",
        name: "Inspect in DevPulse",
        targets: [{ os: "default", uri: url }],
      },
    ],
  };

  const res = await safeWebhookPost({
    url: webhookUrl,
    body,
    timeoutMs: 4000,
    label: "Microsoft Teams",
  });
  await recordWebhookDelivery({ channel: "teams", target: webhookUrl, data, result: res });
  return res.ok;
}
