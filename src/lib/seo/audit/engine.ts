import type { FetchOutcome, PageFetcher } from "./fetcher";
import { extractPageSignals, type PageSignals } from "./html";
import { isPathDisallowed, parseRobotsDisallows, parseSitemapLocs } from "./text-parsers";
import { normalizeTrafficPath } from "./traffic";

export const ISSUE_RULES = {
  site_unreachable: {
    severity: "critical",
    title: "Start URL does not return 200",
    fix: "Fix DNS, TLS, or server errors on the start URL. No other page can be audited until it responds.",
  },
  broken_link: {
    severity: "high",
    title: "Broken internal link",
    fix: "Point the link at a live page, or restore the target.",
  },
  redirect_link: {
    severity: "low",
    title: "Internal link redirects",
    fix: "Link directly to the final URL to save a hop for users and crawlers.",
  },
  missing_title: {
    severity: "high",
    title: "Missing page title",
    fix: "Add a unique <title> that describes the page.",
  },
  title_too_long: {
    severity: "low",
    title: "Title longer than 60 characters",
    fix: "Shorten the title so search results do not truncate it.",
  },
  missing_description: {
    severity: "medium",
    title: "Missing meta description",
    fix: "Add a meta description that summarises the page for search snippets.",
  },
  description_too_long: {
    severity: "low",
    title: "Meta description longer than 160 characters",
    fix: "Shorten the description so search results do not truncate it.",
  },
  missing_canonical: {
    severity: "low",
    title: "Missing canonical URL",
    fix: "Add <link rel=\"canonical\"> so duplicate URLs consolidate onto one page.",
  },
  noindex_page: {
    severity: "medium",
    title: "Page marked noindex",
    fix: "Remove noindex if the page should rank. Ignore this if it is intentional.",
  },
  missing_h1: {
    severity: "medium",
    title: "Missing H1 heading",
    fix: "Add one H1 that states the page topic.",
  },
  multiple_h1: {
    severity: "low",
    title: "More than one H1 heading",
    fix: "Keep one H1 per page and demote the rest to H2.",
  },
  missing_lang: {
    severity: "low",
    title: "Missing html lang attribute",
    fix: "Set lang on the <html> element.",
  },
  images_missing_alt: {
    severity: "medium",
    title: "Images without alt attributes",
    fix: "Add alt text to informative images, or alt=\"\" to decorative ones.",
  },
  duplicate_title: {
    severity: "medium",
    title: "Duplicate page title",
    fix: "Give each page a title that describes its own content.",
  },
  duplicate_description: {
    severity: "low",
    title: "Duplicate meta description",
    fix: "Write a description specific to each page.",
  },
  duplicate_content: {
    severity: "medium",
    title: "Duplicate page content",
    fix: "Consolidate the copies with a canonical URL, or make the content distinct.",
  },
  sitemap_missing: {
    severity: "medium",
    title: "No XML sitemap",
    fix: "Publish /sitemap.xml so crawlers can discover every page.",
  },
  sitemap_stale_url: {
    severity: "medium",
    title: "Sitemap lists a URL that does not return 200",
    fix: "Remove dead URLs from the sitemap or restore the pages.",
  },
  not_in_sitemap: {
    severity: "low",
    title: "Indexable page missing from sitemap",
    fix: "Add the page to the sitemap.",
  },
} as const;

export type IssueCode = keyof typeof ISSUE_RULES;
export type Severity = (typeof ISSUE_RULES)[IssueCode]["severity"];

const SEVERITY_WEIGHT: Record<Severity, number> = { critical: 8, high: 5, medium: 3, low: 1 };
const DEFAULT_MAX_PAGES = 50;
const HARD_MAX_PAGES = 200;
const DEFAULT_CONCURRENCY = 4;
const HARD_CONCURRENCY = 8;
const SITEMAP_CHILD_LIMIT = 5;
const TITLE_MAX = 60;
const DESCRIPTION_MAX = 160;

