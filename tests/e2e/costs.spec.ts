import { expect, test } from "@playwright/test";

// Running costs (SPEC §15.21). E2E has no AI key, so only the log's own figures show: the made-up calls
// seeded in auth.setup.ts (two this month, one about two months back).

test("costs: this month by feature and model, another month, Escape", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Running costs" }).click();
  const panel = page.getByRole("dialog", { name: "Running costs" });
  await expect(panel).toBeVisible();

  // This month: the log's total (no OpenRouter key); no Apify figure (no key, or one Apify refuses)
  await expect(panel.locator(".inv-sum")).toContainText("US$1.00");
  await expect(panel.locator(".inv-sum")).toContainText("AI isn't set up");
  await expect(panel.locator(".inv-sum > div").nth(2)).toContainText("–");

  // By feature, largest first, with the total
  const features = panel.locator(".cost-split").first().locator("li");
  await expect(features.nth(0)).toContainText("Funding: reading the news");
  await expect(features.nth(0)).toContainText("US$0.75");
  await expect(features.nth(1)).toContainText("Deck summaries");
  await expect(features.last()).toContainText("US$1.00");
  // By model
  await expect(panel.locator(".cost-split").nth(1)).toContainText("test/big-model");
  await page.screenshot({ path: "test-results/costs-panel.png", fullPage: false });

  // An earlier month from the list: only its own call
  const earlier = panel.locator(".inv-table tbody tr").filter({ hasText: "US$2.00" });
  await earlier.getByRole("button").click();
  await expect(panel.locator(".cost-split").first()).toContainText("Ask");
  await expect(panel.locator(".cost-split").first()).not.toContainText("Deck summaries");
  await expect(panel.locator(".inv-sum")).toHaveCount(0);

  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
});
