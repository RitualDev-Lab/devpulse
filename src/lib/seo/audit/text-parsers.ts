import { decodeEntities } from "./html";

const RULE_ESCAPE = /[.+?^${}()|[\]\\]/g;

/**
 * Returns the Disallow paths that apply to all crawlers (`User-agent: *`).
 * Only the `*` group is honoured; crawlers that name themselves are not matched.
 */
export function parseRobotsDisallows(robotsTxt: string): string[] {
  const rules: string[] = [];
  let appliesToAll = false;
  let previousLineWasAgent = false;
  for (const rawLine of robotsTxt.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    const colon = line.indexOf(":");
    if (!line || colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === "user-agent") {
      if (!previousLineWasAgent) appliesToAll = false;
      if (value === "*") appliesToAll = true;
      previousLineWasAgent = true;
      continue;
    }
    previousLineWasAgent = false;
    if (key === "disallow" && appliesToAll && value) rules.push(value);
  }
  return rules;
}

function ruleToRegExp(rule: string): RegExp {
  const anchored = rule.endsWith("$");
  const body = anchored ? rule.slice(0, -1) : rule;
  const pattern = body
    .split("*")
    .map((part) => part.replace(RULE_ESCAPE, "\\$&"))
    .join(".*");
  return new RegExp(`^${pattern}${anchored ? "$" : ""}`);
}

/** Matches a pathname (no query) against robots rules, supporting `*` and a trailing `$`. */
export function isPathDisallowed(pathname: string, disallows: readonly string[]): boolean {
  return disallows.some((rule) => ruleToRegExp(rule).test(pathname));
}

export type SitemapLocs = { isSitemap: boolean; isIndex: boolean; locs: string[] };

/** Extracts <loc> values from a sitemap or sitemap index. HTML fallbacks are not sitemaps. */
export function parseSitemapLocs(xml: string): SitemapLocs {
  const isIndex = /<sitemapindex\b/i.test(xml);
  const isSitemap = isIndex || /<urlset\b/i.test(xml);
  const locs: string[] = [];
  if (isSitemap) {
    for (const match of xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/gi)) {
      locs.push(decodeEntities(match[1]));
    }
  }
  return { isSitemap, isIndex, locs };
}
