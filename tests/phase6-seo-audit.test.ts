import test from "node:test";
import assert from "node:assert/strict";

import { extractPageSignals } from "../src/lib/seo/audit/html";
import { isPathDisallowed, parseRobotsDisallows, parseSitemapLocs } from "../src/lib/seo/audit/text-parsers";
import { createSafePageFetcher } from "../src/lib/seo/audit/fetcher";
import { buildFixList, runSiteAudit, type AuditIssue } from "../src/lib/seo/audit/engine";
import type { PageFetcher } from "../src/lib/seo/audit/fetcher";

const PUBLIC_RESOLVER = async () => ["93.184.216.34"];

function page(body: string, extra = "") {
  return `<!doctype html><html lang="en"><head><title>${extra || "Home"}</title>` +
    `<meta name="description" content="A page about things">` +
    `<link rel="canonical" href="/"></head><body><h1>Hi</h1>${body}</body></html>`;
}

/** Builds a fetcher from a route table. Unknown routes return 404. */
function siteFetcher(routes: Record<string, { status: number; body?: string; type?: string; location?: string }>): PageFetcher {
  return async (url) => {
    const { pathname } = new URL(url);
    const route = routes[pathname];
    if (!route) return { ok: true, status: 404, contentType: "text/html", body: "", finalUrl: url };
    if (route.location) {
      // Mirrors the real fetcher: redirects are followed, and the final page is returned.
      const target = new URL(route.location, url);
      const final = routes[target.pathname];
      return {
        ok: true,
        status: final?.status ?? 404,
        contentType: final?.type ?? "text/html",
        body: final?.body ?? "",
        finalUrl: target.toString(),
      };
    }
    return {
      ok: true,
      status: route.status,
      contentType: route.type ?? "text/html; charset=utf-8",
      body: route.body ?? "",
      finalUrl: url,
    };
  };
}

function issuesOf(issues: AuditIssue[], code: AuditIssue["code"]) {
  return issues.filter((issue) => issue.code === code);
}

test("extractPageSignals reads core SEO tags and ignores script contents", () => {
  const signals = extractPageSignals(
    `<html lang="en-GB"><head><title> Pricing &amp; plans </title>` +
      `<meta name="robots" content="NoIndex, follow">` +
      `<meta name="viewport" content="width=device-width"></head>` +
      `<body><h1>A</h1><h1>B</h1><img src="a.png"><img src="b.png" alt="x">` +
      `<script>var t = "<title>fake</title>";</script>` +
      `<a href="/about">About</a><a href="#top">Top</a><a href="">Empty</a></body></html>`
  );
  assert.equal(signals.title, "Pricing & plans");
  assert.equal(signals.lang, "en-GB");
  assert.equal(signals.h1Count, 2);
  assert.equal(signals.imagesMissingAlt, 1);
  assert.equal(signals.hasViewport, true);
  assert.match(signals.robotsDirectives, /noindex/);
  assert.deepEqual(signals.hrefs, ["/about"]);
});

test("extractPageSignals reports a text hash only for pages with enough text", () => {
  const short = extractPageSignals("<html><body><p>tiny</p></body></html>");
  assert.equal(short.textHash, null);
  const long = "lorem ipsum dolor sit amet ".repeat(20);
  const a = extractPageSignals(`<html><body><p>${long}</p></body></html>`);
  const b = extractPageSignals(`<html><body><p>${long}</p></body></html>`);
  assert.ok(a.textHash);
  assert.equal(a.textHash, b.textHash);
});

test("parseRobotsDisallows reads only the wildcard group and isPathDisallowed honours * and $", () => {
  const robots = [
    "User-agent: Googlebot",
    "Disallow: /google-only",
    "",
    "User-agent: *",
    "Disallow: /private",
    "Disallow: /*.pdf$",
  ].join("\n");
  const rules = parseRobotsDisallows(robots);
  assert.equal(isPathDisallowed("/private/x", rules), true);
  assert.equal(isPathDisallowed("/docs/file.pdf", rules), true);
  assert.equal(isPathDisallowed("/docs/file.pdf?v=2", rules), false);
  assert.equal(isPathDisallowed("/google-only", rules), false);
});

