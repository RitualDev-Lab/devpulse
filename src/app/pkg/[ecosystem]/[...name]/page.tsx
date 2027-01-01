import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Award,
  CheckCircle2,
  Download,
  ExternalLink,
  Package,
  Scale,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { PUBLIC_APP_URL } from "@/lib/config/app-url";
import { getPublicPackageIntelligence } from "@/lib/security/package-intelligence";
import type { CveSeverity } from "@/lib/security/sbom";

export const dynamic = "force-dynamic";

const GRADE_STYLE: Record<"A" | "B" | "C" | "D" | "F", string> = {
  A: "bg-emerald-500/15 text-emerald-300 border-emerald-500/40",
  B: "bg-cyan-500/15 text-cyan-300 border-cyan-500/40",
  C: "bg-amber-500/15 text-amber-300 border-amber-500/40",
  D: "bg-orange-500/15 text-orange-300 border-orange-500/40",
  F: "bg-red-500/15 text-red-300 border-red-500/40",
};

const SEV_STYLE: Record<CveSeverity, string> = {
  CRITICAL: "bg-red-500/20 text-red-300 border-red-500/40",
  HIGH: "bg-orange-500/20 text-orange-300 border-orange-500/40",
  MEDIUM: "bg-amber-500/20 text-amber-300 border-amber-500/40",
  LOW: "bg-zinc-800 text-zinc-300 border-zinc-700",
};

function formatCompact(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return "n/a";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toLocaleString("en-US");
}

export async function generateMetadata(props: {
  params: Promise<{ ecosystem: string; name: string[] }>;
}): Promise<Metadata> {
  const { ecosystem, name } = await props.params;
  const packageName = decodeURIComponent((name || []).join("/"));
  const intel = await getPublicPackageIntelligence(ecosystem, packageName);
  if (!intel) {
    return {
      title: `Package Not Found | DevPulse`,
      robots: { index: false, follow: false },
    };
  }
  const encodedPath = intel.packageName
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  const canonicalPath = `/pkg/${encodeURIComponent(intel.ecosystem)}/${encodedPath}`;
  const title = `${intel.packageName} (${intel.ecosystem}) — Grade ${intel.grade}, CVEs & Supply-Chain Risk`;
  const description = `Security & supply-chain intelligence for ${intel.ecosystem}:${intel.packageName}: Grade ${intel.grade}, Risk ${intel.riskScore}/100, ${intel.advisoryCount} OSV.dev CVEs, SPDX license ${intel.license}, and AST behavior scan.`;
  return {
    title,
    description,
    alternates: { canonical: canonicalPath },
    openGraph: {
      title,
      description,
      url: canonicalPath,
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
    },
  };
}

