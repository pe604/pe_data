import { expect, test } from "@playwright/test";
import { openCompany, openTab } from "./helpers";

// Company numbers, full page (SPEC §15.17), on Mokobara's made-up figures from auth.setup.ts.
test("numbers: full page, quarterly and monthly, a range, parts and data issues", async ({ page }) => {
  await page.goto("/");
  await openTab(page, "Invested");
  await openCompany(page, "Mokobara");
  const drawer = page.locator(".drawer.open");
  // Numbers opens the full page straight away
  await drawer.getByRole("tab", { name: "Numbers" }).click();
  await expect(page.locator(".drawer.open")).toHaveCount(0);
  await expect(page).toHaveURL(/view=numbers&co=e2e-mokobara/);
  await expect(page.getByRole("heading", { name: "Mokobara" })).toBeVisible();

  // Quarterly P&L: quarters worked out from months, a margin, key line in bold, parts hidden until opened.
  const table = page.locator(".np-table");
  await expect(table.getByRole("columnheader", { name: /Q1 FY27/ })).toBeVisible();
  const rev = table.locator("tr", { has: page.getByRole("button", { name: /Revenue from operations/ }) });
  await expect(rev).toContainText("30.00");
  await expect(rev).toContainText("36.00");
  await expect(table.locator("tr", { hasText: "EBITDA margin %" })).toContainText("25.0%");
  await expect(table.getByText("Sale of goods")).toHaveCount(0);
  await rev.getByRole("button", { name: /Revenue from operations/ }).click();
  await expect(table.getByText("Sale of goods")).toBeVisible();

  // Monthly, then a range
  await page.getByRole("radio", { name: "Monthly" }).click();
  await expect(page).toHaveURL(/g=M/);
  await expect(table.getByRole("columnheader")).toHaveCount(7); // label + 6 months
  await page.getByLabel("From").selectOption("2026-07");
  await expect(table.getByRole("columnheader")).toHaveCount(4);
  await expect(page).toHaveURL(/from=2026-07/);

  // The address opens the same view
  await page.reload();
  await expect(page.getByRole("radio", { name: "Monthly" })).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".np-table").getByRole("columnheader")).toHaveCount(4);

  // Balance sheet: a balance at the period's last month
  await page.getByRole("radio", { name: "Quarterly" }).click();
  await page.getByRole("tab", { name: "Balance sheet" }).click();
  await expect(page.locator(".np-table").locator("tr", { hasText: "Total debt" })).toContainText("45.00");

  // Data issues: the dot opens the list; dismiss with a note
  await page.getByRole("tab", { name: "P&L" }).click();
  await page.getByRole("button", { name: "This figure has a data issue" }).first().click();
  await expect(page.getByRole("tab", { name: /Data issues/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("Months don't add up to the printed quarter")).toBeVisible();
  page.once("dialog", (d) => void d.accept("Checked with the CFO"));
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByText("No open data issues")).toBeVisible();

  // Files and figures: the uploads and reads; Overview: the quarterly dashboard
  await page.getByRole("tab", { name: "Files and figures" }).click();
  await expect(page.getByRole("button", { name: /Upload/ }).first()).toBeVisible();
  await page.getByRole("tab", { name: "Overview" }).click();
  await expect(page.getByText("Quarterly trend")).toBeVisible();
});

test.describe("numbers on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, colorScheme: "dark" });
  test("no sideways page scroll; the table scrolls inside its box", async ({ page }) => {
    await page.goto("/?view=numbers&co=e2e-mokobara");
    await expect(page.locator(".np-table")).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
