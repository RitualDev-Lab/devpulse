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
    { path: "/pkg/npm/%40ritualdev-lab/devpulse-js", changeFrequency: "weekly", priority: 0.85 },
    { path: "/pkg/npm/%40ritualdev-lab/devpulse-next", changeFrequency: "weekly", priority: 0.85 },
    { path: "/pkg/npm/%40ritualdev-lab/devpulse-cli", changeFrequency: "weekly", priority: 0.85 },
    { path: "/pkg/npm/%40ritualdev-lab/devpulse-mcp", changeFrequency: "weekly", priority: 0.85 },
    { path: "/pkg/npm/%40ritualdev-lab/devpulse-react-native", changeFrequency: "weekly", priority: 0.85 },
    { path: "/pkg/pypi/devpulse-sdk", changeFrequency: "weekly", priority: 0.85 },
    { path: "/pkg/npm/next", changeFrequency: "weekly", priority: 0.75 },
    { path: "/pkg/pypi/fastapi", changeFrequency: "weekly", priority: 0.75 },
    { path: "/pkg/crates/serde", changeFrequency: "weekly", priority: 0.75 },
    { path: "/pkg/go/github.com/gin-gonic/gin", changeFrequency: "weekly", priority: 0.75 },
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
  ];

  return routes.map((entry) => ({
    url: `${PUBLIC_APP_URL}${entry.path}`,
    lastModified: now,
    changeFrequency: entry.changeFrequency,
    priority: entry.priority,
  }));
}
