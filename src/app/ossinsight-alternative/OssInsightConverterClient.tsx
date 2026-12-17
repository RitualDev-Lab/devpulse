"use client";

import React, { useMemo, useState } from "react";
import { Activity, ArrowRight, Check, Copy, Download, ShieldCheck, Sparkles, Star, Terminal } from "lucide-react";

function normalizeSlugFromInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "ritual-core";

  // Parse owner/repo from pasted next.ossinsight.io URL or GitHub slug
  const ossMatch = trimmed.match(/repo_name=([^&"'\s)]+)|github\.com\/([^/\s]+\/[^/\s?#]+)/i);
  const repoPath = decodeURIComponent(ossMatch?.[1] || ossMatch?.[2] || trimmed);
  const leaf = repoPath.split("/").filter(Boolean).pop() || repoPath;
  return (
    leaf
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "my-project"
  );
}

interface PreviewMetricSummary {
  starsLabel: string;
  downloadsLabel: string;
  healthLabel: string;
  securityLabel: string;
  views90d: string;
  clones30d: string;
  npmMonthly: string;
  pypiMonthly: string;
  trendBars: number[];
}

function buildDemoBadgeMetrics(slug: string): PreviewMetricSummary {
  if (slug === "devpulse" || slug === "ritual-core") {
    return {
      starsLabel: "1,480 stars",
      downloadsLabel: "28.9k / mo",
      healthLabel: "99.97% crash-free",
      securityLabel: "0 Critical CVEs",
      views90d: "64,200",
      clones30d: "8,940",
      npmMonthly: "18.4k",
      pypiMonthly: "6.3k",
      trendBars: [34, 41, 38, 46, 52, 49, 58, 63, 68, 74, 79, 86, 92, 100],
    };
  }
  let hash = 0;
  for (let i = 0; i < slug.length; i += 1) {
    hash = (hash * 31 + slug.charCodeAt(i)) % 10000;
  }
  const stars = 820 + (hash % 4200);
  const dlK = (12 + (hash % 74)).toFixed(1);
  const health = (99.4 + (hash % 55) / 100).toFixed(2);
  return {
    starsLabel: `${stars.toLocaleString("en-US")} stars`,
    downloadsLabel: `${dlK}k / mo`,
    healthLabel: `${health}% crash-free`,
    securityLabel: "0 Critical CVEs",
    views90d: `${(22 + (hash % 68)).toLocaleString("en-US")},400`,
    clones30d: `${(3 + (hash % 14)).toLocaleString("en-US")},180`,
    npmMonthly: `${(7 + (hash % 32)).toFixed(1)}k`,
    pypiMonthly: `${(2 + (hash % 18)).toFixed(1)}k`,
    trendBars: Array.from({ length: 14 }, (_, i) => 28 + ((hash + i * 11) % 68)),
  };
}

const PRESET_EXAMPLES = [
  {
    label: "RitualDev-Lab/devpulse",
    value: "https://next.ossinsight.io/widgets/official/analyze-repo-stars-history?repo_id=41986369&repo_name=RitualDev-Lab/devpulse",
  },
  {
    label: "vercel/next.js",
    value: "https://github.com/vercel/next.js",
  },
  {
    label: "fastapi/fastapi",
    value: "https://next.ossinsight.io/widgets/official/analyze-repo-stars-history?repo_name=fastapi/fastapi",
  },
];

export function OssInsightConverterClient() {
  const [input, setInput] = useState(
    "https://next.ossinsight.io/widgets/official/analyze-repo-stars-history?repo_id=41986369&repo_name=RitualDev-Lab/devpulse"
  );
  const [customSlug, setCustomSlug] = useState("");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const resolvedSlug = useMemo(
    () => (customSlug.trim() ? normalizeSlugFromInput(customSlug) : normalizeSlugFromInput(input)),
    [input, customSlug]
  );

  const demoMetrics = useMemo(() => buildDemoBadgeMetrics(resolvedSlug), [resolvedSlug]);

  const shields = useMemo(() => {
    const base = "https://devpulse.ritualdev.in";
    return [
      {
        id: "stars",
        label: "GitHub Stars Badge",
        badgeLeft: "DevPulse Stars",
        badgeRight: demoMetrics.starsLabel,
        badgeTone: "#6366f1",
        markdown: `[![DevPulse Stars](${base}/api/badge/stars/${resolvedSlug}.svg)](${base}/dashboard?demo=1)`,
        url: `${base}/api/badge/stars/${resolvedSlug}.svg`,
      },
      {
        id: "downloads",
        label: "Multi-Registry Downloads (npm + PyPI + Crates + Docker)",
        badgeLeft: "npm + PyPI + Docker",
        badgeRight: demoMetrics.downloadsLabel,
        badgeTone: "#06b6d4",
        markdown: `[![DevPulse Downloads](${base}/api/badge/downloads/${resolvedSlug}.svg)](${base}/dashboard/packages?demo=1)`,
        url: `${base}/api/badge/downloads/${resolvedSlug}.svg`,
      },
      {
        id: "health",
        label: "Crash-Free Runtime Health Badge",
        badgeLeft: "Runtime Health",
        badgeRight: demoMetrics.healthLabel,
        badgeTone: "#10b981",
        markdown: `[![DevPulse Health](${base}/api/badge/health/${resolvedSlug}.svg)](${base}/dashboard/crashes?demo=1)`,
        url: `${base}/api/badge/health/${resolvedSlug}.svg`,
      },
      {
        id: "security",
        label: "OSV.dev & SBOM CVE Security Badge",
        badgeLeft: "SBOM & OSV",
        badgeRight: demoMetrics.securityLabel,
        badgeTone: "#8b5cf6",
        markdown: `[![DevPulse Security](${base}/api/badge/security/${resolvedSlug}.svg)](${base}/dashboard/security?demo=1)`,
        url: `${base}/api/badge/security/${resolvedSlug}.svg`,
      },
    ];
  }, [resolvedSlug, demoMetrics]);

  const copySnippet = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  return (
    <div className="p-6 rounded-3xl bg-zinc-900/90 border border-zinc-800 space-y-5 shadow-2xl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-cyan-400" />
            <span>1-Click OSSInsight URL &rarr; DevPulse Badge Converter</span>
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Paste any frozen <code className="text-zinc-200">next.ossinsight.io</code> widget URL, GitHub URL, or <code className="text-zinc-200">owner/repo</code> slug below.
          </p>
        </div>
        <span className="text-[11px] font-mono px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
          Demo Preview &bull; Slug: {resolvedSlug}
        </span>
      </div>

      {/* Quick Presets */}
      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        <span className="text-zinc-500 font-semibold">Sample repos:</span>
        {PRESET_EXAMPLES.map((preset) => (
          <button
            key={preset.label}
            type="button"
            onClick={() => {
              setInput(preset.value);
              setCustomSlug("");
            }}
            className="px-2.5 py-1 rounded-lg bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 font-mono transition"
          >
            {preset.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="md:col-span-2">
          <label className="block text-[11px] font-semibold text-zinc-400 mb-1">
            OSSInsight Widget URL / GitHub Repo
          </label>
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="https://next.ossinsight.io/widgets/...?repo_name=owner/repo"
            className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-white"
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-zinc-400 mb-1">
            Override DevPulse Slug (optional)
          </label>
          <input
            type="text"
            value={customSlug}
            onChange={(e) => setCustomSlug(e.target.value)}
            placeholder="e.g. ritual-core"
            className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-white"
          />
        </div>
      </div>

      {/* Demo Telemetry Snapshot + 14-Day Archive Bar Preview */}
      <div className="p-4 rounded-2xl bg-zinc-950/90 border border-zinc-800 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold text-white flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 text-cyan-400" />
            <span>Live Demo Telemetry Snapshot for <code className="text-cyan-300">{resolvedSlug}</code></span>
          </span>
          <span className="text-[11px] font-mono text-zinc-500">Permanent Turso Snapshot (Beats GitHub 14-Day Truncation)</span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
          <div className="p-3 rounded-xl bg-zinc-900 border border-zinc-800">
            <div className="text-[11px] text-zinc-400 flex items-center gap-1">
              <Star className="w-3 h-3 text-amber-400" />
              <span>GitHub Views (90d)</span>
            </div>
            <div className="text-sm font-black font-mono text-white mt-0.5">{demoMetrics.views90d}</div>
          </div>
          <div className="p-3 rounded-xl bg-zinc-900 border border-zinc-800">
            <div className="text-[11px] text-zinc-400 flex items-center gap-1">
              <Download className="w-3 h-3 text-cyan-400" />
              <span>Git Clones (30d)</span>
            </div>
            <div className="text-sm font-black font-mono text-cyan-300 mt-0.5">{demoMetrics.clones30d}</div>
          </div>
          <div className="p-3 rounded-xl bg-zinc-900 border border-zinc-800">
            <div className="text-[11px] text-zinc-400">npm + PyPI Rollup</div>
            <div className="text-sm font-black font-mono text-emerald-300 mt-0.5">
              {demoMetrics.npmMonthly} / {demoMetrics.pypiMonthly}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-zinc-900 border border-zinc-800">
            <div className="text-[11px] text-zinc-400 flex items-center gap-1">
              <ShieldCheck className="w-3 h-3 text-violet-400" />
              <span>Runtime Health</span>
            </div>
            <div className="text-sm font-black font-mono text-white mt-0.5">{demoMetrics.healthLabel}</div>
          </div>
        </div>

        <div className="flex items-end gap-1.5 h-12 pt-1" aria-label="14-day retained snapshot trend demo">
          {demoMetrics.trendBars.map((val, idx) => (
            <div
              key={idx}
              className="flex-1 rounded-t bg-gradient-to-t from-indigo-600/70 to-cyan-400/90 transition-all"
              style={{ height: `${Math.max(18, val)}%` }}
              title={`Day ${idx + 1}: ${val}% relative activity`}
            />
          ))}
        </div>
      </div>

      <div className="space-y-2.5">
        {shields.map((item) => (
          <div
            key={item.id}
            className="p-3.5 rounded-2xl bg-zinc-950 border border-zinc-800 space-y-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="text-xs font-semibold text-white">{item.label}</span>
                {/* Visual Shield Preview */}
                <span className="inline-flex items-center overflow-hidden rounded-md border border-zinc-700/80 text-[10px] font-mono shadow-sm">
                  <span className="bg-zinc-800 px-2 py-0.5 text-zinc-200">{item.badgeLeft}</span>
                  <span
                    className="px-2 py-0.5 font-bold text-white"
                    style={{ backgroundColor: item.badgeTone }}
                  >
                    {item.badgeRight}
                  </span>
                </span>
              </div>
              <button
                type="button"
                onClick={() => copySnippet(item.id, item.markdown)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-[11px] text-zinc-200 transition"
              >
                {copiedKey === item.id ? (
                  <Check className="w-3 h-3 text-emerald-400" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                <span>{copiedKey === item.id ? "Copied Markdown" : "Copy Markdown"}</span>
              </button>
            </div>
            <pre className="p-2.5 rounded-xl bg-zinc-900/90 border border-zinc-800/80 text-[11px] font-mono text-cyan-300 overflow-x-auto">
              {item.markdown}
            </pre>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-zinc-800">
        <div className="flex items-center gap-2 text-xs text-zinc-400 font-mono">
          <Terminal className="w-3.5 h-3.5 text-indigo-400" />
          <span>ETag cached at Cloudflare Edge &bull; No 14-day GitHub traffic truncation</span>
        </div>
        <a
          href="/dashboard?demo=1"
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-bold text-white transition"
        >
          <span>Try Live Demo Workspace</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </a>
      </div>
    </div>
  );
}
