"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import {
  Check,
  Calculator,
  CreditCard,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { ADDONS, PLANS, type CanonicalPlanId } from "@/lib/billing/plans";
import { PORTAL_DOMAIN } from "@/lib/config/app-url";
import { EChartCard } from "@/components/charts/EChartCard";

const TIER_ORDER: CanonicalPlanId[] = ["free", "pro", "team", "business"];

const MATRIX_ROWS: Array<{
  label: string;
  values: Record<CanonicalPlanId, string | boolean>;
}> = [
  {
    label: "Monthly metered events (OTLP, Loki, Crashes, RUM)",
    values: { free: "50,000", pro: "1,000,000", team: "5,000,000", business: "25,000,000" },
  },
  {
    label: "Projects & Git workspaces",
    values: { free: "5", pro: "25", team: "50", business: "250" },
  },
  {
    label: "Analytics & telemetry retention",
    values: { free: "7 days", pro: "90 days", team: "365 days", business: "365 days" },
  },
  {
    label: `Free *.${PORTAL_DOMAIN} subdomains`,
    values: { free: "1", pro: "1", team: "1", business: "5" },
  },
  {
    label: "Custom domains with auto SSL",
    values: { free: "0", pro: "1", team: "5", business: "25" },
  },
  {
    label: "Managed Cloudflare R2 storage",
    values: { free: "100 MB (7d)", pro: "5 GB (90d)", team: "50 GB (365d)", business: "250 GB (365d)" },
  },
  {
    label: "Bring Your Own Storage (BYOS S3 / R2)",
    values: { free: false, pro: false, team: true, business: true },
  },
  {
    label: "Custom portal CSS & white-label portals",
    values: { free: false, pro: true, team: true, business: true },
  },
  {
    label: "Crash & outage alert channels",
    values: {
      free: "Generic webhook",
      pro: "Discord, Telegram, Webhook",
      team: "+ Slack, PagerDuty, Opsgenie, Teams",
      business: "All channels + Linear/Jira",
    },
  },
  {
    label: "SAML 2.0 / OIDC SSO + SCIM v2 provisioning",
    values: { free: false, pro: false, team: false, business: true },
  },
  {
    label: "Dedicated Turso DB-per-tenant + Vanta/SIEM export",
    values: { free: false, pro: false, team: false, business: true },
  },
  {
    label: "Monthly Uptime SLA target",
    values: { free: "Best effort", pro: "Standard Cloud", team: "99.5% SLA", business: "99.9% SLA" },
  },
  {
    label: "Ad-free workspace & public portals",
    values: {
      free: "Contextual OSS sponsor slot",
      pro: true,
      team: true,
      business: true,
    },
  },
];

