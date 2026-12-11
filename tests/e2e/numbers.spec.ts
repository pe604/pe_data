import { expect, test } from "@playwright/test";
import { openCompany, openTab } from "./helpers";

// Company numbers, one scroll (SPEC §15.17, 2026-12-01), on Mokobara's made-up figures from auth.setup.ts.
test("numbers: key figures, tables with parts, months from a quarter, a range, charts, issues and files", async ({ page }) => {
  await page.goto("/");
  await openTab(page, "Invested");
  await openCompany(page, "Mokobara");
  // Numbers opens the full page straight away
  await page.locator(".drawer.open").getByRole("tab", { name: "Numbers" }).click();
  await expect(page.locator(".drawer.open")).toHaveCount(0);
  await expect(page).toHaveURL(/view=numbers&co=e2e-mokobara/);
  await expect(page.getByRole("heading", { name: "Mokobara" })).toBeVisible();

  // Key figures: quarterly by default, the latest quarter, only what the company has (no PAT, no cash here)
  const kf = page.getByRole("group", { name: "Key figures" });
  await expect(kf).toContainText("36.00"); // Q2 FY27 revenue = 12 + 12 + 12
  await expect(kf).toContainText("+20.0% QoQ");
  // No margin card (SPEC §15.17, 2026-12-02: revenue, EBITDA, PAT, net debt, then business KPIs); the margin, 25.0%
  // (EBITDA 9 over revenue 36), is the P&L's "EBITDA margin %" row, checked below.
  await expect(kf).toContainText("9.00");
  await expect(kf).not.toContainText("EBITDA margin");
  await expect(kf).toContainText("Stores open");
  await expect(kf).toContainText("stores");
  await expect(kf).not.toContainText("PAT");

  // P&L, as Screener: YoY growth under revenue, a margin under EBITDA, parts behind +
  const pnl = page.locator("#np-pnl");
  await expect(pnl.getByRole("columnheader", { name: /Q2 FY27/ })).toBeVisible();
  const rev = pnl.locator("tr", { has: page.getByRole("button", { name: /Revenue from operations/ }) });
  await expect(rev).toContainText("30.00");
  await expect(rev).toContainText("36.00");
  await expect(pnl.locator("tr", { hasText: "EBITDA margin %" })).toContainText("25.0%");
  await expect(pnl.getByText("Sale of goods")).toHaveCount(0);
  // Exact: the row also has its line menu, "Links for Revenue from operations" (SPEC §15.18)
  await rev.getByRole("button", { name: "Revenue from operations", exact: true }).click();
  await expect(pnl.getByText("Sale of goods")).toBeVisible();

  // Balance sheet and business KPIs on the same page
  // (Screener's layout for every company, 2026-12-11: a debt balance alone is no full balance sheet, and the note names it; the tile keeps it.)
  await expect(page.locator("#np-bs")).toContainText("No full balance sheet in the files yet: they give only Total debt");
  await expect(page.locator("#np-ops tr", { hasText: "Stores open" })).toContainText("13");

  // Charts: hover a period for its figures; a KPI's own chart
  const charts = page.locator("#np-charts");
  await charts.locator(".cg-card", { hasText: "Revenue" }).first().locator(".sc-hit").last().hover();
  await expect(charts.locator(".sc-tip").first()).toContainText("Q2 FY27");
  await expect(charts.locator(".sc-tip").first()).toContainText("36.00");
  await expect(charts.locator(".cg-card", { hasText: "Stores open" })).toBeVisible();

  // A quarter's column opens its months
  await pnl.getByRole("button", { name: "Q2 FY27" }).click();
  await expect(page).toHaveURL(/g=M/);
  await expect(page).toHaveURL(/from=2026-07/);
  await expect(page).toHaveURL(/to=2026-09/);
  await expect(page.locator("#np-pnl").getByRole("columnheader")).toHaveCount(4); // label + 3 months

  // Monthly, then a range; the address keeps it
  await page.getByRole("button", { name: "Reset" }).click();
  await expect(page.locator("#np-pnl").getByRole("columnheader")).toHaveCount(7); // label + 6 months
  await page.getByLabel("From", { exact: true }).selectOption("2026-08");
  await expect(page.locator("#np-pnl").getByRole("columnheader")).toHaveCount(3);
  await page.reload();
  await expect(page.getByRole("radio", { name: "Monthly" })).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("#np-pnl").getByRole("columnheader")).toHaveCount(3);

  // Data issues: only the ones for a person; the dot on a figure opens them; dismiss with a note
  await page.getByRole("radio", { name: "Quarterly" }).click();
  await page.locator("#np-pnl").getByRole("button", { name: "This figure has a data issue" }).first().click();
  await expect(page.getByText("Months don't add up to the printed quarter")).toBeVisible();
  page.once("dialog", (d) => void d.accept("Checked with the CFO"));
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(page.locator(".np-nav").getByRole("link", { name: /Data issues/ })).toHaveCount(0);

  // Files at the foot of the page
  await page.locator(".np-nav").getByRole("link", { name: "Files" }).click();
  await expect(page.locator("#np-files").getByRole("button", { name: /Upload/ }).first()).toBeVisible();
});

test.describe("numbers on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, colorScheme: "dark" });
  test("no sideways page scroll; tables scroll inside their box", async ({ page }) => {
    await page.goto("/?view=numbers&co=e2e-mokobara");
    await expect(page.getByRole("group", { name: "Key figures" })).toBeVisible();
    await expect(page.locator("#np-pnl .np-table")).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