const BASE_CAVEATS = [
  "Not measured here: Core Web Vitals, Search Console impressions and clicks, keyword rankings, backlinks.",
  "Only server-rendered HTML is audited. JavaScript-rendered content is not executed.",
  "Query strings are ignored, so /page?a=1 and /page count as one URL.",
  "Traffic is the page-view count for the matching path in the supplied window. Unmatched pages count as 0.",
];

export type PageView = ReadonlyMap<string, number>;

export type SiteAuditOptions = {
  startUrl: string;
  fetchPage: PageFetcher;
  /** Page views keyed by pathname. Used to weight the fix list by traffic. */
  trafficByPath?: PageView;
  maxPages?: number;
  concurrency?: number;
};

export type AuditIssue = {
  code: IssueCode;
  severity: Severity;
  /** The page the fix applies to, and the page users land on when the problem appears. */
  url: string;
  target: string | null;
  views: number;
  detail: string | null;
};

export type FixListRow = {
  code: IssueCode;
  severity: Severity;
  title: string;
  fix: string;
  affectedUrls: number;
  affectedViews: number;
  /** severity weight × (1 + affected views). Higher means fix first. */
  score: number;
  examples: string[];
};

export type SiteAuditReport = {
  origin: string;
  startUrl: string;
  pagesChecked: number;
  pagesUnchecked: number;
  issues: AuditIssue[];
  fixList: FixListRow[];
  caveats: string[];
};

type PageRecord = { url: string; status: number; finalUrl: string; signals: PageSignals | null };

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.floor(value)));
}

/** Canonical crawl identity: http(s) only, no fragment, no query. */
export function normalizeCrawlUrl(raw: string, base?: string): string | null {
  try {
    const url = base ? new URL(raw, base) : new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    url.hash = "";
    url.search = "";
    return url.toString();
  } catch {
    return null;
  }
}

async function safeFetch(fetchPage: PageFetcher, url: string): Promise<FetchOutcome | null> {
  try {
    return await fetchPage(url);
  } catch {
    return null;
  }
}

async function fetchRecord(fetchPage: PageFetcher, url: string): Promise<PageRecord> {
  const outcome = await safeFetch(fetchPage, url);
  if (!outcome || !outcome.ok) return { url, status: 0, finalUrl: url, signals: null };
  const finalUrl = normalizeCrawlUrl(outcome.finalUrl) ?? url;
  const isHtml = /text\/html|application\/xhtml\+xml/i.test(outcome.contentType);
  return {
    url,
    status: outcome.status,
    finalUrl,
    signals: outcome.status === 200 && isHtml ? extractPageSignals(outcome.body) : null,
  };
}

function isSuccess(record: { status: number }): boolean {
  return record.status >= 200 && record.status < 300;
}

function statusLabel(record: { status: number }): string {
  return record.status ? `HTTP ${record.status}` : "no response";
}

async function loadSitemap(
  fetchPage: PageFetcher,
  origin: string
): Promise<{ present: boolean; urls: Set<string>; truncated: boolean }> {
  const empty = { present: false, urls: new Set<string>(), truncated: false };
  const root = await safeFetch(fetchPage, `${origin}/sitemap.xml`);
  if (!root || !root.ok || root.status !== 200) return empty;
  const parsed = parseSitemapLocs(root.body);
  if (!parsed.isSitemap) return empty;

  const urls = new Set<string>();
  const addLocs = (locs: string[]) => {
    for (const loc of locs) {
      const normalized = normalizeCrawlUrl(loc);
      if (normalized && new URL(normalized).origin === origin) urls.add(normalized);
    }
  };

  if (!parsed.isIndex) {
    addLocs(parsed.locs);
    return { present: true, urls, truncated: false };
  }

  const children = parsed.locs
    .map((loc) => normalizeCrawlUrl(loc))
    .filter((loc): loc is string => loc !== null && new URL(loc).origin === origin);
  for (const child of children.slice(0, SITEMAP_CHILD_LIMIT)) {
    const outcome = await safeFetch(fetchPage, child);
    if (outcome?.ok && outcome.status === 200) addLocs(parseSitemapLocs(outcome.body).locs);
  }
  return { present: true, urls, truncated: children.length > SITEMAP_CHILD_LIMIT };
}

