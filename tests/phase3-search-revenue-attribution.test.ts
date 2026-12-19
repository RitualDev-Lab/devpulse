import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { buildBotTrafficSummary, classifyUserAgent } from "../src/lib/analytics/bot-classify";
import { computeReleaseVitalsRevenueImpact } from "../src/lib/analytics/release-vitals-revenue";
import { evaluateSeoCrashRankGuard } from "../src/lib/seo/crash-rank-guard";

test("classifyUserAgent separates AI crawlers, search bots, automated clients, and humans", () => {
  assert.deepEqual(
    classifyUserAgent("Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)"),
    { kind: "ai_crawler", botName: "GPTBot" }
  );
  assert.deepEqual(
    classifyUserAgent("Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)"),
    { kind: "ai_crawler", botName: "ClaudeBot" }
  );
  assert.deepEqual(
    classifyUserAgent("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"),
    { kind: "search_crawler", botName: "Googlebot" }
  );
  assert.deepEqual(classifyUserAgent("curl/8.5.0"), {
    kind: "automated_bot",
    botName: "ScriptClient",
  });
  assert.deepEqual(
    classifyUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36"),
    { kind: "human", botName: null }
  );

  const summary = buildBotTrafficSummary({
    humanSessions: 900,
    hourlyBotRows: [
      { sourceType: "ai_crawler", hits: 60 },
      { sourceType: "search_crawler", hits: 30 },
      { sourceType: "automated_bot", hits: 10 },
    ],
    botCrawlEventRows: [
      { name: "bot_crawl:GPTBot", botKind: "ai_crawler", count: 40 },
      { name: "bot_crawl:Googlebot", botKind: "search_crawler", count: 30 },
    ],
  });

  assert.equal(summary.totalBotHits, 100);
  assert.equal(summary.aiCrawlerHits, 60);
  assert.equal(summary.searchCrawlerHits, 30);
  assert.equal(summary.humanSharePct, 90);
  assert.equal(summary.topBots[0].name, "GPTBot");

  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  assert.ok(fs.existsSync(path.join(rootDir, "src", "app", "ingest", "route.ts")));
});

test("computeReleaseVitalsRevenueImpact links release LCP slowdowns & GSC queries to funnel conversions and lost revenue", () => {
  const report = computeReleaseVitalsRevenueImpact({
    windowDays: 30,
    vitalSamples: [
      { metric: "LCP", value: 3600, route: "/pricing", country: "US", browser: "chrome", release: "v2.1.0" },
      { metric: "LCP", value: 3800, route: "/pricing", country: "US", browser: "chrome", release: "v2.1.0" },
      { metric: "INP", value: 260, route: "/pricing", country: "US", browser: "chrome", release: "v2.1.0" },
      { metric: "LCP", value: 1600, route: "/docs", country: "US", browser: "chrome", release: "v2.0.0" },
      { metric: "INP", value: 110, route: "/docs", country: "US", browser: "chrome", release: "v2.0.0" },
    ],
    pageviews: [
      { path: "/pricing?utm_source=google", sessionId: "s1", eventName: "pageview", referrer: "google" },
      { path: "/pricing", sessionId: "s1", eventName: "checkout", referrer: "google" },
      { path: "/pricing", sessionId: "s2", eventName: "pageview", referrer: "google" },
      { path: "/docs", sessionId: "s3", eventName: "pageview", referrer: "github" },
    ],
    acquisitions: [
      { userHash: "uh_1", source: "google", medium: "organic", landingPath: "/pricing" },
      { userHash: "uh_2", source: "github", medium: "referral", landingPath: "/docs" },
    ],
    payments: [
      { amountCents: 20000, currency: "USD", appUserHash: "uh_1" },
      { amountCents: 10000, currency: "USD", appUserHash: "uh_2" },
    ],
    gscQueries: [
      { query: "devpulse monitoring", clicks: 450, impressions: 6000, ctr: 0.075, position: 3.1 },
    ],
    gscPages: [
      { page: "https://example.com/pricing", clicks: 450, impressions: 6000, ctr: 0.075, position: 3.1 },
    ],
  });

  assert.equal(report.totalRevenueCents, 30000);
  assert.equal(report.releaseDiff.latestRelease, "v2.1.0");
  assert.equal(report.releaseDiff.baselineRelease, "v2.0.0");
  assert.equal(report.releaseDiff.regressionDetected, true);
  assert.ok((report.releaseDiff.lcpDeltaMs || 0) >= 2000);
  assert.ok(report.estimatedDailyLostRevenueCents > 0);

  const pricingChain = report.attributionChain.find((c) => c.landingPath === "/pricing");
  assert.ok(pricingChain);
  assert.equal(pricingChain.topQuery, "devpulse monitoring");
  assert.equal(pricingChain.gscPosition, 3.1);
  assert.equal(pricingChain.revenueCents, 20000);
  assert.ok(pricingChain.estimatedDailyLostRevenueCents > 0);
});

test("evaluateSeoCrashRankGuard flags top-ranking GSC pages throwing 5xx crashes or LCP regressions", () => {
  const guard = evaluateSeoCrashRankGuard({
    gscQueries: [{ query: "socket dev alternative", clicks: 320, impressions: 4100, ctr: 0.078, position: 4.5 }],
    gscPages: [
      { page: "https://example.com/pricing", clicks: 320, impressions: 4100, ctr: 0.078, position: 4.5 },
      { page: "https://example.com/blog/slow-post", clicks: 80, impressions: 1200, ctr: 0.066, position: 8.2 },
      { page: "https://example.com/healthy", clicks: 90, impressions: 900, ctr: 0.1, position: 5.0 },
    ],
    rumByRoute: [
      { key: "/pricing", count: 50, lcpP75: 3400, inpP75: 180, clsP75: 0.05, ttfbP75: 300 },
      { key: "/blog/slow-post", count: 30, lcpP75: 2950, inpP75: 150, clsP75: 0.04, ttfbP75: 280 },
      { key: "/healthy", count: 40, lcpP75: 1400, inpP75: 90, clsP75: 0.02, ttfbP75: 180 },
    ],
    errorRows: [
      {
        errorName: "Checkout500Error",
        status: "unresolved",
        routePath: "/pricing",
        estimatedLostRevenueCents: 45000,
      },
    ],
    seoAuditIssues: [
      { url: "https://example.com/blog/slow-post", ruleId: "missing_description", severity: "medium", title: "Missing meta description" },
    ],
  });

  assert.equal(guard.pagesEvaluated, 3);
  assert.equal(guard.atRiskCount, 2);
  assert.equal(guard.criticalCount, 1);
  assert.equal(guard.highCount, 1);
  assert.equal(guard.alerts[0].pagePath, "/pricing");
  assert.equal(guard.alerts[0].severity, "CRITICAL");
  assert.equal(guard.alerts[0].estimatedRevenueAtRiskCents, 45000);
});
