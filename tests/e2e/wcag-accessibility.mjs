import assert from "node:assert/strict";
import { createRequire } from "node:module";

const moduleRoot = process.env.E2E_REQUIRE_ROOT || "/tmp/e2e/package.json";
const require = createRequire(moduleRoot);
const { chromium } = require("playwright");
const axePkg = require("@axe-core/playwright");
const AxeBuilder = axePkg.AxeBuilder || axePkg.default || axePkg;

const BASE_URL = process.env.E2E_BASE_URL || "http://127.0.0.1:3000";
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function runAxeAudit(page, routeLabel) {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  const severe = results.violations.filter(
    (v) => v.impact === "critical" || v.impact === "serious"
  );
  if (severe.length > 0) {
    console.error(
      `[axe-fail] ${routeLabel}:`,
      JSON.stringify(
        severe.map((v) => ({
          id: v.id,
          impact: v.impact,
          help: v.help,
          targets: v.nodes.slice(0, 3).map((n) => n.target),
        })),
        null,
        2
      )
    );
  }
  assert.equal(
    severe.length,
    0,
    `${routeLabel} had ${severe.length} critical/serious WCAG 2.2 AA violation(s)`
  );
}

async function assertNoHorizontalOverflow(page, routeLabel) {
  const dims = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  assert.ok(
    dims.scrollWidth <= dims.innerWidth + 1,
    `${routeLabel} overflowed horizontally: scrollWidth=${dims.scrollWidth} > innerWidth=${dims.innerWidth}`
  );
}

