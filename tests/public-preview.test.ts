import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

test("HomePage uses loadPublicShowcasePreview and contains zero fake Live Edge or ritualdev-lab/core claims", () => {
  const homeSrc = readFileSync(join(process.cwd(), "src/app/page.tsx"), "utf8");
  assert.equal(homeSrc.includes("Live Cloudflare Edge Synced"), false);
  assert.equal(homeSrc.includes("ritualdev-lab/core"), false);
  assert.equal(homeSrc.includes("1,420"), false);
  assert.equal(homeSrc.includes("$2,840"), false);
  assert.equal(homeSrc.includes("loadPublicShowcasePreview"), true);
  assert.equal(homeSrc.includes("HomeTelemetryShowcase"), true);
  assert.equal(homeSrc.includes("HomePricingSection"), true);
  assert.equal(homeSrc.includes("HomeQuickProofWedge"), true);
  assert.equal(homeSrc.includes('href="/security"'), true);
  assert.equal(homeSrc.includes("devpulse-sdk"), true);

  const wedgeSrc = readFileSync(join(process.cwd(), "src/components/home/HomeQuickProofWedge.tsx"), "utf8");
  assert.match(wedgeSrc, /devpulse-cli demo/);
  assert.match(wedgeSrc, /badge\/behavior\/npm/);
});

test("Security CVD page, Pricing Estimator, and Visualization Showcase modules exist", () => {
  const securitySrc = readFileSync(join(process.cwd(), "src/app/security/page.tsx"), "utf8");
  assert.match(securitySrc, /Coordinated Vulnerability Disclosure/i);
  assert.match(securitySrc, /Safe Harbor/i);
  assert.match(securitySrc, /security@ritualdev\.in/);

  const pricingSrc = readFileSync(join(process.cwd(), "src/components/home/HomePricingSection.tsx"), "utf8");
  assert.match(pricingSrc, /Interactive Cost/);
  assert.match(pricingSrc, /Zero Surprise Overage Charges/);
  assert.match(pricingSrc, /Dodo Payments/);

  const showcaseSrc = readFileSync(join(process.cwd(), "src/components/home/HomeTelemetryShowcase.tsx"), "utf8");
  assert.match(showcaseSrc, /InteractiveGlobeCard/);
  assert.match(showcaseSrc, /ForceGraph3DCard/);
  assert.match(showcaseSrc, /EChartCard/);
  assert.match(showcaseSrc, /Plotly3DCard/);
});
