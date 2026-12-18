import type { OrgPolicyJson } from "@/lib/security/org-policy";

export interface ManagedConfigOptions {
  orgEnrollmentToken: string;
  endpoint: string;
  organizationId: string;
  organizationName: string;
  projectId: string;
  projectSlug: string;
  policy: OrgPolicyJson;
}

export const MANAGED_CONFIG_OS_PATHS = {
  macos: "/Library/Application Support/DevPulse/managed.json",
  windows: "C:\\ProgramData\\DevPulse\\managed.json",
  linux: "/etc/devpulse/managed.json",
} as const;

export function buildManagedJsonString(opts: ManagedConfigOptions): string {
  return (
    JSON.stringify(
      {
        version: 1,
        endpoint: opts.endpoint.replace(/\/+$/, ""),
        organizationId: opts.organizationId,
        organizationName: opts.organizationName,
        projectId: opts.projectId,
        projectSlug: opts.projectSlug,
        orgEnrollmentToken: opts.orgEnrollmentToken,
        policy: {
          enforcePiiScrubbing: opts.policy.enforcePiiScrubbing,
          approvedPreset: opts.policy.approvedPreset,
          approvedModules: opts.policy.approvedModules,
          mcpAllowedTools: opts.policy.mcpAllowedTools,
        },
      },
      null,
      2
    ) + "\n"
  );
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Generates an Apple MDM `.mobileconfig` profile (Jamf Pro / Kandji) plus Homebrew CLI setup.
 */
export function buildMacosMdmArtifacts(opts: ManagedConfigOptions): {
  mobileconfigXml: string;
  installScriptSh: string;
} {
  const managedJson = buildManagedJsonString(opts);
  const managedJsonB64 = Buffer.from(managedJson, "utf8").toString("base64");
  const safeOrg = opts.organizationName.replace(/[^A-Za-z0-9._ -]/g, "");
  const slug = opts.organizationId.replace(/[^a-zA-Z0-9_-]/g, "");

  const mobileconfigXml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>PayloadDisplayName</key>
      <string>DevPulse Managed CLI Policy (${escapeXml(safeOrg)})</string>
      <key>PayloadIdentifier</key>
      <string>in.ritualdev.devpulse.managed.${escapeXml(slug)}</string>
      <key>PayloadType</key>
      <string>in.ritualdev.devpulse</string>
      <key>PayloadUUID</key>
      <string>9A34E7D2-8C44-4B1E-B8C0-2A8E40B4D901</string>
      <key>PayloadVersion</key>
      <integer>1</integer>
      <key>ManagedJsonBase64</key>
      <string>${managedJsonB64}</string>
    </dict>
  </array>
  <key>PayloadDescription</key>
  <string>Zero-touch MDM enrollment config for DevPulse developer workstations.</string>
  <key>PayloadDisplayName</key>
  <string>DevPulse Enterprise Telemetry (${escapeXml(safeOrg)})</string>
  <key>PayloadIdentifier</key>
  <string>in.ritualdev.devpulse.profile.${escapeXml(slug)}</string>
  <key>PayloadScope</key>
  <string>System</string>
  <key>PayloadType</key>
  <string>Configuration</string>
  <key>PayloadUUID</key>
  <string>E2D5F9C1-5F2B-4D7A-9B01-01A5C27D8312</string>
  <key>PayloadVersion</key>
  <integer>1</integer>
</dict>
</plist>
`;

  const installScriptSh = `#!/usr/bin/env bash
set -euo pipefail
# Jamf Pro / Kandji 1-click macOS Fleet Deployment
mkdir -p "/Library/Application Support/DevPulse"
cat <<'JSON' > "${MANAGED_CONFIG_OS_PATHS.macos}"
${managedJson.trim()}
JSON
chmod 0644 "${MANAGED_CONFIG_OS_PATHS.macos}"
if command -v brew >/dev/null 2>&1; then
  brew install node || true
fi
npm install -g @ritualdev-lab/devpulse-cli
npm audit signatures || true
devpulse doctor --markdown
`;

  return { mobileconfigXml, installScriptSh };
}

/**
 * Generates a Microsoft Intune / GPO PowerShell script writing `C:\ProgramData\DevPulse\managed.json`.
 */
export function buildWindowsIntuneScript(opts: ManagedConfigOptions): string {
  const managedJson = buildManagedJsonString(opts).trim();
  return `#Requires -RunAsAdministrator
# Microsoft Intune / GPO Zero-Touch DevPulse Fleet Installer
$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$ConfigDir = "C:\\ProgramData\\DevPulse"
$ConfigPath = "${MANAGED_CONFIG_OS_PATHS.windows}"

New-Item -ItemType Directory -Force -Path $ConfigDir | Out-Null
$ManagedJson = @'
${managedJson}
'@
[IO.File]::WriteAllText($ConfigPath, $ManagedJson, [Text.UTF8Encoding]::new($false))

# Install Node.js LTS via winget if absent, then install DevPulse CLI globally
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements --silent
}
npm.cmd install -g @ritualdev-lab/devpulse-cli

# Trigger zero-touch fleet enrollment for the workstation
devpulse doctor --markdown
`;
}

/**
 * Generates Linux Ansible playbook & curl installer writing `/etc/devpulse/managed.json`.
 */
export function buildLinuxMdmArtifacts(opts: ManagedConfigOptions): {
  curlScriptSh: string;
  ansibleYaml: string;
} {
  const managedJson = buildManagedJsonString(opts).trim();
  const curlScriptSh = `#!/usr/bin/env bash
set -euo pipefail
# Linux MDM / Cloud-Init Zero-Touch DevPulse Fleet Installer
sudo mkdir -p /etc/devpulse
sudo tee "${MANAGED_CONFIG_OS_PATHS.linux}" >/dev/null <<'JSON'
${managedJson}
JSON
sudo chmod 0644 "${MANAGED_CONFIG_OS_PATHS.linux}"
npm install -g @ritualdev-lab/devpulse-cli
npm audit signatures || true
devpulse doctor --markdown
`;

  const indentedJson = managedJson
    .split("\n")
    .map((line) => `          ${line}`)
    .join("\n");

  const ansibleYaml = `- name: Deploy DevPulse Zero-Touch CLI & MDM Policy
  hosts: dev_workstations
  become: true
  tasks:
    - name: Ensure /etc/devpulse directory exists
      ansible.builtin.file:
        path: /etc/devpulse
        state: directory
        mode: "0755"

    - name: Write DevPulse managed.json enrollment policy
      ansible.builtin.copy:
        dest: "${MANAGED_CONFIG_OS_PATHS.linux}"
        mode: "0644"
        content: |
${indentedJson}

    - name: Install @ritualdev-lab/devpulse-cli globally
      community.general.npm:
        name: "@ritualdev-lab/devpulse-cli"
        global: true
        state: present

    - name: Trigger first zero-touch workstation enrollment check
      ansible.builtin.command: devpulse doctor --markdown
      changed_when: false
`;

  return { curlScriptSh, ansibleYaml };
}

export interface SelfHostLauncherSpec {
  cloudflareDeployUrl: string;
  cloudflareCliCmd: string;
  dockerOneLinerSh: string;
  helmOciInstallCmd: string;
  helmAirgapInstallCmd: string;
}

export interface EnterpriseSigningSpec {
  macosMobileconfigSignCmd: string;
  macosPkgSignCmd: string;
  windowsAuthenticodeCmd: string;
  helmOciCosignVerifyCmd: string;
  npmProvenanceVerifyCmd: string;
}

export function buildEnterpriseSigningCommands(version = "1.0.0"): EnterpriseSigningSpec {
  return {
    macosMobileconfigSignCmd:
      'security cms -S -N "Developer ID Application: Your Org" -i devpulse-enterprise.mobileconfig -o devpulse-enterprise-signed.mobileconfig',
    macosPkgSignCmd: [
      `npm pack @ritualdev-lab/devpulse-cli --pack-destination ./pkg-root/usr/local/lib/devpulse`,
      `pkgbuild --root ./pkg-root --identifier in.ritualdev.devpulse.cli --version ${version} DevPulseCLI-unsigned.pkg`,
      `productsign --sign "Developer ID Installer: Your Org" DevPulseCLI-unsigned.pkg DevPulseCLI-signed.pkg`,
    ].join("\n"),
    windowsAuthenticodeCmd:
      'Set-AuthenticodeSignature -FilePath .\\install-devpulse-intune.ps1 -Certificate (Get-ChildItem Cert:\\CurrentUser\\My -CodeSigningCert | Select-Object -First 1) -TimestampServer http://timestamp.digicert.com',
    helmOciCosignVerifyCmd: [
      `cosign verify ghcr.io/ritualdev-lab/charts/devpulse:${version} \\`,
      `  --certificate-oidc-issuer https://token.actions.githubusercontent.com \\`,
      `  --certificate-identity-regexp '^https://github\\.com/RitualDev-Lab/devpulse/'`,
    ].join("\n"),
    npmProvenanceVerifyCmd: "npm audit signatures",
  };
}