export default async function PublicPackageIntelligencePage(props: {
  params: Promise<{ ecosystem: string; name: string[] }>;
}) {
  const { ecosystem, name } = await props.params;
  const packageName = decodeURIComponent((name || []).join("/"));
  const intel = await getPublicPackageIntelligence(ecosystem, packageName);

  if (!intel) {
    notFound();
  }

  const nonce = (await headers()).get("x-nonce") || undefined;
  const encodedPath = intel.packageName
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  const pageUrl = `${PUBLIC_APP_URL}/pkg/${encodeURIComponent(intel.ecosystem)}/${encodedPath}`;
  const secBadgeUrl = `${PUBLIC_APP_URL}/api/badge/pkg/${encodeURIComponent(intel.ecosystem)}/${encodedPath}?metric=security`;
  const behaviorBadgeUrl = `${PUBLIC_APP_URL}/badge/behavior/${encodeURIComponent(intel.ecosystem)}/${encodedPath}.svg`;
  const riskBadgeUrl = `${PUBLIC_APP_URL}/api/badge/pkg/${encodeURIComponent(intel.ecosystem)}/${encodedPath}?metric=risk`;
  const dlBadgeUrl = `${PUBLIC_APP_URL}/api/badge/pkg/${encodeURIComponent(intel.ecosystem)}/${encodedPath}?metric=downloads`;
  const pkgJsonLd = {
    "@context": "https://schema.org",
    "@type": "SoftwareSourceCode",
    name: intel.packageName,
    programmingLanguage: intel.ecosystem,
    url: pageUrl,
    license: intel.license,
    version: intel.latestVersion || undefined,
    description: `DevPulse supply-chain risk score ${intel.riskScore}/100, Security Grade ${intel.grade}, ${intel.advisoryCount} OSV.dev advisories.`,
  };

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <script
        type="application/ld+json"
        nonce={nonce}
        dangerouslySetInnerHTML={{ __html: JSON.stringify(pkgJsonLd) }}
      />
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to DevPulse</span>
          </Link>
          <div className="flex items-center gap-2">
            <Link
              href="/dashboard/onboarding"
              className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white transition"
            >
              Scan Full Repo Lockfiles &rarr;
            </Link>
          </div>
        </div>

        {/* Hero Card */}
        <header className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-500/35 text-[11px] font-mono uppercase text-cyan-300">
                  {intel.ecosystem}
                </span>
                <span className="text-xs text-zinc-400">{intel.ecosystemLabel}</span>
                {intel.latestVersion && (
                  <span className="px-2 py-0.5 rounded bg-zinc-800 text-zinc-200 font-mono text-[11px]">
                    v{intel.latestVersion}
                  </span>
                )}
              </div>
              <h1 className="text-2xl sm:text-3xl font-bold font-mono text-white break-all">
                {intel.packageName}
              </h1>
              {intel.description && (
                <p className="text-sm text-zinc-400 max-w-2xl">{intel.description}</p>
              )}
              <div className="flex flex-wrap items-center gap-3 pt-1 text-xs">
                <a
                  href={intel.registryUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-cyan-300 hover:underline"
                >
                  <span>Registry</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
                {intel.sourceRepo && (
                  <a
                    href={
                      intel.sourceRepo.startsWith("http")
                        ? intel.sourceRepo
                        : `https://${intel.sourceRepo}`
                    }
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-zinc-300 hover:text-white"
                  >
                    <span>Source Repo</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            </div>

            <div className="flex flex-col items-end gap-2">
              <div
                className={`px-4 py-2.5 rounded-2xl border text-center min-w-[130px] ${GRADE_STYLE[intel.grade]}`}
              >
                <div className="text-[10px] uppercase tracking-wider opacity-80">
                  Supply-Chain Risk
                </div>
                <div className="text-2xl font-bold font-mono">
                  {intel.riskScore}/100 ({intel.grade})
                </div>
              </div>
            </div>
          </div>
        </header>

        {/* Metrics Grid */}
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-xl bg-zinc-900/80 border border-zinc-800 p-4 space-y-1">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span>Monthly Downloads</span>
              <Download className="w-3.5 h-3.5 text-emerald-400" />
            </div>
            <div className="text-xl font-bold font-mono text-white">
              {formatCompact(intel.downloadsLastMonth)}
            </div>
            <div className="text-[11px] text-zinc-500">
              {intel.downloadsLastWeek !== null
                ? `${formatCompact(intel.downloadsLastWeek)} last 7d`
                : `${intel.totalReleases ?? 0} tracked releases`}
            </div>
          </div>

          <div className="rounded-xl bg-zinc-900/80 border border-zinc-800 p-4 space-y-1">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span>Known CVEs (OSV.dev)</span>
              {intel.advisoryCount === 0 ? (
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <ShieldAlert className="w-3.5 h-3.5 text-red-400" />
              )}
            </div>
            <div className="text-xl font-bold font-mono text-white">{intel.advisoryCount}</div>
            <div className="text-[11px] text-zinc-500">
              {intel.severityCounts.CRITICAL} crit • {intel.severityCounts.HIGH} high •{" "}
              {intel.severityCounts.MEDIUM} med
            </div>
          </div>

          <div className="rounded-xl bg-zinc-900/80 border border-zinc-800 p-4 space-y-1">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span>SPDX License</span>
              <Scale className="w-3.5 h-3.5 text-cyan-400" />
            </div>
            <div className="text-xl font-bold font-mono text-white truncate">
              {intel.license}
            </div>
            <div
              className={`text-[11px] ${
                intel.spdxCompliant ? "text-emerald-400" : "text-amber-400"
              }`}
            >
              {intel.spdxCompliant ? "Approved permissive license" : "Needs legal review"}
            </div>
          </div>

          <div className="rounded-xl bg-zinc-900/80 border border-zinc-800 p-4 space-y-1">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span>OpenSSF Scorecard</span>
              <Award className="w-3.5 h-3.5 text-amber-400" />
            </div>
            <div className="text-xl font-bold font-mono text-white">
              {intel.scorecardOverall !== null ? `${intel.scorecardOverall.toFixed(1)}/10` : "n/a"}
            </div>
            <div className="text-[11px] text-zinc-500">
              {intel.dependenciesCount !== null
                ? `${intel.dependenciesCount} direct dependencies`
                : "Verified via deps.dev v3"}
            </div>
          </div>
        </section>

        {/* Advisories + Watchdog */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <section className="rounded-2xl bg-zinc-900/80 border border-zinc-800 p-5 space-y-3">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-rose-400" />
              <span>OSV.dev Security Advisories ({intel.vulnerabilities.length})</span>
            </h2>
            {intel.vulnerabilities.length === 0 ? (
              <div className="p-4 rounded-xl bg-emerald-950/20 border border-emerald-500/25 flex items-center gap-2 text-xs text-emerald-300">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>0 open OSV.dev vulnerabilities reported for this package.</span>
              </div>
            ) : (
              <div className="space-y-2 max-h-80 overflow-y-auto">
                {intel.vulnerabilities.map((v) => (
                  <div
                    key={v.id}
                    className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <a
                        href={v.referenceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs font-mono font-bold text-cyan-300 hover:underline inline-flex items-center gap-1"
                      >
                        <span>{v.id}</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded border ${SEV_STYLE[v.severity]}`}
                      >
                        {v.severity}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-300 leading-relaxed">{v.summary}</p>
                    {v.fixedVersion && (
                      <div className="text-[11px] font-mono text-emerald-300">
                        Fixed in: {v.fixedVersion}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-2xl bg-zinc-900/80 border border-zinc-800 p-5 space-y-3">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <Activity className="w-4 h-4 text-amber-400" />
              <span>Archive Capabilities &amp; Watchdog ({intel.watchdogFindings.length})</span>
            </h2>
            {intel.capabilities.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {intel.capabilities.map((cap) => (
                  <span
                    key={cap}
                    className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/35 text-[11px] font-mono text-amber-200"
                  >
                    {cap}
                  </span>
                ))}
                {intel.capabilityReport && (
                  <span className="text-[11px] text-zinc-500">
                    ({intel.capabilityReport.scannedFiles} source file(s) scanned)
                  </span>
                )}
              </div>
            )}
            {intel.watchdogFindings.length === 0 ? (
              <div className="p-4 rounded-xl bg-emerald-950/20 border border-emerald-500/25 flex items-center gap-2 text-xs text-emerald-300">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>No typosquatting or low-provenance hazards triggered.</span>
              </div>
            ) : (
              <div className="space-y-2">
                {intel.watchdogFindings.map((f) => (
                  <div
                    key={f.id}
                    className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                        <span>{f.title}</span>
                      </span>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded border ${SEV_STYLE[f.severity]}`}
                      >
                        {f.severity}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-400">{f.detail}</p>
                    <p className="text-[11px] text-cyan-300">{f.recommendation}</p>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Embeddable Badges */}
        <section className="rounded-2xl bg-zinc-900/80 border border-zinc-800 p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Package className="w-4 h-4 text-indigo-400" />
            <h2 className="text-sm font-bold text-white">
              Embeddable README Security &amp; Download Badges
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              { title: "Behavior & AST Risk", url: behaviorBadgeUrl },
              { title: "Security & Grade", url: secBadgeUrl },
              { title: "Risk Score", url: riskBadgeUrl },
              { title: "Monthly Downloads", url: dlBadgeUrl },
            ].map((b) => (
              <div
                key={b.title}
                className="p-3.5 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2.5"
              >
                <div className="text-[11px] font-semibold text-zinc-300">{b.title}</div>
                <img src={b.url} alt={`${intel.packageName} ${b.title}`} className="h-5" />
                <pre className="text-[10px] font-mono text-zinc-400 bg-zinc-900 p-2 rounded-lg overflow-x-auto select-all">
                  {`[![DevPulse ${b.title}](${b.url})](${pageUrl})`}
                </pre>
              </div>
            ))}
          </div>

          <div className="pt-3 border-t border-zinc-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="text-xs font-bold text-white">
                Want live badges, PR lockfile gates &amp; daily downloads for your own package?
              </div>
              <p className="text-[11px] text-zinc-400">
                Connect any GitHub repo or npm/PyPI/Rust/Go package free — zero SDK setup required.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Link
                href="/ossinsight-alternative"
                className="px-3 py-1.5 rounded-xl bg-zinc-950 hover:bg-zinc-900 border border-zinc-800 text-xs font-semibold text-cyan-300 transition"
              >
                Badge Converter
              </Link>
              <Link
                href="/dashboard/onboarding"
                className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white transition"
              >
                Track Your Own Repo Free &rarr;
              </Link>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