test("parseSitemapLocs distinguishes urlsets from sitemap indexes", () => {
  const urlset = parseSitemapLocs(
    `<?xml version="1.0"?><urlset><url><loc>https://a.test/x</loc></url><url><loc> https://a.test/y </loc></url></urlset>`
  );
  assert.equal(urlset.isSitemap, true);
  assert.equal(urlset.isIndex, false);
  assert.deepEqual(urlset.locs, ["https://a.test/x", "https://a.test/y"]);

  const index = parseSitemapLocs(`<sitemapindex><sitemap><loc>https://a.test/s1.xml</loc></sitemap></sitemapindex>`);
  assert.equal(index.isIndex, true);
  assert.deepEqual(index.locs, ["https://a.test/s1.xml"]);

  assert.equal(parseSitemapLocs("<html></html>").isSitemap, false);
});

test("safe fetcher refuses private hosts before any request is sent", async () => {
  let requested = false;
  const fetcher = createSafePageFetcher({
    resolver: async () => ["10.0.0.5"],
    fetchImpl: (async () => {
      requested = true;
      return new Response("", { status: 200 });
    }) as typeof fetch,
  });
  const outcome = await fetcher("https://internal.test/");
  assert.equal(outcome.ok, false);
  assert.equal(requested, false);
});

test("safe fetcher checks each redirect hop and returns the final page", async () => {
  const seen: string[] = [];
  const fetcher = createSafePageFetcher({
    resolver: PUBLIC_RESOLVER,
    fetchImpl: (async (input: string | URL | Request) => {
      const url = String(input);
      seen.push(url);
      if (url === "https://site.test/old") {
        return new Response(null, { status: 301, headers: { location: "/new" } });
      }
      return new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } });
    }) as typeof fetch,
  });
  const outcome = await fetcher("https://site.test/old");
  assert.equal(outcome.ok, true);
  if (outcome.ok) {
    assert.equal(outcome.status, 200);
    assert.equal(outcome.finalUrl, "https://site.test/new");
  }
  assert.deepEqual(seen, ["https://site.test/old", "https://site.test/new"]);
});

test("runSiteAudit reports on-page, link, and sitemap problems", async () => {
  const routes = {
    "/": {
      status: 200,
      body: page(`<a href="/broken">x</a><a href="/moved">y</a><a href="/about">z</a>`),
    },
    "/about": {
      status: 200,
      body: `<html><head></head><body><p>no title here</p></body></html>`,
    },
    "/moved": { status: 301, location: "/" },
    "/sitemap.xml": {
      status: 200,
      type: "application/xml",
      body: `<urlset><url><loc>https://site.test/gone</loc></url></urlset>`,
    },
  };
  const report = await runSiteAudit({ startUrl: "https://site.test/", fetchPage: siteFetcher(routes) });
  const codes = new Set(report.issues.map((issue) => issue.code));
  assert.ok(codes.has("broken_link"), "broken internal link");
  assert.ok(codes.has("missing_title"), "about page has no title");
  assert.ok(codes.has("missing_description"));
  assert.ok(codes.has("sitemap_stale_url"));
  assert.ok(codes.has("missing_lang"));
  assert.equal(issuesOf(report.issues, "broken_link")[0].target, "https://site.test/broken");
  assert.equal(issuesOf(report.issues, "redirect_link")[0].target, "https://site.test/moved");
});

test("runSiteAudit flags missing sitemap and reports unreachable start URLs", async () => {
  const ok = await runSiteAudit({
    startUrl: "https://site.test/",
    fetchPage: siteFetcher({ "/": { status: 200, body: page("") } }),
  });
  assert.equal(issuesOf(ok.issues, "sitemap_missing").length, 1);

  const down = await runSiteAudit({
    startUrl: "https://site.test/",
    fetchPage: siteFetcher({ "/": { status: 503 } }),
  });
  assert.equal(down.issues.length, 1);
  assert.equal(down.issues[0].code, "site_unreachable");
  assert.equal(down.issues[0].severity, "critical");
});

