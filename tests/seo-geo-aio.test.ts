import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();

test("SEO & GEO/AIO core files exist and llms.txt stays synchronized", () => {
  const required = [
    "src/app/robots.ts",
    "src/app/sitemap.ts",
    "src/app/manifest.ts",
    "llms.txt",
    "public/llms.txt",
    "public/.well-known/llms.txt",
    "public/llms-full.txt",
    "public/openapi.json",
    "public/.well-known/security.txt",
    "public/.well-known/ai-plugin.json",
    "public/.well-known/mcp.json",
    "public/8f4c2a91e7b34d60a1c5e8f2b9d47a13.txt",
    "scripts/submit-indexnow.mjs",
  ];
  for (const rel of required) {
    assert.equal(existsSync(join(root, rel)), true, `Missing ${rel}`);
  }

  const rootLlms = readFileSync(join(root, "llms.txt"), "utf8");
  const publicLlms = readFileSync(join(root, "public/llms.txt"), "utf8");
  const wellKnownLlms = readFileSync(join(root, "public/.well-known/llms.txt"), "utf8");
  assert.equal(rootLlms, publicLlms, "Root llms.txt and public/llms.txt must match");
  assert.equal(wellKnownLlms, publicLlms, ".well-known/llms.txt and public/llms.txt must match");
  assert.match(publicLlms, /^#\s+.+/m, "llms.txt must contain an H1 header");
  assert.match(publicLlms, /\[[^\]]+\]\(https?:\/\/[^)]+\)/, "llms.txt must contain standard Markdown links");
});

test("Root layout, HomePage, Package Intelligence, Robots, and Sitemap include SEO/AEO/AIO & Google OAuth links", () => {
  const layoutSrc = readFileSync(join(root, "src/app/layout.tsx"), "utf8");
  assert.equal(layoutSrc.includes("metadataBase"), true);
  assert.equal(layoutSrc.includes("openGraph"), true);
  assert.equal(layoutSrc.includes("twitter"), true);
  assert.equal(layoutSrc.includes("/llms.txt"), true);
  assert.equal(layoutSrc.includes("/llms-full.txt"), true);
  assert.equal(layoutSrc.includes("/.well-known/ai-plugin.json"), true);

  const robotsSrc = readFileSync(join(root, "src/app/robots.ts"), "utf8");
  assert.equal(robotsSrc.includes("/pkg/"), true);
  assert.equal(robotsSrc.includes("/badge/"), true);
  assert.equal(robotsSrc.includes("/.well-known/"), true);
  assert.equal(robotsSrc.includes("OAI-SearchBot"), true);
  assert.equal(robotsSrc.includes("PerplexityBot"), true);

  const pkgSrc = readFileSync(join(root, "src/app/pkg/[ecosystem]/[...name]/page.tsx"), "utf8");
  assert.equal(pkgSrc.includes("generateMetadata"), true);
  assert.equal(pkgSrc.includes("SoftwareSourceCode"), true);
  assert.equal(pkgSrc.includes("Track Your Own Repo Free"), true);

  const launchShowHn = readFileSync(join(root, "docs/launch/show-hn-and-reddit.md"), "utf8");
  assert.equal(launchShowHn.includes("dashboard?demo=1"), true);
  assert.equal(launchShowHn.includes("ossinsight-alternative"), true);
  assert.equal(launchShowHn.includes("npx -y @ritualdev-lab/devpulse-cli demo"), true);

  const homeSrc = readFileSync(join(root, "src/app/page.tsx"), "utf8");
  assert.equal(homeSrc.includes("application/ld+json"), true);
  assert.equal(homeSrc.includes("SoftwareApplication"), true);
  assert.equal(homeSrc.includes("FAQPage"), true);
  assert.equal(homeSrc.includes('href="/privacy"'), true);
  assert.equal(homeSrc.includes('href="/terms"'), true);

  const ossSrc = readFileSync(join(root, "src/app/ossinsight-alternative/page.tsx"), "utf8");
  assert.equal(ossSrc.includes("application/ld+json"), true);
  assert.equal(ossSrc.includes("FAQPage"), true);

  const privacySrc = readFileSync(join(root, "src/app/privacy/page.tsx"), "utf8");
  assert.equal(privacySrc.includes("webmasters.readonly"), true);
  assert.equal(privacySrc.includes("Limited Use"), true);

  const termsSrc = readFileSync(join(root, "src/app/terms/page.tsx"), "utf8");
  assert.equal(termsSrc.includes("Terms of Service"), true);

  const sitemapSrc = readFileSync(join(root, "src/app/sitemap.ts"), "utf8");
  assert.equal(sitemapSrc.includes('"/privacy"'), true);
  assert.equal(sitemapSrc.includes('"/terms"'), true);
  assert.equal(sitemapSrc.includes('"/trust"'), true);
  assert.equal(sitemapSrc.includes('"/pkg/npm/%40ritualdev-lab/devpulse-js"'), true);
  assert.equal(sitemapSrc.includes('"/pkg/pypi/fastapi"'), true);
  assert.equal(sitemapSrc.includes('"/pkg/crates/serde"'), true);
});
