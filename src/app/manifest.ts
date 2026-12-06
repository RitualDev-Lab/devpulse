import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "DevPulse — Unified Developer Headquarters & Telemetry Engine",
    short_name: "DevPulse",
    description:
      "Open-source command center unifying Multi-Git PRs, 23+ package registries, OTLP traces, Loki logs, crash symbolication, SBOM CVEs, MCP analytics, and Stripe/Dodo MRR.",
    start_url: "/",
    display: "standalone",
    background_color: "#09090b",
    theme_color: "#4f46e5",
    categories: ["developer", "productivity", "utilities"],
    icons: [
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
      },
      {
        src: "/favicon.ico",
        sizes: "32x32",
        type: "image/x-icon",
      },
    ],
  };
}
