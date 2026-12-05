"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { Check, Copy, FileCode2 } from "lucide-react";
import { PUBLIC_APP_URL } from "@/lib/config/app-url";
import {
  MANIFEST_ECOSYSTEMS,
  MANIFEST_TIERS,
  buildDevPulseManifestYaml,
  slugifyServiceName,
} from "@/lib/idp/manifest-template";

interface DevpulseManifestGeneratorProps {
  defaultService?: string;
  defaultOwner?: string;
  defaultEcosystems?: string[];
}

export function DevpulseManifestGenerator({
  defaultService = "",
  defaultOwner = "",
  defaultEcosystems = ["npm", "github-actions"],
}: DevpulseManifestGeneratorProps) {
  const [service, setService] = useState(slugifyServiceName(defaultService) || "my-service");
  const [owner, setOwner] = useState(defaultOwner);
  const [tier, setTier] = useState<(typeof MANIFEST_TIERS)[number]>("tier-3");
  const [ecosystems, setEcosystems] = useState<string[]>(
    defaultEcosystems.filter((eco) => (MANIFEST_ECOSYSTEMS as readonly string[]).includes(eco)),
  );
  const [copied, setCopied] = useState(false);

  const result = useMemo(
    () =>
      buildDevPulseManifestYaml(
        { service, owner, tier, ecosystems },
        `${PUBLIC_APP_URL}/docs/devpulse-yaml`,
      ),
    [service, owner, tier, ecosystems],
  );

  const toggleEcosystem = (eco: string) => {
    setEcosystems((current) =>
      current.includes(eco) ? current.filter((item) => item !== eco) : [...current, eco],
    );
  };

  const copyYaml = async () => {
    if (!result.yaml) return;
    try {
      await navigator.clipboard.writeText(result.yaml);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  const inputClass =
    "w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-zinc-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-400";

  return (
    <section
      aria-labelledby="devpulse-yaml-generator-title"
      className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-5 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h3 id="devpulse-yaml-generator-title" className="flex items-center gap-2 text-sm font-semibold text-white">
            <FileCode2 className="w-4 h-4 text-indigo-300" aria-hidden="true" />
            <span>Create devpulse.yaml</span>
          </h3>
          <p className="text-xs text-zinc-400 leading-relaxed">
            Copy this file to the root of your repository as <code className="text-cyan-300">devpulse.yaml</code>, then
            commit it. DevPulse reads it from GitHub to grade the production-readiness scorecard.{" "}
            <Link href="/docs/devpulse-yaml" className="text-indigo-300 hover:underline">
              Read the guide
            </Link>
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="space-y-1 text-xs text-zinc-400">
          <span className="font-semibold text-zinc-300">Service name</span>
          <input
            value={service}
            onChange={(e) => setService(e.target.value)}
            className={inputClass}
            spellCheck={false}
            autoComplete="off"
          />
        </label>
        <label className="space-y-1 text-xs text-zinc-400">
          <span className="font-semibold text-zinc-300">Owner (email or team)</span>
          <input
            value={owner}
            onChange={(e) => setOwner(e.target.value)}
            placeholder="security@yourcompany.com"
            className={inputClass}
            spellCheck={false}
            autoComplete="off"
          />
        </label>
        <label className="space-y-1 text-xs text-zinc-400">
          <span className="font-semibold text-zinc-300">Tier</span>
          <select
            value={tier}
            onChange={(e) => setTier(e.target.value as (typeof MANIFEST_TIERS)[number])}
            className={inputClass}
          >
            {MANIFEST_TIERS.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="space-y-1 text-xs text-zinc-400">
          <legend className="font-semibold text-zinc-300 mb-1">Ecosystems</legend>
          <div className="flex flex-wrap gap-2">
            {MANIFEST_ECOSYSTEMS.map((eco) => {
              const active = ecosystems.includes(eco);
              return (
                <button
                  key={eco}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleEcosystem(eco)}
                  className={`px-2.5 py-1 rounded-lg border text-xs font-mono transition ${
                    active
                      ? "bg-indigo-500/15 border-indigo-400/50 text-indigo-200"
                      : "bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {eco}
                </button>
              );
            })}
          </div>
        </fieldset>
      </div>

      {result.errors.length > 0 && (
        <ul role="alert" className="space-y-1 text-xs text-amber-300">
          {result.errors.map((err) => (
            <li key={err}>{err}</li>
          ))}
        </ul>
      )}

      <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-semibold text-emerald-300">devpulse.yaml</span>
          <button
            type="button"
            onClick={copyYaml}
            disabled={!result.yaml}
            className="flex items-center gap-1 px-2 py-1 rounded-md bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-800 disabled:opacity-40"
          >
            {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
            <span>{copied ? "Copied" : "Copy"}</span>
          </button>
        </div>
        <pre
          tabIndex={0}
          aria-label="Generated devpulse.yaml"
          className="text-[11px] font-mono text-zinc-300 overflow-x-auto whitespace-pre leading-relaxed"
        >
          {result.yaml ?? "Fix the highlighted fields to generate the manifest."}
        </pre>
      </div>
    </section>
  );
}
