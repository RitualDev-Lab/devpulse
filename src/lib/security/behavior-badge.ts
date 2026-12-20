import type { CapabilityKind } from "@/lib/security/archive-scanner";
import type { WatchdogFinding } from "@/lib/security/watchdog";

function escapeXml(raw: string): string {
  return String(raw)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function formatCompactNumber(num: number): string {
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}k`;
  return num.toLocaleString("en-US");
}

export function renderSvgBadge(rawLabel: string, rawValue: string, color: string): string {
  const label = escapeXml(rawLabel);
  const value = escapeXml(rawValue);
  const labelWidth = Math.max(Math.round(rawLabel.length * 7.2 + 16), 44);
  const valueWidth = Math.max(Math.round(rawValue.length * 7.4 + 18), 48);
  const totalWidth = labelWidth + valueWidth;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="20" role="img" aria-label="${label}: ${value}">
  <title>${label}: ${value}</title>
  <linearGradient id="s" x2="0" y2="100%">
    <stop offset="0" stop-color="#bbb" stop-opacity=".1"/>
    <stop offset="1" stop-opacity=".1"/>
  </linearGradient>
  <clipPath id="r">
    <rect width="${totalWidth}" height="20" rx="3" fill="#fff"/>
  </clipPath>
  <g clip-path="url(#r)">
    <rect width="${labelWidth}" height="20" fill="#27272a"/>
    <rect x="${labelWidth}" width="${valueWidth}" height="20" fill="${color}"/>
    <rect width="${totalWidth}" height="20" fill="url(#s)"/>
  </g>
  <g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" text-rendering="geometricPrecision" font-size="110">
    <text aria-hidden="true" x="${(labelWidth * 10) / 2}" y="150" fill="#010101" fill-opacity=".3" transform="scale(.1)">${label}</text>
    <text x="${(labelWidth * 10) / 2}" y="140" transform="scale(.1)" fill="#fff">${label}</text>
    <text aria-hidden="true" x="${labelWidth * 10 + (valueWidth * 10) / 2}" y="150" fill="#010101" fill-opacity=".3" transform="scale(.1)">${value}</text>
    <text x="${labelWidth * 10 + (valueWidth * 10) / 2}" y="140" transform="scale(.1)" fill="#fff" font-weight="bold">${value}</text>
  </g>
</svg>`;
}

const CAPABILITY_SHORT_MAP: Record<CapabilityKind, string> = {
  shell_exec: "shell",
  network_access: "net",
  filesystem_access: "fs",
  env_read: "env",
  obfuscated_code: "obfuscated",
  native_binary: "native",
};

/**
 * Formats behavioral capability & watchdog findings into a Socket.dev-style badge summary
 * (e.g. "Clean" or "2 Flags (postinstall, net)").
 */
export function formatBehaviorBadgeSummary(
  capabilities: CapabilityKind[],
  watchdogFindings: WatchdogFinding[],
): { label: string; value: string; color: string; flags: string[] } {
  const flagSet = new Set<string>();

  for (const f of watchdogFindings) {
    if (f.category === "install_script") flagSet.add("postinstall");
    else if (f.category === "typosquat") flagSet.add("typosquat");
    else if (f.category === "provenance") flagSet.add("provenance");
    else if (f.category === "license") flagSet.add("license");
    else if (f.category in CAPABILITY_SHORT_MAP) {
      flagSet.add(CAPABILITY_SHORT_MAP[f.category as CapabilityKind]);
    }
  }

  for (const cap of capabilities) {
    flagSet.add(CAPABILITY_SHORT_MAP[cap] || cap);
  }

  const flags = Array.from(flagSet);
  if (flags.length === 0) {
    return { label: "Behavior", value: "Clean", color: "#10b981", flags };
  }

  const hasSevere =
    watchdogFindings.some((f) => f.severity === "CRITICAL" || f.severity === "HIGH") ||
    capabilities.includes("shell_exec") ||
    capabilities.includes("obfuscated_code");

  const preview = flags.slice(0, 3).join(", ");
  const suffix = flags.length > 3 ? ` +${flags.length - 3}` : "";
  return {
    label: "Behavior",
    value: `${flags.length} Flag${flags.length === 1 ? "" : "s"} (${preview}${suffix})`,
    color: hasSevere ? "#ef4444" : "#f59e0b",
    flags,
  };
}