function computeRecommendation(opts: {
  eventsMillions: number;
  projectsCount: number;
  customDomains: number;
  storageGb: number;
}) {
  const neededEvents = Math.round(opts.eventsMillions * 1_000_000);
  const neededStorageBytes = opts.storageGb * 1024 * 1024 * 1024;

  let best: {
    planId: CanonicalPlanId;
    baseUsd: number;
    extraEventsPacks: number;
    extraDomainPacks: number;
    extraStoragePacks: number;
    totalMonthlyUsd: number;
  } | null = null;

  for (const tierId of TIER_ORDER) {
    const plan = PLANS[tierId];
    if (opts.projectsCount > plan.maxProjects) continue;
    // Free tier does not allow custom domains without upgrade/add-on clarity — let Pro+ handle custom domains cleanly
    if (tierId === "free" && (opts.customDomains > 0 || neededEvents > plan.maxEventsPerMonth || neededStorageBytes > plan.storageLimitBytes)) {
      continue;
    }

    const extraEventsPacks =
      neededEvents > plan.maxEventsPerMonth
        ? Math.ceil((neededEvents - plan.maxEventsPerMonth) / ADDONS.extra_events.eventsPerUnit)
        : 0;
    const extraDomainPacks =
      opts.customDomains > plan.maxCustomDomains
        ? opts.customDomains - plan.maxCustomDomains
        : 0;
    const extraStoragePacks =
      neededStorageBytes > plan.storageLimitBytes
        ? Math.ceil((neededStorageBytes - plan.storageLimitBytes) / ADDONS.extra_storage.bytesPerUnit)
        : 0;

    const totalMonthlyUsd =
      plan.priceMonthlyUsd +
      extraEventsPacks * ADDONS.extra_events.unitPriceUsd +
      extraDomainPacks * ADDONS.extra_domain.unitPriceUsd +
      extraStoragePacks * ADDONS.extra_storage.unitPriceUsd;

    if (!best || totalMonthlyUsd < best.totalMonthlyUsd) {
      best = {
        planId: tierId,
        baseUsd: plan.priceMonthlyUsd,
        extraEventsPacks,
        extraDomainPacks,
        extraStoragePacks,
        totalMonthlyUsd,
      };
    }
  }

  return (
    best ?? {
      planId: "business" as CanonicalPlanId,
      baseUsd: PLANS.business.priceMonthlyUsd,
      extraEventsPacks: Math.max(
        0,
        Math.ceil((neededEvents - PLANS.business.maxEventsPerMonth) / ADDONS.extra_events.eventsPerUnit)
      ),
      extraDomainPacks: Math.max(0, opts.customDomains - PLANS.business.maxCustomDomains),
      extraStoragePacks: Math.max(
        0,
        Math.ceil((neededStorageBytes - PLANS.business.storageLimitBytes) / ADDONS.extra_storage.bytesPerUnit)
      ),
      totalMonthlyUsd:
        PLANS.business.priceMonthlyUsd +
        Math.max(0, Math.ceil((neededEvents - PLANS.business.maxEventsPerMonth) / ADDONS.extra_events.eventsPerUnit)) * ADDONS.extra_events.unitPriceUsd +
        Math.max(0, opts.customDomains - PLANS.business.maxCustomDomains) * ADDONS.extra_domain.unitPriceUsd +
        Math.max(0, Math.ceil((neededStorageBytes - PLANS.business.storageLimitBytes) / ADDONS.extra_storage.bytesPerUnit)) * ADDONS.extra_storage.unitPriceUsd,
    }
  );
}

