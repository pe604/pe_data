import { expect, test } from "@playwright/test";

// Running costs (SPEC §15.21). E2E has no AI key, so only the log's own figures show: the made-up calls seeded in
// auth.setup.ts (three this month, two of them deck summaries for Voltaris; one Ask call about two months back).

test("costs: drill down by feature and model, company, top calls, another month, Escape", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Running costs" }).click();
  const panel = page.getByRole("dialog", { name: "Running costs" });
  await expect(panel).toBeVisible();

  // This month: the log's total (no OpenRouter key); no Apify figure (no key, or one Apify refuses)
  await expect(panel.locator(".inv-sum")).toContainText("US$1.00");
  await expect(panel.locator(".inv-sum")).toContainText("AI isn't set up");

  // Tracked live (this month's three calls) apart from the history loaded from OpenRouter (the older Ask call)
  const tracked = panel.locator(".cost-tracked");
  await expect(tracked.locator("> div").nth(0)).toContainText("Tracked live by the dashboard");
  await expect(tracked.locator("> div").nth(0)).toContainText("US$1.00");
  await expect(tracked.locator("> div").nth(0)).toContainText("3 calls since");
  await expect(tracked.locator("> div").nth(1)).toContainText("US$2.00");

  // By feature, most expensive first, with tokens and the total
  const features = panel.locator(".cost-drill").first();
  const mains = features.locator("tbody tr.cost-main");
  await expect(mains.nth(0)).toContainText("Funding: reading the news");
  await expect(mains.nth(0)).toContainText("US$0.75");
  await expect(mains.nth(0)).toContainText("75%");
  await expect(mains.nth(0)).toContainText("12k");
  await expect(mains.nth(1)).toContainText("Deck summaries");
  await expect(mains.nth(1)).toContainText("US$0.25");
  await expect(features.locator("tfoot")).toContainText("US$1.00");

  // Open Deck summaries: its two models, the model it's set to, its biggest calls with the company, a failed one marked
  const open = features.getByRole("button", { name: "Deck summaries" });
  await open.click();
  await expect(open).toHaveAttribute("aria-expanded", "true");
  const subs = features.locator("tr.cost-sub");
  await expect(subs.nth(0)).toContainText("test/small-model");
  await expect(subs.nth(0)).toContainText("US$0.20");
  await expect(subs.nth(1)).toContainText("test/big-model");
  await expect(features.locator(".cost-detail")).toContainText("Set to");
  await expect(features.locator(".cost-detail")).toContainText("Voltaris Grid Systems");
  await expect(features.locator(".cost-detail")).toContainText("failed");

  // By model, by company, the most expensive calls
  await expect(panel.locator(".cost-drill").nth(1).locator("tbody tr.cost-main").first()).toContainText("test/big-model");
  await expect(panel.getByRole("heading", { name: "By company" })).toBeVisible();
  await expect(panel.locator("section").filter({ hasText: "By company" }).locator("tbody tr").first()).toContainText("Voltaris Grid Systems");
  await expect(panel.locator("section").filter({ hasText: "Most expensive calls, " }).locator("tbody tr").first()).toContainText("US$0.75");
  await expect(panel.getByRole("heading", { name: "What each feature is set to use" })).toBeVisible();
  await page.screenshot({ path: "test-results/costs-panel.png", fullPage: false });

  // An earlier month: only its own call, no live figures
  await panel.getByLabel("Month").selectOption({ index: 2 });
  await expect(panel.locator(".cost-drill").first().locator("tbody tr.cost-main").first()).toContainText("Ask");
  await expect(panel.locator(".cost-drill").first()).toContainText("3k cached");
  await expect(panel.locator(".inv-sum")).toHaveCount(0);
  // Tracked live only: that month's only call was loaded from OpenRouter, so nothing is left
  await panel.getByRole("button", { name: "Tracked live" }).click();
  await expect(panel.getByRole("button", { name: "Tracked live" })).toHaveAttribute("aria-pressed", "true");
  await expect(panel.getByText("No AI calls logged this month.")).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
});
