"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Check, Copy, ShieldCheck, Terminal, Sparkles, ArrowRight } from "lucide-react";

type ProofTab = "demo" | "status" | "badge";

export function HomeQuickProofWedge() {
  const [tab, setTab] = useState<ProofTab>("demo");
  const [copied, setCopied] = useState(false);
  const [badgePkg, setBadgePkg] = useState("@ritualdev-lab/devpulse-js");

  const cleanPkg = badgePkg.trim() || "@ritualdev-lab/devpulse-js";
  const encodedPkg = encodeURIComponent(cleanPkg);
  const behaviorBadgeUrl = `https://devpulse.ritualdev.in/badge/behavior/npm/${encodedPkg}.svg`;
  const behaviorMarkdown = `[![DevPulse Behavior](${behaviorBadgeUrl})](https://devpulse.ritualdev.in/pkg/npm/${encodedPkg})`;

  const commandByTab: Record<ProofTab, string> = {
    demo: "npx -y @ritualdev-lab/devpulse-cli demo",
    status: `npx -y @ritualdev-lab/devpulse-cli status ${cleanPkg}`,
    badge: behaviorMarkdown,
  };

  const handleCopy = () => {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    navigator.clipboard.writeText(commandByTab[tab]).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="max-w-3xl mx-auto mt-6 text-left rounded-2xl bg-zinc-900/75 border border-zinc-800 shadow-2xl overflow-hidden">
      {/* Header Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-zinc-950/80 border-b border-zinc-800/80">
        <div className="flex flex-wrap items-center gap-1.5 text-xs font-mono">
          <button
            type="button"
            onClick={() => {
              setTab("demo");
              setCopied(false);
            }}
            className={`px-2.5 py-1 rounded-lg transition ${
              tab === "demo"
                ? "bg-indigo-600 text-white font-semibold"
                : "text-zinc-400 hover:text-white hover:bg-zinc-900"
            }`}
          >
            1. 5s Terminal Demo
          </button>
          <button
            type="button"
            onClick={() => {
              setTab("status");
              setCopied(false);
            }}
            className={`px-2.5 py-1 rounded-lg transition ${
              tab === "status"
                ? "bg-indigo-600 text-white font-semibold"
                : "text-zinc-400 hover:text-white hover:bg-zinc-900"
            }`}
          >
            2. Live npm + PyPI Check
          </button>
          <button
            type="button"
            onClick={() => {
              setTab("badge");
              setCopied(false);
            }}
            className={`px-2.5 py-1 rounded-lg transition ${
              tab === "badge"
                ? "bg-cyan-500 text-zinc-950 font-bold"
                : "text-zinc-400 hover:text-white hover:bg-zinc-900"
            }`}
          >
            3. Free README Badge
          </button>
        </div>

        <span className="text-[10px] font-mono text-emerald-400 inline-flex items-center gap-1">
          <Sparkles className="w-3 h-3" />
          Zero signup &middot; Runs in 10s
        </span>
      </div>

      {/* Command Input Row */}
      <div className="p-4 space-y-3">
        {tab === "badge" && (
          <div className="flex items-center gap-2 text-xs">
            <label htmlFor="hero-badge-pkg" className="text-zinc-400 font-mono shrink-0">
              npm pkg:
            </label>
            <input
              id="hero-badge-pkg"
              value={badgePkg}
              onChange={(e) => setBadgePkg(e.target.value)}
              placeholder="@scope/package"
              className="flex-1 px-2.5 py-1 rounded-lg bg-zinc-950 border border-zinc-800 text-zinc-100 font-mono text-xs focus:outline-none focus:border-cyan-500"
            />
            <Link
              href={`/pkg/npm/${encodedPkg}`}
              className="text-cyan-300 hover:text-white font-mono text-[11px] shrink-0 inline-flex items-center gap-1"
            >
              <span>Inspect Report</span>
              <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
        )}

        <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 font-mono text-xs text-zinc-100">
          <div className="flex items-center gap-2 overflow-x-auto">
            <span className="text-emerald-400 select-none shrink-0">$</span>
            <span className="whitespace-nowrap">{commandByTab[tab]}</span>
          </div>
          <button
            type="button"
            onClick={handleCopy}
            className="px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 text-[11px] inline-flex items-center gap-1 shrink-0 transition"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? "Copied" : "Copy"}</span>
          </button>
        </div>

        {/* Instant Simulated Output Proof */}
        <div className="rounded-xl bg-zinc-950/90 border border-zinc-800/80 p-3 font-mono text-[11px] text-zinc-300 space-y-1">
          {tab === "demo" && (
            <>
              <div className="text-zinc-500"># Sample output from devpulse demo (local simulation, 0 API keys):</div>
              <div>
                <span className="text-amber-300">[Crash Fingerprint]</span>{" "}
                TypeError: Cannot read properties of undefined (4c92a1) &middot;{" "}
                <span className="text-emerald-400">99.94% crash-free</span>
              </div>
              <div>
                <span className="text-cyan-300">[Web Vitals + Trace]</span>{" "}
                LCP P95 1420ms &middot; INP 78ms &middot; POST /api/checkout (184ms P95)
              </div>
              <div>
                <span className="text-indigo-300">[Edge Uptime Regions]</span>{" "}
                iad=UP (31ms) | fra=UP (44ms) | sin=UP (52ms)
              </div>
            </>
          )}
          {tab === "status" && (
            <>
              <div className="text-zinc-500"># Queries live npm + PyPI daily points &amp; prints README SVG endpoints:</div>
              <div>
                <span className="text-emerald-400">✓</span> Package 7d / 30d rollup + live{" "}
                <span className="text-cyan-300">/api/badge/downloads/{cleanPkg}.svg</span> &amp;{" "}
                <span className="text-cyan-300">/report/{cleanPkg}</span>
              </div>
            </>
          )}
          {tab === "badge" && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-zinc-400">
                Drop into <code className="text-zinc-200">README.md</code> for automatic CVE + AST risk + download backlinks:
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[10px]">
                <ShieldCheck className="w-3 h-3" />
                <span>Behavior &amp; SBOM Verified</span>
              </span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400 pt-0.5">
          <span>
            <strong className="text-zinc-200">Solo &amp; OSS ($0):</strong> 50k events/mo + unlimited MIT self-host.
          </span>
          <span className="inline-flex items-center gap-1 text-indigo-300 font-medium">
            <Terminal className="w-3 h-3" />
            <span>Team CI Gate, SAML &amp; BYOS starts at $14–$49/mo</span>
          </span>
        </div>
      </div>
    </div>
  );
}
