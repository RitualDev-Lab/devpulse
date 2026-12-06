import type { PortalDistribution, PortalDistributionSource } from "@/lib/distribution/portal-stats";
import { buildReadmeBadges } from "@/lib/distribution/readme-badges";
import { PUBLIC_APP_URL } from "@/lib/config/app-url";

const SOURCE_LABEL: Record<PortalDistributionSource["source"], string> = {
  github: "GitHub release assets",
  crates: "crates.io",
  rubygems: "RubyGems",
};

function formatCount(value: number): string {
  return value.toLocaleString("en-US");
}

export function DistributionSection({
  slug,
  distribution,
}: {
  slug: string;
  distribution: PortalDistribution | null;
}) {
  const badges = buildReadmeBadges(PUBLIC_APP_URL, slug);
  const hasSources = Boolean(distribution && distribution.sources.length > 0);

  return (
    <section aria-labelledby="distribution-heading" className="space-y-4">
      <div>
        <h3 id="distribution-heading" className="text-sm font-semibold text-white">
          Distribution
        </h3>
        <p className="text-xs text-zinc-400">Per-version download counts from package registries.</p>
      </div>

      {hasSources && distribution ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {distribution.sources.map((source) => (
            <article
              key={`${source.source}:${source.packageName}`}
              className="rounded-2xl bg-zinc-900/80 border border-zinc-800 p-4 space-y-3"
            >
              <header>
                <p className="text-[11px] uppercase tracking-wide text-zinc-500">{SOURCE_LABEL[source.source]}</p>
                <p className="font-mono text-xs text-zinc-300 break-all">{source.packageName}</p>
              </header>
              <dl className="grid grid-cols-2 gap-3">
                <div>
                  <dt className="text-[11px] text-zinc-500">Total</dt>
                  <dd className="text-lg font-semibold text-white tabular-nums">{formatCount(source.totalDownloads)}</dd>
                </div>
                <div>
                  <dt className="text-[11px] text-zinc-500">Last 30 days</dt>
                  <dd className="text-lg font-semibold text-white tabular-nums">
                    {source.last30Days === null ? "—" : formatCount(source.last30Days)}
                  </dd>
                </div>
              </dl>
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-zinc-500 text-left">
                    <th className="font-medium pb-1">Version</th>
                    <th className="font-medium pb-1 text-right">Downloads</th>
                  </tr>
                </thead>
                <tbody>
                  {source.topVersions.map((v) => (
                    <tr key={v.version} className="border-t border-zinc-800/70">
                      <td className="py-1 font-mono text-zinc-300">{v.version}</td>
                      <td className="py-1 text-right tabular-nums text-zinc-200">{formatCount(v.downloadsTotal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="text-[11px] text-zinc-500">
                {source.versionCount} tracked version{source.versionCount === 1 ? "" : "s"} · as of {source.asOf}
              </p>
            </article>
          ))}
        </div>
      ) : (
        <p className="rounded-2xl bg-zinc-900/80 border border-zinc-800 p-6 text-center text-xs text-zinc-400">
          No registry download counts recorded yet. They appear after the next snapshot refresh.
        </p>
      )}

      <div className="rounded-2xl bg-zinc-900/80 border border-zinc-800 p-4 space-y-3">
        <h4 className="text-xs font-semibold text-zinc-200">README badges</h4>
        <p className="text-[11px] text-zinc-500">Paste these into your README. Each badge is an SVG served by DevPulse.</p>
        <ul className="space-y-2">
          {badges.map((badge) => (
            <li key={badge.type}>
              <p className="text-[11px] text-zinc-400 mb-1">{badge.label}</p>
              <code className="block text-[11px] font-mono text-zinc-300 bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 break-all">
                {badge.markdown}
              </code>
            </li>
          ))}
        </ul>
      </div>

      {distribution && hasSources && (
        <ul className="space-y-1 text-[11px] text-zinc-500">
          {distribution.caveats.map((caveat) => (
            <li key={caveat}>{caveat}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