function groupBy<T>(items: T[], key: (item: T) => string | null): T[][] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const value = key(item);
    if (!value) continue;
    const group = groups.get(value) ?? [];
    group.push(item);
    groups.set(value, group);
  }
  return [...groups.values()].filter((group) => group.length > 1);
}

function normalizeForCompare(value: string | null): string | null {
  return value ? value.toLowerCase() : null;
}

export function buildFixList(issues: AuditIssue[]): FixListRow[] {
  const byCode = new Map<IssueCode, Map<string, number>>();
  for (const issue of issues) {
    const urls = byCode.get(issue.code) ?? new Map<string, number>();
    urls.set(issue.url, issue.views);
    byCode.set(issue.code, urls);
  }
  const rows: FixListRow[] = [...byCode.entries()].map(([code, urls]) => {
    const rule = ISSUE_RULES[code];
    const affectedViews = [...urls.values()].reduce((sum, views) => sum + views, 0);
    const examples = [...urls.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 5)
      .map(([url]) => url);
    return {
      code,
      severity: rule.severity,
      title: rule.title,
      fix: rule.fix,
      affectedUrls: urls.size,
      affectedViews,
      score: SEVERITY_WEIGHT[rule.severity] * (1 + affectedViews),
      examples,
    };
  });
  return rows.sort(
    (a, b) => b.score - a.score || b.affectedUrls - a.affectedUrls || a.code.localeCompare(b.code)
  );
}

/**
 * Crawls one origin within a page budget and reports SEO issues, weighted by traffic.
 * Robots rules for `User-agent: *` are honoured. Only server HTML is audited.
 */
