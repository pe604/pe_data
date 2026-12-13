import { expect, test } from "@playwright/test";

// Mobile Phase 4: Invested on phones, foldables and tablets. Made-up companies only (Orrin Looms, Mokobara fixtures).

const project = () => test.info().project.name;
const phoneLayout = () => !project().startsWith("desk-") && project() !== "ipad-13-land";

test("portfolio: figures strip, fund split, sector allocation in a disclosure; the switcher sticks", async ({ page }) => {
  test.skip(!phoneLayout(), "phone layouts only");
  await page.goto("/?tab=invested");
  const pf = page.getByRole("region", { name: "Portfolio summary" });
  await expect(pf.locator(".pf-kpi").first()).toContainText("invested");
  const funds = pf.getByRole("group", { name: "Funds" }).getByRole("button");
  await expect(funds.first()).toBeVisible();
  for (const b of await funds.all()) expect((await b.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  // Tapping a fund shows it alone, and again shows all
  await funds.first().click();
  await expect(funds.first()).toHaveAttribute("aria-pressed", "true");
  await funds.first().click();
  await expect(funds.first()).toHaveAttribute("aria-pressed", "false");
  const alloc = pf.locator("details.pf-alloc");
  await expect(alloc.locator(".pf-sectors")).toBeHidden();
  await alloc.locator("summary").click();
  await expect(alloc.locator(".pf-sectors li").first()).toBeVisible();
  const seg = page.getByRole("tablist", { name: "Invested views" });
  await expect(seg.getByRole("tab", { name: "Quarterly", exact: true })).toBeVisible();
  await page.mouse.wheel(0, 600);
  await expect(seg).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test("quarterly tracker: one row per company with file chips; a chip opens its files", async ({ page }) => {
  test.skip(!phoneLayout(), "phone layouts only");
  await page.goto("/?tab=invested");
  await page.getByRole("tablist", { name: "Invested views" }).getByRole("tab", { name: "Quarterly", exact: true }).click();
  const list = page.getByRole("list", { name: "Quarterly tracker" });
  await expect(list.locator("li").first()).toBeVisible();
  await expect(page.locator("table.qgrid")).toHaveCount(0);
  const chip = list.getByRole("button", { name: /^MIS received for Orrin Looms/ });
  expect((await chip.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await chip.click();
  await expect(page.locator(".sheet-root [role=dialog]")).toBeVisible();
  await page.goBack();
  await expect(page.locator(".sheet-root [role=dialog]")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test("meetings: Add meeting opens a sheet, back closes it", async ({ page }) => {
  test.skip(project() !== "phone-390", "once, on a phone");
  await page.goto("/?tab=invested");
  await page.getByRole("tablist", { name: "Invested views" }).getByRole("tab", { name: "Meetings", exact: true }).click();
  await page.getByRole("button", { name: "Add meeting" }).click();
  await expect(page.locator(".sheet-root [role=dialog]")).toBeVisible();
  await page.goBack();
  await expect(page.locator(".sheet-root [role=dialog]")).toHaveCount(0);
});

test("results: a Share image button where the device can share; never on a computer", async ({ page }) => {
  test.skip(project() !== "phone-390" && project() !== "desk-1280", "one phone and one computer");
  await page.addInitScript(() => {
    // The emulated phone has no share sheet; give it one that records the call.
    (window as unknown as { __shared: number }).__shared = 0;
    Object.defineProperty(navigator, "share", { configurable: true, value: async () => void ((window as unknown as { __shared: number }).__shared += 1) });
    Object.defineProperty(navigator, "canShare", { configurable: true, value: () => true });
  });
  await page.goto("/?tab=invested");
  await page.getByRole("tablist", { name: "Invested views" }).getByRole("tab", { name: "Results", exact: true }).click();
  const share = page.getByRole("button", { name: "Share image" });
  if (project() === "desk-1280") {
    await expect(page.getByRole("button", { name: "Download image" })).toBeVisible();
    await expect(share).toHaveCount(0);
    return;
  }
  await expect(share).toBeVisible();
  await share.click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __shared: number }).__shared)).toBe(1);
});