test("runSiteAudit detects duplicate titles and duplicate content", async () => {
  const body = "lorem ipsum dolor sit amet consectetur ".repeat(12);
  const routes = {
    "/": { status: 200, body: page(`<a href="/a">a</a><a href="/b">b</a><a href="/c">c</a>`, "Same") },
    "/a": { status: 200, body: page(`<p>${body}</p>`, "Same") },
    "/b": { status: 200, body: page(`<p>${body}</p>`, "Same") },
    "/c": { status: 200, body: page(`<p>unique copy text that is different</p>`, "Other") },
  };
  const report = await runSiteAudit({ startUrl: "https://site.test/", fetchPage: siteFetcher(routes) });
  assert.equal(issuesOf(report.issues, "duplicate_title").length, 3);
  const dupContent = issuesOf(report.issues, "duplicate_content").map((issue) => issue.url).sort();
  assert.deepEqual(dupContent, ["https://site.test/a", "https://site.test/b"]);
});

test("runSiteAudit honours robots.txt disallow for wildcard agents", async () => {
  const routes = {
    "/robots.txt": { status: 200, type: "text/plain", body: "User-agent: *\nDisallow: /private" },
    "/": { status: 200, body: page(`<a href="/private/x">p</a><a href="/open">o</a>`) },
    "/open": { status: 200, body: page("") },
    "/private/x": { status: 200, body: page("") },
  };
  const report = await runSiteAudit({ startUrl: "https://site.test/", fetchPage: siteFetcher(routes) });
  assert.equal(report.pagesChecked, 2);
  assert.ok(report.caveats.some((line) => line.includes("robots.txt disallows")));
});

test("runSiteAudit stops at the page budget and says how many URLs were left", async () => {
  const links = Array.from({ length: 10 }, (_, i) => `<a href="/p${i}">p</a>`).join("");
  const routes: Record<string, { status: number; body: string }> = { "/": { status: 200, body: page(links) } };
  for (let i = 0; i < 10; i += 1) routes[`/p${i}`] = { status: 200, body: page("") };
  const report = await runSiteAudit({
    startUrl: "https://site.test/",
    fetchPage: siteFetcher(routes),
    maxPages: 4,
  });
  assert.equal(report.pagesChecked, 4);
  assert.equal(report.pagesUnchecked, 7);
  assert.ok(report.caveats.some((line) => line.includes("page limit is 4")));
});

test("fix list ranks by severity weighted by page traffic", async () => {
  const routes = {
    "/": { status: 200, body: page(`<a href="/hot">h</a><a href="/cold">c</a>`) },
    "/hot": { status: 200, body: `<html lang="en"><body><h1>x</h1></body></html>` },
    "/cold": { status: 200, body: `<html lang="en"><body><h1>x</h1><img src="z.png"></body></html>` },
  };
  const traffic = new Map([
    ["/hot", 10_000],
    ["/cold", 5],
  ]);
  const report = await runSiteAudit({ startUrl: "https://site.test/", fetchPage: siteFetcher(routes), trafficByPath: traffic });
  const missingTitle = report.fixList.find((row) => row.code === "missing_title");
  const altRow = report.fixList.find((row) => row.code === "images_missing_alt");
  assert.ok(missingTitle && altRow);
  // Both /hot and /cold lack a <title>, so their views add up.
  assert.equal(missingTitle.affectedViews, 10_005);
  assert.ok(missingTitle.score > altRow.score, "high-traffic title fix outranks low-traffic alt fix");
  assert.equal(report.fixList[0].code, "missing_title");
});

test("buildFixList counts each affected URL once per code", () => {
  const issues: AuditIssue[] = [
    { code: "missing_h1", severity: "medium", url: "https://a.test/x", target: null, views: 40, detail: null },
    { code: "missing_h1", severity: "medium", url: "https://a.test/x", target: null, views: 40, detail: null },
    { code: "missing_h1", severity: "medium", url: "https://a.test/y", target: null, views: 0, detail: null },
  ];
  const [row] = buildFixList(issues);
  assert.equal(row.affectedUrls, 2);
  assert.equal(row.affectedViews, 40);
  assert.equal(row.score, 3 * (1 + 40));
});
