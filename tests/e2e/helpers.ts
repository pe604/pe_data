import { expect, type Page } from "@playwright/test";

export const uniq = (p: string) => `${p} ${Date.now().toString(36).slice(-5)}`;

/** Scrolls the table back to the top, which brings back the stage bar and PE team (they fold away while it scrolls). */
export async function toTop(page: Page) {
  await page.locator(".table-wrap").evaluate((el) => el.scrollTo({ top: 0 }));
  await expect(page.getByRole("group", { name: "PE team" })).toBeVisible();
}

export async function openTab(page: Page, name: "Pipeline" | "Rejected" | "Invested" | "IPO") {
  // IPO sits inside Invested, beside Portfolio (SPEC §10.3.1).
  if (name === "IPO") {
    await page.getByRole("tablist", { name: "Lists" }).getByRole("tab", { name: /^Invested/ }).click();
    await page.getByRole("tablist", { name: "Invested views" }).getByRole("tab", { name: "IPO", exact: true }).click();
    return;
  }
  await page.getByRole("tab", { name: new RegExp("^" + name) }).click();
}

export function row(page: Page, company: string) {
  return page.locator("table.grid tbody tr").filter({ has: page.getByRole("button", { name: company, exact: true }) });
}

/** Adds a company by name through the Add company modal. */
export async function addByName(page: Page, name: string, target: "Pipeline" | "Invested" = "Pipeline") {
  await page.getByRole("button", { name: "Add company" }).first().click();
  const dlg = page.getByRole("dialog");
  await dlg.getByRole("button", { name: `Add to ${target}` }).click();
  await dlg.getByLabel("Company name").fill(name);
  await dlg.getByRole("button", { name: "Continue" }).click();
  await dlg.getByRole("button", { name: target === "Pipeline" ? "Add to pipeline" : "Add to Invested" }).click();
  await expect(page.getByRole("status")).toContainText(name);
}

export async function openCompany(page: Page, name: string) {
  await page.getByRole("button", { name, exact: true }).click();
  await expect(page.locator(".drawer.open .dh-name")).toHaveText(name);
}