export function buildSelfHostLaunchers(hostUrl: string): SelfHostLauncherSpec {
  const cleanUrl = hostUrl.replace(/\/+$/, "");
  return {
    cloudflareDeployUrl:
      "https://deploy.workers.cloudflare.com/?url=https://github.com/RitualDev-Lab/devpulse",
    cloudflareCliCmd: [
      "git clone https://github.com/RitualDev-Lab/devpulse.git && cd devpulse",
      "npm ci && npm run build:cf && npx wrangler deploy --env production",
    ].join("\n"),
    dockerOneLinerSh: `curl -fsSL https://raw.githubusercontent.com/RitualDev-Lab/devpulse/main/scripts/install-selfhost.sh | bash`,
    helmOciInstallCmd: [
      "helm upgrade --install devpulse oci://ghcr.io/ritualdev-lab/charts/devpulse \\",
      "  --namespace devpulse --create-namespace \\",
      `  --set ingress.host=${cleanUrl.replace(/^https?:\/\//, "")}`,
    ].join("\n"),
    helmAirgapInstallCmd: [
      "helm upgrade --install devpulse ./deploy/helm/devpulse \\",
      "  --namespace devpulse --create-namespace \\",
      "  --set global.imageRegistry=registry.internal.corp \\",
      "  --set networkPolicy.airgappedZeroEgress=true",
    ].join("\n"),
  };
}
