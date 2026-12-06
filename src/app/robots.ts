import type { MetadataRoute } from "next";
import { PUBLIC_APP_URL } from "@/lib/config/app-url";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: [
          "/",
          "/ossinsight-alternative",
          "/docs",
          "/docs/devpulse-yaml",
          "/trust",
          "/privacy",
          "/terms",
          "/accessibility",
          "/report/",
          "/portal/",
          "/api/badge/",
          "/api/og",
          "/llms.txt",
          "/llms-full.txt",
          "/openapi.json",
          "/.well-known/ai-plugin.json",
        ],
        disallow: [
          "/api/v1/",
          "/api/auth/",
          "/api/scim/",
          "/api/cron/",
          "/auth/",
          "/embed/",
        ],
      },
      // Explicitly welcome AI Search & Generative Engine crawlers (GEO / AIO)
      {
        userAgent: [
          "GPTBot",
          "OAI-SearchBot",
          "ChatGPT-User",
          "ClaudeBot",
          "Claude-Web",
          "anthropic-ai",
          "PerplexityBot",
          "Perplexity-User",
          "Google-Extended",
          "Applebot-Extended",
          "Bytespider",
          "CCBot",
        ],
        allow: [
          "/",
          "/ossinsight-alternative",
          "/docs",
          "/docs/devpulse-yaml",
          "/trust",
          "/privacy",
          "/terms",
          "/accessibility",
          "/report/",
          "/llms.txt",
          "/llms-full.txt",
          "/openapi.json",
          "/.well-known/ai-plugin.json",
          "/api/badge/",
        ],
        disallow: ["/api/v1/", "/api/auth/", "/api/scim/", "/api/cron/", "/auth/"],
      },
    ],
    sitemap: `${PUBLIC_APP_URL}/sitemap.xml`,
    host: PUBLIC_APP_URL,
  };
}
