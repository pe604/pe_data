import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import { E2E_DB_ENV } from "../../playwright.config";
import { dbConfig, pgSsl } from "../../src/lib/db-config";
import { openTab } from "./helpers";

// Pipeline → Bankers (SPEC §15.23). Made-up firms and people only. The first test runs with none stored (the state
// live is in until the team fills it); the rest add a few, and the last removes them.
test.describe.configure({ mode: "serial" });

async function sql(q: string, args: unknown[] = []) {
  const cfg = dbConfig(E2E_DB_ENV);
  const db = new Client({ connectionString: cfg.url, ssl: pgSsl(cfg) });
  await db.connect();
  try {
    return await db.query(q, args);
  } finally {
    await db.end();
  }
}

async function clear() {
  await sql(`delete from "DealBanker"; delete from "DealFirm"; delete from "Banker"; delete from "BankerFirm"; delete from "BankerCheck"`);
  await sql(`delete from "CompanyPerson" where "teamMemberId" = 'e2e-bk-via'`);
  await sql(`delete from "TeamMember" where id = 'e2e-bk-via'`);
}

const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

test.beforeAll(clear);
test.afterAll(clear);

test("with no bankers stored: the view opens empty and Deals is the pipeline as before", async ({ page }) => {
  await page.goto("/");
  const views = page.getByRole("tablist", { name: "Pipeline views" });
  await expect(views.getByRole("tab", { name: "Deals" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("group", { name: "Stages" })).toBeVisible();
  await views.getByRole("tab", { name: "Bankers" }).click();
  await expect(page.getByRole("heading", { name: "No bankers yet" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Stages" })).toBeHidden();
  await expect(page).toHaveURL(/\?view=bankers$/);
  // Reload keeps the view; Deals brings the table back.
  await page.reload();
  await expect(page.getByRole("heading", { name: "No bankers yet" })).toBeVisible();
  await page.getByRole("tablist", { name: "Pipeline views" }).getByRole("tab", { name: "Deals" }).click();
  await expect(page.locator("table.grid")).toBeVisible();
  await expect(page).not.toHaveURL(/view=bankers/);
  // No banker links anywhere, and the AI view filter is untouched by the shared URL key.
  await expect(page.locator(".via-link, .dc-via")).toHaveCount(0);
  await openTab(page, "Rejected");
  await expect(page.locator(".via-link")).toHaveCount(0);
});

test("firm and person pages: counts, deals, people, links from Via and the drawer", async ({ page }) => {
  // A firm with two people; one of them sent a deal while at another firm, then moved.
  await sql(`insert into "BankerFirm"(id, name, "nameKey", domain, email, "updatedAt") values
    ('e2e-bk-f1', 'Made-up Advisory', 'madeup', 'madeup.example', 'desk@madeup.example', now()),
    ('e2e-bk-f2', 'Other Made-up Bank', 'othermadeupbank', null, null, now())`);
  await sql(`insert into "TeamMember"(id, name, "nameKey", "inVia") values ('e2e-bk-via', 'Asha Madeup', 'asha madeup', true)`);
  await sql(`insert into "Banker"(id, name, "nameKey", title, "firmId", email, "teamMemberId", "updatedAt") values
    ('e2e-bk-p1', 'Asha Madeup', 'asha madeup', 'Vice President', 'e2e-bk-f1', 'asha@madeup.example', 'e2e-bk-via', now()),
    ('e2e-bk-p2', 'Ravi Testname', 'ravi testname', 'Associate', 'e2e-bk-f1', null, null, now())`);
  await sql(`insert into "DealFirm"("companyId", "firmId", source) values
    ('e2e-voltaris', 'e2e-bk-f1', 'MANUAL'), ('e2e-harbor', 'e2e-bk-f1', 'MANUAL'), ('e2e-orrin', 'e2e-bk-f1', 'MANUAL'), ('e2e-kestrel', 'e2e-bk-f2', 'MANUAL')`);
  await sql(`insert into "DealBanker"("companyId", "bankerId", "firmId", source) values
    ('e2e-voltaris', 'e2e-bk-p1', 'e2e-bk-f1', 'MANUAL'), ('e2e-harbor', 'e2e-bk-p1', 'e2e-bk-f1', 'MANUAL'), ('e2e-kestrel', 'e2e-bk-p1', 'e2e-bk-f2', 'MANUAL')`);
  await sql(`insert into "CompanyPerson"("companyId", "teamMemberId", role, position) values ('e2e-kestrel', 'e2e-bk-via', 'VIA', 0)`);

  await page.goto("/?view=bankers");
  const card = page.getByRole("button", { name: /Made-up Advisory/ });
  await expect(card).toContainText("2 people");
  await expect(card).toContainText("3 sent");
  await expect(card).toContainText("1 invested");
  await page.getByRole("button", { name: "Invested", exact: true }).click();
  await expect(page).toHaveURL(/bsort=invested/);
  await card.click();

  const firm = page.getByRole("region", { name: "Firm: Made-up Advisory" });
  await expect(firm.getByRole("heading", { name: "Made-up Advisory" })).toBeVisible();
  const kpi = (l: string) => firm.locator(".fd-kpi").filter({ has: page.getByText(l, { exact: true }) }).locator(".fd-kv");
  await expect(kpi("Deals sent")).toHaveText("3");
  await expect(kpi("Passed")).toHaveText("1"); // rejected at Call Pending
  await expect(kpi("Invested")).toHaveText("1");
  await expect(kpi("Reached Internal Discussion")).toHaveText("2"); // Internal Discussion today, and the invested one
  await expect(firm.locator(".bk-deals li").first()).toContainText("Voltaris Grid Systems"); // newest received first
  await expect(firm.locator(".bk-deals li").filter({ hasText: "Harbor Kilns" })).toContainText("Passed");
  await expect(firm.getByText("desk@madeup.example")).toBeVisible();
  await expect(firm.locator(".bk-people li").filter({ hasText: "Asha Madeup" })).toContainText("2 deals");

  // Person page: their deal at the other firm shows where they were then.
  await firm.getByRole("button", { name: "Asha Madeup" }).click();
  const person = page.getByRole("region", { name: "Banker: Asha Madeup" });
  await expect(person.locator(".fd-sub")).toContainText("Vice President");
  await expect(person.locator(".bk-deals li").filter({ hasText: "Kestrel Foods" })).toContainText("at Other Made-up Bank");
  await expect(person.locator(".fd-kpi").first()).toContainText("3");

  // A deal opens its company file; the file's Via line opens the firm.
  await person.getByRole("button", { name: "Kestrel Foods" }).click();
  const drawer = page.locator(".drawer.open");
  await expect(drawer.locator(".dh-name")).toHaveText("Kestrel Foods");
  await drawer.getByRole("button", { name: "Other Made-up Bank" }).click();
  await expect(page.getByRole("region", { name: "Firm: Other Made-up Bank" })).toBeVisible();

  // The Via column: the firm chip and a Via name tied to a banker are links; the cell still edits elsewhere.
  await page.getByRole("tablist", { name: "Pipeline views" }).getByRole("tab", { name: "Deals" }).click();
  const viaCell = page.locator("table.grid tbody tr").filter({ hasText: "Kestrel Foods" }).locator("td.c-via");
  await viaCell.getByRole("button", { name: "Asha Madeup" }).click();
  await expect(page.getByRole("region", { name: "Banker: Asha Madeup" })).toBeVisible();
  await page.getByRole("tablist", { name: "Pipeline views" }).getByRole("tab", { name: "Deals" }).click();
  await page.locator("table.grid tbody tr").filter({ hasText: "Voltaris Grid Systems" }).locator("td.c-via").getByRole("button", { name: "Made-up Advisory" }).click();
  await expect(page.getByRole("region", { name: "Firm: Made-up Advisory" })).toBeVisible();

  // Rejected list too.
  await page.getByRole("tablist", { name: "Pipeline views" }).getByRole("tab", { name: "Deals" }).click();
  await openTab(page, "Rejected");
  await page.locator("table.grid tbody tr").filter({ hasText: "Harbor Kilns" }).locator("td.c-via").getByRole("button", { name: "Made-up Advisory" }).click();
  await expect(page.getByRole("region", { name: "Firm: Made-up Advisory" })).toBeVisible();
});

test("contact: LinkedIn must be a linkedin.com address; notes and phone save", async ({ page }) => {
  await page.goto("/?view=bankers&firm=e2e-bk-f1");
  const firm = page.getByRole("region", { name: "Firm: Made-up Advisory" });
  await firm.getByRole("button", { name: "Edit", exact: true }).click();
  await firm.getByLabel("LinkedIn").fill("https://example.com/not-linkedin");
  await firm.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Use a LinkedIn address");
  await firm.getByLabel("LinkedIn").fill("linkedin.com/company/made-up-advisory");
  await firm.getByLabel("Phone").fill("+91 00000 00000");
  await firm.getByLabel("Notes").fill("Sends defence deals.");
  await firm.getByRole("button", { name: "Save", exact: true }).click();
  await expect(firm.getByRole("link", { name: "Profile" })).toHaveAttribute("href", "https://linkedin.com/company/made-up-advisory");
  await expect(firm.getByText("Sends defence deals.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("region", { name: "Firm: Made-up Advisory" }).getByText("+91 00000 00000")).toBeVisible();
});

test("phone: the list and pages never scroll sideways, and cards link the firm", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?view=bankers");
  await expect(page.getByRole("button", { name: /Made-up Advisory/ })).toBeVisible();
  expect(await noSideScroll(page)).toBe(true);
  await page.goto("/?view=bankers&firm=e2e-bk-f1");
  await expect(page.getByRole("region", { name: "Firm: Made-up Advisory" })).toBeVisible();
  expect(await noSideScroll(page)).toBe(true);
  await page.goto("/?view=bankers&person=e2e-bk-p1");
  await expect(page.getByRole("region", { name: "Banker: Asha Madeup" })).toBeVisible();
  expect(await noSideScroll(page)).toBe(true);
  await page.goto("/");
  const card = page.locator(".dcard").filter({ hasText: "Voltaris Grid Systems" });
  await card.locator(".dc-via").getByRole("button", { name: "Made-up Advisory" }).click();
  await expect(page.getByRole("region", { name: "Firm: Made-up Advisory" })).toBeVisible();
});

test("a firm or person that no longer exists says so", async ({ page }) => {
  await page.goto("/?view=bankers&firm=e2e-gone");
  await expect(page.getByText("That firm is no longer stored")).toBeVisible();
  await page.getByRole("button", { name: "All bankers" }).click();
  await expect(page.getByRole("button", { name: /Made-up Advisory/ })).toBeVisible();
});
