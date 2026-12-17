"use client";

import React, { useState } from "react";
import { Copy, Check, Code2, Terminal, Key, Eye, EyeOff, ShieldCheck } from "lucide-react";
import {
  getPythonSnippet,
  getNodeSnippet,
  getRustSnippet,
  getGoSnippet,
  getDotnetSnippet,
  getJvmSnippet,
  getPhpSnippet,
  getSwiftSnippet,
  getCppSnippet,
  getRubySnippet,
  getCliSnippet,
  getWebAppSnippet,
  getStandardIngestSnippets,
  type StandardIngestPlatformId,
} from "@/lib/sdk-generator";
import { displaySnippetKey } from "@/lib/security/mask-key";

interface TelemetrySetupCardProps {
  apiKey: string;
  projectId?: string;
}

type SdkTabId =
  | "web"
  | "node"
  | "python"
  | "jvm"
  | "android"
  | "dotnet"
  | "rust"
  | "go"
  | "php"
  | "swift"
  | "cpp"
  | "ruby"
  | "cli";

type ProtocolLayerTab = "sentry" | "otel" | "flags" | "legacy";

export function TelemetrySetupCard({ apiKey, projectId }: TelemetrySetupCardProps) {
  const [tab, setTab] = useState<SdkTabId>("web");
  const [layer, setLayer] = useState<ProtocolLayerTab>("sentry");
  const [showAllLanguages, setShowAllLanguages] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [revealed, setRevealed] = useState(false);

  const visibleKey = displaySnippetKey(apiKey, revealed);

  const buildLegacySnippet = (k: string, t: SdkTabId): { file: string; code: string } => {
    switch (t) {
      case "web":
        return { file: "devpulse-browser.ts", code: getWebAppSnippet(k) };
      case "node":
        return { file: "tracker.js", code: getNodeSnippet(k) };
      case "python":
        return { file: "tracker.py", code: getPythonSnippet(k) };
      case "jvm":
      case "android":
        return { file: "DevPulseInit.java", code: getJvmSnippet(k) };
      case "dotnet":
        return { file: "Program.cs", code: getDotnetSnippet(k) };
      case "rust":
        return { file: "panic_hook.rs", code: getRustSnippet(k) };
      case "go":
        return { file: "telemetry.go", code: getGoSnippet(k) };
      case "php":
        return { file: "bootstrap.php", code: getPhpSnippet(k) };
      case "swift":
        return { file: "AppDelegate.swift", code: getSwiftSnippet(k) };
      case "cpp":
        return { file: "telemetry.cpp", code: getCppSnippet(k) };
      case "ruby":
        return { file: "devpulse.rb", code: getRubySnippet(k) };
      case "cli":
        return { file: "beacon.sh", code: getCliSnippet(k) };
    }
  };

  const resolveSnippet = (k: string): { file: string; code: string; e2eVerified: boolean; badge: string } => {
    if (layer === "legacy") {
      const legacy = buildLegacySnippet(k, tab);
      return {
        ...legacy,
        e2eVerified: false,
        badge: "Legacy SDK (being replaced by Sentry + OTel)",
      };
    }

    const platformForStd: StandardIngestPlatformId =
      tab === "cli" ? "node" : (tab as StandardIngestPlatformId);
    const std = getStandardIngestSnippets(platformForStd, {
      apiKey: k,
      projectId,
    });

    if (layer === "sentry") {
      return {
        file: `${platformForStd}-sentry.setup`,
        code: std.sentryErrorsSnippet,
        e2eVerified: std.e2eVerified,
        badge: std.verificationMethod,
      };
    }
    if (layer === "otel") {
      return {
        file: `${platformForStd}-otel.setup`,
        code: std.otelTracesLogsSnippet,
        e2eVerified: std.e2eVerified,
        badge: std.verificationMethod,
      };
    }
    return {
      file: `${platformForStd}-flags-feedback.setup`,
      code: std.devpulseFlagsFeedbackSnippet,
      e2eVerified: std.e2eVerified,
      badge: std.verificationMethod,
    };
  };

  const currentDisplay = resolveSnippet(visibleKey);
  const currentCopy = resolveSnippet(apiKey);

  const copyKey = () => {
    navigator.clipboard.writeText(apiKey);
    setCopiedKey(true);
    setTimeout(() => setCopiedKey(false), 2000);
  };

  const copySnippet = () => {
    navigator.clipboard.writeText(currentCopy.code);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  return (
    <div className="flex flex-col h-full justify-between p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800/80 shadow-lg shadow-black/40 hover:border-zinc-700 transition">
      <div>
        <div className="flex items-center justify-between mb-3 gap-2 flex-wrap">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-950/80 border border-emerald-800/60 flex items-center justify-center text-emerald-400">
              <Code2 className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-semibold text-white text-base leading-tight">
                Standard Ingest &amp; SDK Setup
              </h3>
              <p className="text-xs text-zinc-400">
                Sentry SDK (errors) &bull; OTel SDK (traces/logs) &bull; DevPulse (flags/feedback)
              </p>
            </div>
          </div>
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-mono ${
              currentDisplay.e2eVerified
                ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-300"
                : "bg-zinc-950 border-zinc-700 text-zinc-400"
            }`}
          >
            {currentDisplay.e2eVerified && <ShieldCheck className="w-3 h-3" />}
            <span>{currentDisplay.badge}</span>
          </span>
        </div>

        {/* Standard Protocol Layer Tabs */}
        <div className="flex flex-wrap gap-1 mb-2.5 text-[11px]">
          {(
            [
              { id: "sentry", label: "1. Errors (Sentry SDK)" },
              { id: "otel", label: "2. Traces & Logs (OTel)" },
              { id: "flags", label: "3. Flags & Feedback (DevPulse)" },
              { id: "legacy", label: "Legacy All-in-One" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setLayer(item.id)}
              className={`px-2.5 py-1 rounded-lg border font-medium transition ${
                layer === item.id
                  ? "bg-cyan-500/15 border-cyan-500/40 text-cyan-200"
                  : "bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Platform Tabs (Primary shown by default; extra runtimes expandable) */}
        <div className="flex flex-wrap items-center bg-zinc-950 p-1 rounded-xl border border-zinc-800 text-[10px] gap-0.5 mb-3">
          {(
            [
              { id: "web", label: "Web/Next", active: "bg-emerald-700 text-white", primary: true },
              { id: "node", label: "Node", active: "bg-red-600 text-white", primary: true },
              { id: "python", label: "Python", active: "bg-blue-600 text-white", primary: true },
              { id: "android", label: "Android", active: "bg-emerald-600 text-white", primary: true },
              { id: "cli", label: "CLI", active: "bg-zinc-700 text-white", primary: true },
              { id: "jvm", label: "JVM", active: "bg-amber-600 text-white", primary: false },
              { id: "dotnet", label: ".NET", active: "bg-purple-600 text-white", primary: false },
              { id: "go", label: "Go*", active: "bg-cyan-700 text-white", primary: false },
              { id: "rust", label: "Rust*", active: "bg-orange-700 text-white", primary: false },
              { id: "php", label: "PHP*", active: "bg-indigo-700 text-white", primary: false },
              { id: "swift", label: "Swift*", active: "bg-orange-700 text-white", primary: false },
              { id: "cpp", label: "C++*", active: "bg-sky-700 text-white", primary: false },
              { id: "ruby", label: "Ruby*", active: "bg-rose-700 text-white", primary: false },
            ] as const
          )
            .filter((t) => showAllLanguages || t.primary || tab === t.id)
            .map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`px-2 py-1 rounded-lg transition font-medium ${
                  tab === t.id ? `${t.active} shadow-sm` : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {t.label}
              </button>
            ))}
          <button
            type="button"
            onClick={() => setShowAllLanguages((v) => !v)}
            className="ml-auto px-2 py-1 rounded-lg text-cyan-300 hover:bg-zinc-900 font-medium transition"
          >
            {showAllLanguages ? "Fewer runtimes" : "+8 languages"}
          </button>
        </div>

        {/* API Key Box */}
        <div className="flex items-center justify-between p-2.5 rounded-xl bg-zinc-950 border border-zinc-800/80 mb-3 text-xs gap-2">
          <div className="flex items-center gap-2 text-zinc-400 truncate">
            <Key className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span className="font-mono text-zinc-200 truncate">{visibleKey}</span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setRevealed((v) => !v)}
              className="flex items-center gap-1 text-[11px] px-2 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 transition"
              title={revealed ? "Mask API key" : "Reveal API key"}
            >
              {revealed ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
              <span>{revealed ? "Hide" : "Reveal"}</span>
            </button>
            <button
              type="button"
              onClick={copyKey}
              className="flex items-center gap-1 text-[11px] px-2 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition"
            >
              {copiedKey ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
              <span>{copiedKey ? "Copied" : "Copy Key"}</span>
            </button>
          </div>
        </div>

        {/* Code Snippet */}
        <div className="relative rounded-xl bg-zinc-950/90 border border-zinc-800/80 p-3 overflow-hidden">
          <div className="flex items-center justify-between mb-1.5 text-[11px] text-zinc-400">
            <span className="flex items-center gap-1 font-mono text-zinc-300">
              <Terminal className="w-3.5 h-3.5 text-zinc-400" />
              {currentDisplay.file}
            </span>
            <button
              type="button"
              onClick={copySnippet}
              className="flex items-center gap-1 text-[11px] text-emerald-400 hover:text-emerald-300 transition"
            >
              {copiedCode ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              <span>{copiedCode ? "Copied Code" : "Copy Code"}</span>
            </button>
          </div>
          <pre
            tabIndex={0}
            aria-label="Telemetry SDK snippet"
            className="text-[11px] font-mono text-zinc-300 overflow-x-auto max-h-40 leading-relaxed select-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-400"
          >
            {currentDisplay.code}
          </pre>
        </div>
      </div>

      <div className="mt-3 pt-2 text-[11px] text-zinc-400 border-t border-zinc-800/40">
        Errors ingest via Sentry Envelope, traces via OTLP/HTTP, logs via Loki push; DevPulse SDK handles Flags &amp; Feedback only.
      </div>
    </div>
  );
}