export async function runSiteAudit(options: SiteAuditOptions): Promise<SiteAuditReport> {
  const start = normalizeCrawlUrl(options.startUrl);
  if (!start) throw new Error("startUrl must be an absolute http or https URL");
  const origin = new URL(start).origin;
  const maxPages = clamp(options.maxPages ?? DEFAULT_MAX_PAGES, 1, HARD_MAX_PAGES);
  const concurrency = clamp(options.concurrency ?? DEFAULT_CONCURRENCY, 1, HARD_CONCURRENCY);
  const traffic: PageView = options.trafficByPath ?? new Map<string, number>();
  const viewsFor = (url: string) => traffic.get(normalizeTrafficPath(new URL(url).pathname)) ?? 0;
  const caveats = [...BASE_CAVEATS];

  const robots = await safeFetch(options.fetchPage, `${origin}/robots.txt`);
  const disallows = robots?.ok && robots.status === 200 ? parseRobotsDisallows(robots.body) : [];
  const blocked = new Set<string>();
  const allowed = (url: string): boolean => {
    if (isPathDisallowed(new URL(url).pathname, disallows)) {
      blocked.add(url);
      return false;
    }
    return true;
  };

  const pages = new Map<string, PageRecord>();
  const edges = new Map<string, Set<string>>();
  const queue: string[] = [];
  const queued = new Set<string>([start]);
  const enqueue = (url: string) => {
    if (queued.has(url) || !allowed(url)) return;
    queued.add(url);
    queue.push(url);
  };
  const ingest = (record: PageRecord) => {
    pages.set(record.url, record);
    if (!record.signals) return;
    for (const href of record.signals.hrefs) {
      const target = normalizeCrawlUrl(href, record.finalUrl);
      if (!target || new URL(target).origin !== origin) continue;
      const sources = edges.get(target) ?? new Set<string>();
      sources.add(record.url);
      edges.set(target, sources);
      enqueue(target);
    }
  };

  const issues: AuditIssue[] = [];
  const push = (code: IssueCode, url: string, target: string | null = null, detail: string | null = null) => {
    issues.push({ code, severity: ISSUE_RULES[code].severity, url, target, views: viewsFor(url), detail });
  };

  // `sitemap` is null when the sitemap was never loaded (start URL down or disallowed).
  const finish = (sitemap: { present: boolean; urls: Set<string>; truncated: boolean } | null) => {
    const withSignals = [...pages.values()].filter((record) => record.signals !== null);
    for (const record of withSignals) {
      const signals = record.signals as PageSignals;
      if (!signals.title) push("missing_title", record.url);
      else if (signals.title.length > TITLE_MAX) push("title_too_long", record.url, null, `${signals.title.length} characters`);
      if (!signals.description) push("missing_description", record.url);
      else if (signals.description.length > DESCRIPTION_MAX) {
        push("description_too_long", record.url, null, `${signals.description.length} characters`);
      }
      if (!signals.canonical) push("missing_canonical", record.url);
      if (signals.robotsDirectives.includes("noindex")) push("noindex_page", record.url);
      if (signals.h1Count === 0) push("missing_h1", record.url);
      if (signals.h1Count > 1) push("multiple_h1", record.url, null, `${signals.h1Count} H1 elements`);
      if (!signals.lang) push("missing_lang", record.url);
      if (signals.imagesMissingAlt > 0) push("images_missing_alt", record.url, null, `${signals.imagesMissingAlt} image(s)`);
    }

    for (const group of groupBy(withSignals, (r) => normalizeForCompare(r.signals?.title ?? null))) {
      for (const record of group) push("duplicate_title", record.url, null, `Shares its title with ${group.length - 1} other page(s)`);
    }
    for (const group of groupBy(withSignals, (r) => normalizeForCompare(r.signals?.description ?? null))) {
      for (const record of group) push("duplicate_description", record.url, null, `Shares its description with ${group.length - 1} other page(s)`);
    }
    for (const group of groupBy(withSignals, (r) => r.signals?.textHash ?? null)) {
      for (const record of group) push("duplicate_content", record.url, null, `Same text as ${group.length - 1} other page(s)`);
    }

    if (sitemap && !sitemap.present) {
      push("sitemap_missing", start, null, "No XML sitemap at /sitemap.xml");
    } else if (sitemap) {
      for (const url of sitemap.urls) {
        const record = pages.get(url);
        if (record && !isSuccess(record)) push("sitemap_stale_url", url, null, `Listed in sitemap; returns ${statusLabel(record)}`);
      }
      for (const record of withSignals) {
        const noindex = (record.signals as PageSignals).robotsDirectives.includes("noindex");
        if (!noindex && !sitemap.urls.has(record.url)) push("not_in_sitemap", record.url);
      }
    }

    for (const [target, sources] of edges) {
      const record = pages.get(target);
      if (!record) continue;
      if (!isSuccess(record)) {
        for (const source of sources) push("broken_link", source, target, `Links to ${target}, which returns ${statusLabel(record)}`);
      } else if (record.finalUrl !== target && new URL(record.finalUrl).origin === origin) {
        for (const source of sources) push("redirect_link", source, target, `Redirects to ${record.finalUrl}`);
      }
    }

    const unchecked = queue.length;
    if (unchecked > 0) caveats.push(`${unchecked} discovered URL(s) were not fetched because the page limit is ${maxPages}.`);
    if (blocked.size > 0) caveats.push(`${blocked.size} URL(s) were skipped because robots.txt disallows them.`);
    if (sitemap?.truncated) caveats.push(`Only the first ${SITEMAP_CHILD_LIMIT} child sitemaps were read.`);

    return {
      origin,
      startUrl: start,
      pagesChecked: pages.size,
      pagesUnchecked: unchecked,
      issues,
      fixList: buildFixList(issues),
      caveats,
    };
  };

  if (!allowed(start)) {
    caveats.push("The start URL is disallowed by robots.txt, so no pages were fetched.");
    return finish(null);
  }

  const first = await fetchRecord(options.fetchPage, start);
  if (!isSuccess(first)) {
    pages.set(start, first);
    push("site_unreachable", start, null, `Start URL returned ${statusLabel(first)}`);
    return finish(null);
  }
  ingest(first);

  const sitemap = await loadSitemap(options.fetchPage, origin);
  for (const url of sitemap.urls) enqueue(url);

  while (queue.length > 0 && pages.size < maxPages) {
    const batch = queue.splice(0, Math.min(concurrency, maxPages - pages.size));
    const records = await Promise.all(batch.map((url) => fetchRecord(options.fetchPage, url)));
    for (const record of records) ingest(record);
  }

  return finish(sitemap);
}