export function HomePricingSection() {
  const [eventsMillions, setEventsMillions] = useState<number>(1);
  const [projectsCount, setProjectsCount] = useState<number>(8);
  const [customDomains, setCustomDomains] = useState<number>(1);
  const [storageGb, setStorageGb] = useState<number>(5);
  const [showMatrix, setShowMatrix] = useState<boolean>(true);

  const estimate = useMemo(
    () =>
      computeRecommendation({
        eventsMillions,
        projectsCount,
        customDomains,
        storageGb,
      }),
    [eventsMillions, projectsCount, customDomains, storageGb]
  );

  const recommendedPlan = PLANS[estimate.planId];

  return (
    <section
      id="pricing"
      className="max-w-7xl mx-auto w-full px-4 sm:px-6 py-20 border-t border-zinc-900 space-y-12"
    >
      <div className="text-center max-w-3xl mx-auto space-y-3">
        <span className="text-xs font-bold uppercase tracking-widest text-emerald-400">
          Transparent Pricing &amp; Capacity Estimator
        </span>
        <h2 className="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">
          Start Free. Scale Without Surprise Overage Bills.
        </h2>
        <p className="text-sm text-zinc-400 leading-relaxed">
          Choose managed DevPulse Cloud powered by Dodo Payments (Merchant of Record with automatic GST/VAT invoicing) or self-host the entire MIT codebase on your own Cloudflare, Docker, or Kubernetes stack for $0.
        </p>
      </div>

      {/* Interactive Pricing Calculator + Visual Capacity Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-6 p-6 rounded-3xl bg-zinc-900/70 border border-zinc-800 space-y-5 flex flex-col justify-between">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-bold text-white">
                <Calculator className="w-4 h-4 text-emerald-400" />
                <span>Interactive Cost &amp; Quota Estimator</span>
              </div>
              <span className="text-[11px] font-mono px-2.5 py-0.5 rounded-full bg-zinc-950 border border-zinc-800 text-zinc-300">
                Real Plan Formulas
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="space-y-1.5 text-xs">
                <div className="flex justify-between text-zinc-300">
                  <span>Monthly Events</span>
                  <span className="font-mono font-bold text-cyan-300">
                    {eventsMillions < 1 ? `${Math.round(eventsMillions * 1000)}k` : `${eventsMillions}M`}
                  </span>
                </div>
                <input
                  type="range"
                  min={0.05}
                  max={25}
                  step={0.05}
                  value={eventsMillions}
                  onChange={(e) => setEventsMillions(Number(e.target.value))}
                  aria-label="Monthly metered events in millions"
                  className="w-full accent-cyan-400"
                />
              </label>

              <label className="space-y-1.5 text-xs">
                <div className="flex justify-between text-zinc-300">
                  <span>Projects / Repos</span>
                  <span className="font-mono font-bold text-indigo-300">{projectsCount}</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={100}
                  step={1}
                  value={projectsCount}
                  onChange={(e) => setProjectsCount(Number(e.target.value))}
                  aria-label="Number of projects and repositories"
                  className="w-full accent-indigo-400"
                />
              </label>

              <label className="space-y-1.5 text-xs">
                <div className="flex justify-between text-zinc-300">
                  <span>Custom Domains (SSL)</span>
                  <span className="font-mono font-bold text-emerald-300">{customDomains}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={15}
                  step={1}
                  value={customDomains}
                  onChange={(e) => setCustomDomains(Number(e.target.value))}
                  aria-label="Number of custom SSL domains"
                  className="w-full accent-emerald-400"
                />
              </label>

              <label className="space-y-1.5 text-xs">
                <div className="flex justify-between text-zinc-300">
                  <span>Artifact / R2 Storage</span>
                  <span className="font-mono font-bold text-amber-300">{storageGb} GB</span>
                </div>
                <input
                  type="range"
                  min={0.1}
                  max={250}
                  step={1}
                  value={storageGb}
                  onChange={(e) => setStorageGb(Number(e.target.value))}
                  aria-label="Cloudflare R2 storage in gigabytes"
                  className="w-full accent-amber-400"
                />
              </label>
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-zinc-950 border border-indigo-500/35 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-[11px] uppercase tracking-wider text-indigo-300 font-bold">
                Lowest-Cost Recommended Plan
              </div>
              <div className="text-lg font-extrabold text-white">
                {recommendedPlan.name}{" "}
                <span className="text-sm font-mono text-emerald-400">
                  ${estimate.totalMonthlyUsd}/mo
                </span>
              </div>
              <p className="text-[11px] text-zinc-400">
                Base ${estimate.baseUsd}/mo
                {estimate.extraEventsPacks > 0 && ` + ${estimate.extraEventsPacks}×1M events`}
                {estimate.extraDomainPacks > 0 && ` + ${estimate.extraDomainPacks} domain(s)`}
                {estimate.extraStoragePacks > 0 && ` + ${estimate.extraStoragePacks}×25GB R2`}
              </p>
            </div>

            <Link
              href={estimate.planId === "free" ? "/dashboard" : `/dashboard?upgrade=${estimate.planId}`}
              className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-bold text-white shadow-lg shadow-indigo-600/20 transition"
            >
              {estimate.planId === "free" ? "Start Free" : `Select ${recommendedPlan.name}`}
            </Link>
          </div>
        </div>

        <div className="lg:col-span-6">
          <EChartCard
            title="Plan Quota vs. Your Workload (Normalized Capacity)"
            subtitle="Compares monthly event envelope (M) & storage headroom (GB) across tiers"
            badge="Interactive ECharts"
            height={275}
            buildOption={(palette) => ({
              hasData: true,
              option: {
                backgroundColor: "transparent",
                tooltip: {
                  trigger: "axis",
                  axisPointer: { type: "shadow" },
                  backgroundColor: "#09090b",
                  borderColor: palette.border,
                  textStyle: { color: palette.textPrimary, fontSize: 11 },
                },
                legend: {
                  top: 2,
                  textStyle: { color: palette.textMuted, fontSize: 10 },
                },
                grid: { left: 42, right: 16, top: 36, bottom: 28 },
                xAxis: {
                  type: "category",
                  data: ["Free", "Pro ($14)", "Team ($49)", "Business ($199)", "Your Need"],
                  axisLabel: { color: palette.textMuted, fontSize: 10 },
                  axisLine: { lineStyle: { color: palette.axisLine } },
                },
                yAxis: {
                  type: "value",
                  axisLabel: { color: palette.textMuted, fontSize: 10 },
                  splitLine: { lineStyle: { color: palette.gridLine } },
                },
                series: [
                  {
                    name: "Events (M/mo)",
                    type: "bar",
                    data: [0.05, 1, 5, 25, Number(eventsMillions.toFixed(2))],
                    itemStyle: { color: palette.series[1], borderRadius: [4, 4, 0, 0] },
                  },
                  {
                    name: "Projects",
                    type: "bar",
                    data: [5, 25, 50, 250, projectsCount],
                    itemStyle: { color: palette.series[0], borderRadius: [4, 4, 0, 0] },
                  },
                  {
                    name: "Storage (GB R2)",
                    type: "bar",
                    data: [0.1, 5, 50, 250, storageGb],
                    itemStyle: { color: palette.series[2], borderRadius: [4, 4, 0, 0] },
                  },
                ],
              },
            })}
          />
        </div>
      </div>

      {/* 4 Cloud Tier Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        {TIER_ORDER.map((tierId) => {
          const plan = PLANS[tierId];
          const isPopular = tierId === "pro";
          const isBusiness = tierId === "business";
          const isRecommended = estimate.planId === tierId;

          return (
            <div
              key={plan.id}
              className={`p-7 rounded-3xl flex flex-col justify-between space-y-6 transition relative ${
                isPopular
                  ? "bg-indigo-950/30 border border-indigo-500/60 shadow-2xl shadow-indigo-950/30"
                  : isBusiness
                    ? "bg-cyan-950/20 border border-cyan-500/40"
                    : "bg-zinc-900/50 border border-zinc-800"
              } ${isRecommended ? "ring-2 ring-emerald-400/70" : ""}`}
            >
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-lg font-bold text-white">{plan.name}</span>
                  <span
                    className={`text-[10px] font-semibold px-2.5 py-0.5 rounded-full border ${
                      isRecommended
                        ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                        : isPopular
                          ? "bg-indigo-500/20 text-indigo-300 border-indigo-500/40"
                          : isBusiness
                            ? "bg-cyan-500/15 text-cyan-300 border-cyan-500/30"
                            : "bg-zinc-800 text-zinc-300 border-zinc-700"
                    }`}
                  >
                    {isRecommended
                      ? "Best Fit"
                      : tierId === "free"
                        ? "OSS Solo"
                        : tierId === "pro"
                          ? "Popular"
                          : tierId === "team"
                            ? "BYOS + Ops"
                            : "SSO / 99.9% SLA"}
                  </span>
                </div>

                <div className="space-y-1">
                  <div className="flex items-baseline gap-1">
                    <span className="text-4xl font-extrabold text-white">${plan.priceMonthlyUsd}</span>
                    <span className="text-xs text-zinc-400">/month</span>
                  </div>
                  <p className="text-[11px] text-zinc-400">{plan.tagline}</p>
                </div>

                <ul className="space-y-2.5 text-xs text-zinc-200">
                  {plan.features.map((item) => (
                    <li key={item} className="flex items-start gap-2">
                      <Check
                        className={`w-4 h-4 shrink-0 mt-0.5 ${
                          isBusiness
                            ? "text-cyan-400"
                            : isPopular
                              ? "text-indigo-400"
                              : "text-emerald-400"
                        }`}
                      />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <Link
                href={tierId === "free" ? "/dashboard" : `/dashboard?upgrade=${tierId}`}
                className={`w-full py-3 rounded-2xl text-center text-xs font-bold text-white transition ${
                  isPopular
                    ? "bg-indigo-600 hover:bg-indigo-500 shadow-lg shadow-indigo-600/30"
                    : isBusiness
                      ? "bg-cyan-700 hover:bg-cyan-600"
                      : "bg-zinc-800 hover:bg-zinc-700"
                }`}
              >
                {tierId === "free"
                  ? "Get Started Free"
                  : tierId === "pro"
                    ? "Upgrade to Pro"
                    : tierId === "team"
                      ? "Launch Team Workspace"
                      : "Launch Business Org"}
              </Link>
            </div>
          );
        })}
      </div>

      {/* Add-ons + Self-Hosted MIT Box */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <div className="lg:col-span-5 p-6 rounded-2xl bg-zinc-900/60 border border-zinc-800 space-y-3">
          <div className="flex items-center gap-2 text-xs font-bold text-white uppercase tracking-wider">
            <Server className="w-4 h-4 text-cyan-400" />
            <span>Self-Hosted MIT Edition ($0 Forever)</span>
          </div>
          <p className="text-xs text-zinc-400 leading-relaxed">
            Prefer running on your own infrastructure? Clone{" "}
            <code className="text-zinc-200">RitualDev-Lab/devpulse</code> and deploy on Cloudflare Workers + Turso + R2, Docker, or Kubernetes Helm charts with zero vendor lock-in and zero SaaS fees.
          </p>
          <div className="flex flex-wrap gap-2 text-[11px]">
            <Link href="/docs" className="text-cyan-300 hover:text-cyan-200 underline font-semibold">
              Self-Hosting &amp; Helm Guide
            </Link>
            <span className="text-zinc-600">&bull;</span>
            <Link href="/trust" className="text-zinc-300 hover:text-white underline">
              MIT vs Cloud Scope
            </Link>
          </div>
        </div>

        <div className="lg:col-span-7 p-6 rounded-2xl bg-zinc-900/60 border border-zinc-800 space-y-3">
          <div className="flex items-center gap-2 text-xs font-bold text-white uppercase tracking-wider">
            <SlidersHorizontal className="w-4 h-4 text-emerald-400" />
            <span>Stackable Modular Add-Ons</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="p-3.5 rounded-xl bg-zinc-950 border border-zinc-800 space-y-1">
              <div className="font-bold text-white">+${ADDONS.extra_events.unitPriceUsd}/mo</div>
              <div className="text-cyan-300 font-semibold">{ADDONS.extra_events.name}</div>
              <p className="text-[11px] text-zinc-400">+1M metered OTLP, Loki, RUM &amp; crash events</p>
            </div>
            <div className="p-3.5 rounded-xl bg-zinc-950 border border-zinc-800 space-y-1">
              <div className="font-bold text-white">+${ADDONS.extra_domain.unitPriceUsd}/mo</div>
              <div className="text-indigo-300 font-semibold">{ADDONS.extra_domain.name}</div>
              <p className="text-[11px] text-zinc-400">Managed Cloudflare edge hostname + SSL</p>
            </div>
            <div className="p-3.5 rounded-xl bg-zinc-950 border border-zinc-800 space-y-1">
              <div className="font-bold text-white">+${ADDONS.extra_storage.unitPriceUsd}/mo</div>
              <div className="text-emerald-300 font-semibold">{ADDONS.extra_storage.name}</div>
              <p className="text-[11px] text-zinc-400">Managed source map, trace &amp; replay storage</p>
            </div>
          </div>
        </div>
      </div>

      {/* Full Feature & Limit Comparison Matrix */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-white">
            Full Tier &amp; Entitlement Comparison Matrix
          </h3>
          <button
            type="button"
            onClick={() => setShowMatrix((v) => !v)}
            className="text-xs font-semibold text-indigo-300 hover:text-indigo-200"
          >
            {showMatrix ? "Hide Comparison Table" : "Show Comparison Table"}
          </button>
        </div>

        {showMatrix && (
          <div className="overflow-x-auto rounded-2xl border border-zinc-800 bg-zinc-900/50">
            <table className="w-full text-left text-xs min-w-[680px]">
              <thead className="bg-zinc-950 border-b border-zinc-800 text-zinc-300">
                <tr>
                  <th className="py-3.5 px-4 font-bold">Capability / Limit</th>
                  <th className="py-3.5 px-4 font-bold">Free ($0)</th>
                  <th className="py-3.5 px-4 font-bold text-indigo-300">Developer Pro ($14)</th>
                  <th className="py-3.5 px-4 font-bold text-emerald-300">Team ($49)</th>
                  <th className="py-3.5 px-4 font-bold text-cyan-300">Business ($199)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/80 text-zinc-300">
                {MATRIX_ROWS.map((row) => (
                  <tr key={row.label} className="hover:bg-zinc-900/40">
                    <td className="py-3 px-4 font-medium text-zinc-200">{row.label}</td>
                    {TIER_ORDER.map((tierId) => {
                      const val = row.values[tierId];
                      return (
                        <td key={tierId} className="py-3 px-4">
                          {typeof val === "boolean" ? (
                            val ? (
                              <Check className="w-4 h-4 text-emerald-400" aria-label="Included" />
                            ) : (
                              <X className="w-4 h-4 text-zinc-600" aria-label="Not included" />
                            )
                          ) : (
                            <span className="text-zinc-300">{val}</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Billing, Metering & Over-Quota Disclosures */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
        <div className="p-5 rounded-2xl bg-zinc-900/50 border border-zinc-800 space-y-1.5">
          <div className="font-bold text-white flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <span>Zero Surprise Overage Charges</span>
          </div>
          <p className="text-zinc-400 leading-relaxed">
            When a workspace reaches its monthly event envelope (50k–25M+), ingestion pauses cleanly with HTTP 429 (`PLAN_EVENT_ENVELOPE_EXCEEDED`). DevPulse never auto-bills surprise overages; add +1M blocks only if you choose.
          </p>
        </div>

        <div className="p-5 rounded-2xl bg-zinc-900/50 border border-zinc-800 space-y-1.5">
          <div className="font-bold text-white flex items-center gap-1.5">
            <SlidersHorizontal className="w-4 h-4 text-cyan-400" />
            <span>What Counts as Metered vs Unmetered</span>
          </div>
          <p className="text-zinc-400 leading-relaxed">
            <strong>Metered:</strong> OTLP trace spans, Loki log batches, runtime crashes, MCP calls, &amp; RUM pageviews.{" "}
            <strong>Included Unmetered:</strong> Dashboard reads, daily GitHub/23+ package polls, SBOM advisories, and edge SVG badges.
          </p>
        </div>

        <div className="p-5 rounded-2xl bg-zinc-900/50 border border-zinc-800 space-y-1.5">
          <div className="font-bold text-white flex items-center gap-1.5">
            <CreditCard className="w-4 h-4 text-indigo-400" />
            <span>MoR Billing, Taxes &amp; 14-Day Refund Policy</span>
          </div>
          <p className="text-zinc-400 leading-relaxed">
            Checkout, VAT/GST invoices &amp; renewals are handled by <strong>Dodo Payments</strong>. Cancel anytime in Billing Portal. New paid subscriptions include a 14-day refund window per{" "}
            <Link href="/terms#billing" className="text-indigo-400 underline">
              Terms of Service
            </Link>
            .
          </p>
        </div>
      </div>
    </section>
  );
}
