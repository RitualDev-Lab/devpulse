/**
 * Masks webhook URLs, chat IDs, and API routing keys before storing in delivery logs.
 */
export function maskWebhookTarget(channel: string, rawTarget: string): string {
  const trimmed = String(rawTarget || "").trim();
  if (!trimmed) return `${channel}:unconfigured`;
  try {
    const parsed = new URL(trimmed);
    const tail = parsed.pathname.length > 6 ? `…${parsed.pathname.slice(-6)}` : parsed.pathname;
    return `${parsed.origin}${tail}`;
  } catch {
    const suffix = trimmed.length > 4 ? trimmed.slice(-4) : trimmed;
    return `${channel}:****${suffix}`;
  }
}
