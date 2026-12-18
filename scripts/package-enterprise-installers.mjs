#!/usr/bin/env node

/**
 * Packages deterministic Enterprise MDM & Installer artifacts + SHA-256 checksums
 * for GitHub Releases, SLSA L3 provenance attestation, and Cosign signing.
 *
 * Usage: node scripts/package-enterprise-installers.mjs [--out-dir dist/enterprise-installers] [--version 1.0.2]
 */

import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function parseArgs(argv) {
  let outDir = path.join(ROOT, "dist", "enterprise-installers");
  let versionOverride = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--out-dir" && argv[i + 1]) {
      outDir = path.resolve(argv[++i]);
    } else if (argv[i] === "--version" && argv[i + 1]) {
      versionOverride = argv[++i];
    }
  }
  return { outDir, versionOverride };
}

function sha256File(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function main() {
  const { outDir, versionOverride } = parseArgs(process.argv.slice(2));
  const cliPkg = JSON.parse(fs.readFileSync(path.join(ROOT, "cli", "package.json"), "utf8"));
  const version = versionOverride || cliPkg.version || "1.0.2";

  fs.mkdirSync(outDir, { recursive: true });

  const artifacts = [];

  // 1. macOS Jamf/Kandji Enterprise Installer Template
  const macosInstallSh = path.join(outDir, "devpulse-enterprise-macos-install.sh");
  fs.writeFileSync(
    macosInstallSh,
    `#!/usr/bin/env bash
set -euo pipefail
# DevPulse Enterprise macOS Zero-Touch Installer (v${version})
# Sign mobileconfig payloads with: security cms -S -N "Developer ID Application: <Your Org>" -i devpulse.mobileconfig -o devpulse-signed.mobileconfig
MANAGED_PATH="/Library/Application Support/DevPulse/managed.json"
if [ ! -f "$MANAGED_PATH" ]; then
  echo "Warning: $MANAGED_PATH not present yet; deploy your Jamf/Kandji managed.json payload first." >&2
fi
if command -v brew >/dev/null 2>&1 && ! command -v node >/dev/null 2>&1; then
  brew install node
fi
npm install -g @ritualdev-lab/devpulse-cli@${version}
npm audit signatures || true
devpulse doctor --markdown
`,
    { mode: 0o755 }
  );
  artifacts.push(macosInstallSh);

  // 2. macOS .pkg builder + productsign recipe for Jamf Pro binary distribution
  const macosPkgRecipe = path.join(outDir, "devpulse-macos-pkg-build.sh");
  fs.writeFileSync(
    macosPkgRecipe,
    `#!/usr/bin/env bash
set -euo pipefail
# Build & sign a macOS enterprise .pkg installer for Jamf Pro / Kandji
# Requires Xcode Command Line Tools + Developer ID Installer certificate in Keychain.
SIGN_IDENTITY="\${APPLE_INSTALLER_IDENTITY:-}"
PKG_ROOT="$(mktemp -d)"
mkdir -p "$PKG_ROOT/usr/local/lib/devpulse"
npm pack @ritualdev-lab/devpulse-cli@${version} --pack-destination "$PKG_ROOT/usr/local/lib/devpulse"
pkgbuild --root "$PKG_ROOT" --identifier "in.ritualdev.devpulse.cli" --version "${version}" DevPulseCLI-${version}-unsigned.pkg
if [ -n "$SIGN_IDENTITY" ]; then
  productsign --sign "$SIGN_IDENTITY" DevPulseCLI-${version}-unsigned.pkg DevPulseCLI-${version}-signed.pkg
  pkgutil --check-signature DevPulseCLI-${version}-signed.pkg
else
  echo "Built DevPulseCLI-${version}-unsigned.pkg (set APPLE_INSTALLER_IDENTITY to sign with productsign)."
fi
rm -rf "$PKG_ROOT"
`,
    { mode: 0o755 }
  );
  artifacts.push(macosPkgRecipe);

  // 3. Windows Intune/GPO PowerShell Zero-Touch Installer + Authenticode guidance
  const winPs1 = path.join(outDir, "devpulse-enterprise-windows-intune.ps1");
  fs.writeFileSync(
    winPs1,
    `#Requires -RunAsAdministrator
<#
.SYNOPSIS
  DevPulse Enterprise Windows Intune / GPO Zero-Touch Installer (v${version})
.NOTES
  Sign before AllSigned rollout:
    Set-AuthenticodeSignature -FilePath .\\devpulse-enterprise-windows-intune.ps1 -Certificate (Get-ChildItem Cert:\\CurrentUser\\My -CodeSigningCert | Select-Object -First 1) -TimestampServer http://timestamp.digicert.com
#>
$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$ConfigDir = "C:\\ProgramData\\DevPulse"
$ConfigPath = Join-Path $ConfigDir "managed.json"
if (-not (Test-Path $ConfigPath)) {
  Write-Warning "MDM managed.json missing at $ConfigPath. Push Intune OMA-URI / File payload before enforcing AllSigned fleet checks."
}
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements --silent
}
npm.cmd install -g @ritualdev-lab/devpulse-cli@${version}
devpulse doctor --markdown
`,
    "utf8"
  );
  artifacts.push(winPs1);

  // 4. Linux MDM/Ansible & Debian packaging control recipe
  const linuxInstallSh = path.join(outDir, "devpulse-enterprise-linux-install.sh");
  fs.writeFileSync(
    linuxInstallSh,
    `#!/usr/bin/env bash
set -euo pipefail
# DevPulse Enterprise Linux Zero-Touch Installer (v${version})
if [ ! -f "/etc/devpulse/managed.json" ]; then
  echo "Warning: /etc/devpulse/managed.json not found yet; push via Ansible or cloud-init." >&2
fi
npm install -g @ritualdev-lab/devpulse-cli@${version}
npm audit signatures || true
devpulse doctor --markdown
`,
    { mode: 0o755 }
  );
  artifacts.push(linuxInstallSh);

  const debRecipe = path.join(outDir, "devpulse-deb-control.txt");
  const debControlText = `Package: devpulse-cli
Version: ${version}
Section: utils
Priority: optional
Architecture: all
Depends: nodejs (>= 20.0.0), npm
Maintainer: RitualDev Lab <security@ritualdev.in>
Homepage: https://devpulse.ritualdev.in
Description: DevPulse Enterprise CLI with zero-touch MDM fleet enrollment
`;
  fs.writeFileSync(debRecipe, debControlText, "utf8");
  artifacts.push(debRecipe);

  // Build genuine Debian .deb package on Linux runners when dpkg-deb is installed
  try {
    execFileSync("dpkg-deb", ["--version"], { stdio: "ignore" });
    const debRoot = path.join(outDir, "_deb_staging");
    const debBinDir = path.join(debRoot, "usr", "local", "bin");
    const debLibDir = path.join(debRoot, "usr", "local", "lib", "devpulse-cli");
    const debEtcDir = path.join(debRoot, "etc", "devpulse");
    const debMetaDir = path.join(debRoot, "DEBIAN");
    fs.rmSync(debRoot, { recursive: true, force: true });
    fs.mkdirSync(debBinDir, { recursive: true });
    fs.mkdirSync(debLibDir, { recursive: true });
    fs.mkdirSync(debEtcDir, { recursive: true });
    fs.mkdirSync(debMetaDir, { recursive: true });

    fs.cpSync(path.join(ROOT, "cli", "bin"), path.join(debLibDir, "bin"), { recursive: true });
    fs.cpSync(path.join(ROOT, "cli", "lib"), path.join(debLibDir, "lib"), { recursive: true });
    fs.copyFileSync(path.join(ROOT, "cli", "package.json"), path.join(debLibDir, "package.json"));
    fs.writeFileSync(
      path.join(debBinDir, "devpulse"),
      `#!/usr/bin/env bash\nexec node /usr/local/lib/devpulse-cli/bin/devpulse.js "$@"\n`,
      { mode: 0o755 }
    );
    fs.writeFileSync(path.join(debMetaDir, "control"), debControlText, "utf8");

    const debFile = path.join(outDir, `devpulse-cli_${version}_all.deb`);
    execFileSync("dpkg-deb", ["--build", "--root-owner-group", debRoot, debFile], { stdio: "pipe" });
    fs.rmSync(debRoot, { recursive: true, force: true });
    artifacts.push(debFile);
  } catch {
    /* dpkg-deb unavailable on non-Debian hosts */
  }

  // Optional real Windows Authenticode signing when osslsigncode + PFX are configured in CI
  if (
    process.env.WINDOWS_CODESIGN_PFX &&
    fs.existsSync(process.env.WINDOWS_CODESIGN_PFX) &&
    process.platform !== "win32"
  ) {
    try {
      const signedPs1 = path.join(outDir, "devpulse-enterprise-windows-intune-signed.ps1");
      execFileSync(
        "osslsigncode",
        [
          "sign",
          "-pkcs12",
          process.env.WINDOWS_CODESIGN_PFX,
          "-pass",
          process.env.WINDOWS_CODESIGN_PASSWORD || "",
          "-n",
          "DevPulse Enterprise Installer",
          "-i",
          "https://devpulse.ritualdev.in",
          "-in",
          winPs1,
          "-out",
          signedPs1,
        ],
        { stdio: "inherit" }
      );
      artifacts.push(signedPs1);
    } catch (err) {
      console.warn("Skipping optional osslsigncode step:", err instanceof Error ? err.message : String(err));
    }
  }

  // Deterministic SHA256SUMS.txt + signing manifest
  const checksumLines = artifacts.map((file) => `${sha256File(file)}  ${path.basename(file)}`);
  const checksumsPath = path.join(outDir, "SHA256SUMS.installers.txt");
  fs.writeFileSync(checksumsPath, checksumLines.join("\n") + "\n", "utf8");

  const manifestPath = path.join(outDir, "enterprise-installers.manifest.json");
  fs.writeFileSync(
    manifestPath,
    JSON.stringify(
      {
        version,
        generatedAt: new Date().toISOString(),
        helmChartOci: `oci://ghcr.io/ritualdev-lab/charts/devpulse:${version}`,
        artifacts: artifacts.map((file) => ({
          filename: path.basename(file),
          sha256: sha256File(file),
          bytes: fs.statSync(file).size,
        })),
      },
      null,
      2
    ) + "\n",
    "utf8"
  );

  console.log(`Packaged ${artifacts.length} enterprise installer artifacts into ${outDir}`);
}

main();