async function main() {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    const pageErrors = [];
    const hydrationErrors = [];

    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error" && /hydration|did not match/i.test(msg.text())) {
        hydrationErrors.push(msg.text());
      }
    });

    // 1. Public Landing Page + Accessibility Statement (Desktop)
    const homeRes = await page.goto(`${BASE_URL}/`, { waitUntil: "networkidle" });
    assert.ok(homeRes && homeRes.status() < 400, "Landing page must return HTTP < 400");
    await assertNoHorizontalOverflow(page, "Desktop /");
    await runAxeAudit(page, "Desktop /");

    const a11yRes = await page.goto(`${BASE_URL}/accessibility`, { waitUntil: "networkidle" });
    assert.ok(a11yRes && a11yRes.status() === 200, "/accessibility must return HTTP 200");
    await runAxeAudit(page, "Desktop /accessibility");

    // Verify all 6 public demo routes bypass the auth gate cleanly
    for (const demoRoute of [
      "/dashboard?demo=1",
      "/dashboard/crashes?demo=1",
      "/dashboard/security?demo=1",
      "/dashboard/mcp?demo=1",
      "/dashboard/analytics?demo=1",
      "/dashboard/packages?demo=1",
    ]) {
      const demoRes = await page.goto(`${BASE_URL}${demoRoute}`, { waitUntil: "networkidle" });
      assert.ok(demoRes && demoRes.status() === 200, `${demoRoute} must return HTTP 200`);
      const bodyText = await page.locator("body").innerText();
      assert.ok(
        !/Connect Your GitHub Account/i.test(bodyText),
        `${demoRoute} must not render auth login wall`
      );
    }

    // 2. Demo Dashboard Overview (Desktop): Skip link, Landmark, Axe WCAG 2.2, SC 2.5.7 + dp_grid_v1 cookie
    const dashRes = await page.goto(`${BASE_URL}/dashboard?demo=1`, { waitUntil: "networkidle" });
    assert.ok(dashRes && dashRes.status() < 400, "Dashboard demo must return HTTP < 400");
    await assertNoHorizontalOverflow(page, "Desktop /dashboard?demo=1");

    const skipLinkCount = await page.locator('a[href="#main-content"]').count();
    const mainLandmarkCount = await page.locator("main#main-content").count();
    assert.ok(skipLinkCount >= 1, "Skip-to-main-content link must exist");
    assert.equal(mainLandmarkCount, 1, "Single <main id='main-content'> landmark must exist");

    await runAxeAudit(page, "Desktop /dashboard?demo=1");

    // Verify WCAG 2.2 SC 2.5.7 keyboard/click move controls, coordinate announcement & dp_grid_v1 cookie
    const customizeBtn = page.getByRole("button", { name: /Customize/i }).first();
    await customizeBtn.click();

    const moveLaterBtn = page.locator('button[aria-label*="later in grid"]').first();
    await moveLaterBtn.waitFor({ state: "visible", timeout: 5000 });
    await moveLaterBtn.click();

    const announcement = (await page.getByTestId("grid-a11y-announcer").textContent()) || "";
    assert.match(announcement, /column \d+, row \d+/i, "Expected aria-live coordinate announcement");

    const cookies = await context.cookies(BASE_URL);
    const gridCookie = cookies.find((c) => c.name === "dp_grid_v1");
    assert.ok(gridCookie && gridCookie.value.length > 10, "dp_grid_v1 HTTP cookie must persist");

    // Verify cookie survives SSR reload cleanly without hydration mismatch
    await page.reload({ waitUntil: "networkidle" });
    assert.deepEqual(hydrationErrors, [], `Hydration errors observed: ${hydrationErrors.join(" | ")}`);

    // 3. Logs Page (Desktop)
    const logsRes = await page.goto(`${BASE_URL}/dashboard/logs?demo=1`, { waitUntil: "networkidle" });
    assert.ok(logsRes && logsRes.status() < 400, "Logs demo must return HTTP < 400");
    await assertNoHorizontalOverflow(page, "Desktop /dashboard/logs?demo=1");
    await runAxeAudit(page, "Desktop /dashboard/logs?demo=1");

    // 3b. Admin Fleet, Policy & Deploy Console (Desktop Demo)
    const adminRes = await page.goto(`${BASE_URL}/dashboard/admin?demo=1`, { waitUntil: "networkidle" });
    assert.ok(adminRes && adminRes.status() < 400, "Admin demo must return HTTP < 400");
    const fleetTabBtn = page.getByRole("button", { name: /Fleet, Policy & Deploy/i }).first();
    await fleetTabBtn.click();
    await page.getByRole("button", { name: /MDM 1-Click Rollout/i }).first().waitFor({ state: "visible", timeout: 5000 });
    await assertNoHorizontalOverflow(page, "Desktop /dashboard/admin?demo=1 (Fleet)");
    await runAxeAudit(page, "Desktop /dashboard/admin?demo=1 (Fleet MDM)");
    for (const subLabel of ["Fleet Inventory", "Org Policy JSON", "Cloud & Self-Host"]) {
      await page.getByRole("button", { name: new RegExp(subLabel, "i") }).first().click();
      await runAxeAudit(page, `Desktop /dashboard/admin?demo=1 (${subLabel})`);
    }

    // 4. Mobile Viewport (< 768px): Single-column stacking + zero overflow + Axe WCAG 2.2
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${BASE_URL}/dashboard?demo=1`, { waitUntil: "networkidle" });
    await assertNoHorizontalOverflow(page, "Mobile 390x844 /dashboard?demo=1");

    const mobileGridCols = await page.evaluate(() => {
      const grid = document.querySelector(".devpulse-grid-matrix");
      if (!grid) return "";
      return getComputedStyle(grid).gridTemplateColumns.trim();
    });
    const colTracks = mobileGridCols ? mobileGridCols.split(/\s+/).length : 1;
    assert.equal(colTracks, 1, `Expected single-column mobile grid (<768px), got "${mobileGridCols}"`);

    await runAxeAudit(page, "Mobile 390x844 /dashboard?demo=1");

    assert.deepEqual(pageErrors, [], `Unhandled page errors: ${pageErrors.join(" | ")}`);
    console.log("WCAG 2.2 AA Playwright + Axe audit passed across desktop & mobile viewports.");
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
