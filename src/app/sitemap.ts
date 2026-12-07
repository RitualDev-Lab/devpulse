import type { MetadataRoute } from "next";
import { PUBLIC_APP_URL } from "@/lib/config/app-url";

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  const routes: Array<{
    path: string;
    changeFrequency: MetadataRoute.Sitemap[number]["changeFrequency"];
    priority: number;
  }> = [
    { path: "/", changeFrequency: "daily", priority: 1.0 },
    { path: "/ossinsight-alternative", changeFrequency: "weekly", priority: 0.95 },
    { path: "/dashboard?demo=1", changeFrequency: "daily", priority: 0.9 },
    { path: "/dashboard/packages?demo=1", changeFrequency: "weekly", priority: 0.8 },
    { path: "/dashboard/crashes?demo=1", changeFrequency: "weekly", priority: 0.8 },
    { path: "/dashboard/traces?demo=1", changeFrequency: "weekly", priority: 0.8 },
    { path: "/dashboard/logs?demo=1", changeFrequency: "weekly", priority: 0.75 },
    { path: "/dashboard/security?demo=1", changeFrequency: "weekly", priority: 0.8 },
    { path: "/dashboard/mcp?demo=1", changeFrequency: "weekly", priority: 0.8 },
    { path: "/dashboard/analytics?demo=1", changeFrequency: "weekly", priority: 0.75 },
    { path: "/dashboard/flags?demo=1", changeFrequency: "weekly", priority: 0.75 },
    { path: "/dashboard/uptime?demo=1", changeFrequency: "weekly", priority: 0.75 },
    { path: "/dashboard/revenue?demo=1", changeFrequency: "weekly", priority: 0.75 },
    { path: "/report/ritual-core", changeFrequency: "weekly", priority: 0.7 },
    { path: "/docs", changeFrequency: "weekly", priority: 0.85 },
    { path: "/docs/devpulse-yaml", changeFrequency: "monthly", priority: 0.7 },
    { path: "/accessibility", changeFrequency: "monthly", priority: 0.65 },
    { path: "/security", changeFrequency: "monthly", priority: 0.75 },
    { path: "/trust", changeFrequency: "monthly", priority: 0.7 },
    { path: "/privacy", changeFrequency: "monthly", priority: 0.7 },
    { path: "/terms", changeFrequency: "monthly", priority: 0.7 },
    { path: "/privacy/subprocessors", changeFrequency: "monthly", priority: 0.6 },
    { path: "/privacy/dpdp", changeFrequency: "monthly", priority: 0.6 },
    { path: "/llms.txt", changeFrequency: "weekly", priority: 0.7 },
    { path: "/llms-full.txt", changeFrequency: "weekly", priority: 0.65 },
    { path: "/openapi.json", changeFrequency: "weekly", priority: 0.65 },
  ];

  return routes.map((entry) => ({
    url: `${PUBLIC_APP_URL}${entry.path}`,
    lastModified: now,
    changeFrequency: entry.changeFrequency,
    priority: entry.priority,
  }));
}
