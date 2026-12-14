import { expect, test } from "@playwright/test";

// Short labels on the Numbers tab (SPEC §15.20, 2026-12-14), on the made-up figures from auth.setup.ts: its revenue
// line is named "Revenue from operations" in the files. Display only: nothing is saved here.
test("numbers: short labels by default, as in the files on the switch, remembered; the standard view as it is", async ({ page }) => {
  await page.goto("/?view=numbers&co=e2e-mokobara");
  await expect(page.locator("#np-pnl")).toBeVisible();

  const names = page.getByRole("radiogroup", { name: "Names" });
  await expect(names.getByRole("radio", { name: "Short" })).toHaveAttribute("aria-checked", "true");

  // The standard (Screener) P&L keeps its rows as they are
  await expect(page.locator("#np-pnl").getByRole("button", { name: "Sales", exact: true })).toBeVisible();

  // Compare's metric list: the short label, the file's name on hover
  const list = page.locator(".cmp-list");
  await list.locator("summary").click();
  const row = list.locator("tbody th.np-label", { hasText: /^Revenue$/ });
  await expect(row).toHaveAttribute("title", /As in the files: Revenue from operations/);
  await expect(list.locator("tbody th.np-label", { hasText: "Revenue from operations" })).toHaveCount(0);

  // Edit figures: the real name, its short label greyed beside it
  await page.locator("#np-files").getByText("Edit figures").click();
  const fig = page.locator("#np-files tr", { has: page.getByRole("button", { name: "Revenue from operations", exact: true }) });
  await expect(fig.locator(".mf-short")).toHaveText("Revenue");

  // As in files: every name as the files give it, remembered after a reload
  await names.getByRole("radio", { name: "As in files" }).click();
  await expect(list.locator("tbody th.np-label", { hasText: "Revenue from operations" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("radiogroup", { name: "Names" }).getByRole("radio", { name: "As in files" })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("radiogroup", { name: "Names" }).getByRole("radio", { name: "Short" }).click();
  await expect(page.getByRole("radiogroup", { name: "Names" }).getByRole("radio", { name: "Short" })).toHaveAttribute("aria-checked", "true");
});
