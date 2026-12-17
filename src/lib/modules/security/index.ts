import type { DevPulseModuleDefinition } from "../types";

export const securityModule: DevPulseModuleDefinition = {
  id: "security",
  label: "Security & SBOM",
  description: "OSV.dev vulnerability scanning, OpenSSF Scorecard metrics, CycloneDX SBOMs, and IDP readiness gates.",
  navGroup: "Security & AI",
  optional: true,
  requiredSources: [
    "githubRepo",
    "gitRepo",
    "npmPackage",
    "pypiPackage",
    "rustCrate",
    "goModule",
    "dockerImage",
  ],
  ingestEndpoints: [
    {
      method: "GET",
      path: "/api/v1/security/sbom",
      protocol: "CycloneDX / OSV",
      description: "Generates and exports project CycloneDX SBOM and OSV advisories.",
    },
  ],
  navPage: {
    href: "/dashboard/security",
    label: "Security & SBOM",
    iconKey: "shield-alert",
    order: 10,
  },
  activation: { anyOf: ["hasPackages", "hasGit"] },
  widgets: [],
};
