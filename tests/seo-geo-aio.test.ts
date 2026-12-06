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
    "public/llms-full.txt",
    "public/openapi.json",
    "public/.well-known/security.txt",
    "public/.well-known/ai-plugin.json",
  ];
  for (const rel of required) {
    assert.equal(existsSync(join(root, rel)), true, `Missing ${rel}`);
  }

  const rootLlms = readFileSync(join(root, "llms.txt"), "utf8");
  const publicLlms = readFileSync(join(root, "public/llms.txt"), "utf8");
  assert.equal(rootLlms, publicLlms, "Root llms.txt and public/llms.txt must match");
});

test("Root layout, HomePage, Legal pages, and Sitemap include SEO/AEO/AIO & Google OAuth links", () => {
  const layoutSrc = readFileSync(join(root, "src/app/layout.tsx"), "utf8");
  assert.equal(layoutSrc.includes("metadataBase"), true);
  assert.equal(layoutSrc.includes("openGraph"), true);
  assert.equal(layoutSrc.includes("twitter"), true);
  assert.equal(layoutSrc.includes("/llms.txt"), true);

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
});
