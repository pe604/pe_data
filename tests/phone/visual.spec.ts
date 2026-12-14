import { expect, test } from "./fixture";

// Mobile Phase 6: visual snapshots at a phone (390×844), the Duo cover screen (382×618) and the unfolded Fold
// (984×1092). Opt in with VISUAL=1 (baselines: `VISUAL=1 npx playwright test tests/phone/visual.spec.ts
// --update-snapshots`). Day counts and dates are masked, since they move every day. Made-up data only.
const SIZES: Record<string, string> = { "phone-390": "phone", "duo-outer": "duo-outer", "fold-inner": "fold-inner" };

test.beforeEach(() => {
  test.skip(!process.env.VISUAL || !SIZES[test.info().project.name], "VISUAL not set, or not a snapshot size");
});

const masks = (page: import("@playwright/test").Page) => [
  page.locator(".dr-foot"),
  page.locator(".pd-meta"),
  page.locator(".td-sub"),
  page.locator(".td-date"),
  page.locator(".fold-bar"),
];

test("visual: pipeline", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("searchbox", { name: "Search" })).toBeVisible();
  await page.waitForTimeout(600);
  await expect(page).toHaveScreenshot(`pipeline-${SIZES[test.info().project.name]}.png`, { mask: masks(page), maxDiffPixelRatio: 0.02, animations: "disabled" });
});

test("visual: company sheet", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("list", { name: "Companies" }).getByRole("button", { name: "Kestrel Foods", exact: true }).click();
  await expect(page.locator(".drawer.open .pd-name")).toHaveText("Kestrel Foods");
  await page.waitForTimeout(700);
  // Only the sheet's own meta line: masks on the list behind would paint over the sheet.
  await expect(page).toHaveScreenshot(`company-${SIZES[test.info().project.name]}.png`, { mask: [page.locator(".drawer.open .pd-meta")], maxDiffPixelRatio: 0.02, animations: "disabled" });
});

test("visual: today", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Today" }).click();
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  await page.waitForTimeout(800);
  await expect(page).toHaveScreenshot(`today-${SIZES[test.info().project.name]}.png`, { mask: masks(page), maxDiffPixelRatio: 0.02, animations: "disabled" });
});
