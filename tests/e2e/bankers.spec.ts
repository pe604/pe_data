import { readFileSync } from "node:fs";
import path from "node:path";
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

  // A long firm name stays inside the Via cell (cut with an ellipsis, whole in its title).
  await sql(`update "BankerFirm" set name = 'Made-up Advisory Financial Services Private Limited' where id = 'e2e-bk-f2'`);
  await page.goto("/");
  const longCell = page.locator("table.grid tbody tr").filter({ hasText: "Kestrel Foods" }).locator("td.c-via");
  const longChip = longCell.getByRole("button", { name: /Made-up Advisory Financial Services/ });
  await expect(longChip).toHaveAttribute("title", "Open Made-up Advisory Financial Services Private Limited");
  const [cellBox, chipBox] = [await longCell.boundingBox(), await longChip.boundingBox()];
  expect(chipBox && cellBox && chipBox.x + chipBox.width <= cellBox.x + cellBox.width).toBe(true);
  await sql(`update "BankerFirm" set name = 'Other Made-up Bank' where id = 'e2e-bk-f2'`);

  // Every banker named on the deal shows in Via, inside the cell, and opens their page; one who is also a Via name shows once.
  const many = ["Anil Samplename", "Bina Samplename", "Chitra Venkatanarasimharajuvaripeta Samplename", "Dev Samplename", "Esha Samplename", "Farid Samplename"];
  for (const [i, n] of many.entries()) {
    await sql(`insert into "Banker"(id, name, "nameKey", "firmId", "updatedAt") values ($1, $2, lower($2), 'e2e-bk-f2', now())`, [`e2e-bk-m${i}`, n]);
    await sql(`insert into "DealBanker"("companyId", "bankerId", "firmId", source) values ('e2e-kestrel', $1, 'e2e-bk-f2', 'deck')`, [`e2e-bk-m${i}`]);
  }
  await page.goto("/");
  await expect(longCell.locator(".via-person")).toHaveText(many);
  await expect(longCell.getByRole("button", { name: "Asha Madeup" })).toHaveCount(1);
  const cell = await longCell.boundingBox();
  for (const p of await longCell.locator(".via-person").all()) {
    const b = await p.boundingBox();
    expect(b && cell && b.x >= cell.x && b.x + b.width <= cell.x + cell.width).toBe(true);
    expect(await p.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true); // whole, never cut
  }
  await longCell.getByRole("button", { name: "Bina Samplename" }).click();
  await expect(page.getByRole("region", { name: "Banker: Bina Samplename" })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.locator(".dcard").filter({ hasText: "Kestrel Foods" }).locator(".dc-via")).toContainText("Farid Samplename");
  const last = page.locator(".dcard").filter({ hasText: "Kestrel Foods" }).getByRole("button", { name: "Farid Samplename" });
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
  expect(await noSideScroll(page)).toBe(true);
  await page.setViewportSize({ width: 1280, height: 720 });
  await sql(`delete from "Banker" where id like 'e2e-bk-m%'`);
  await page.goto("/");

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

test("LinkedIn: an icon beside names with a link, and a profile to confirm", async ({ page }) => {
  await sql(`update "Banker" set "linkedinUrl" = 'https://www.linkedin.com/in/ACwAAMadeUp-Asha_1' where id = 'e2e-bk-p1'`);
  await page.goto("/?view=bankers&firm=e2e-bk-f1");
  const firm = page.getByRole("region", { name: "Firm: Made-up Advisory" });
  const icon = firm.getByRole("link", { name: "Asha Madeup on LinkedIn (opens in a new tab)" });
  await expect(icon).toHaveAttribute("href", "https://www.linkedin.com/in/ACwAAMadeUp-Asha_1");
  await expect(icon).toHaveAttribute("target", "_blank");
  await expect(icon).toHaveAttribute("rel", "noopener noreferrer");
  await expect(firm.getByRole("link", { name: /Ravi Testname on LinkedIn/ })).toHaveCount(0);
  // The click opens a new tab and leaves the page where it was (answered here: tests never reach LinkedIn).
  await page.context().route(/linkedin\.com/, (r) => r.fulfill({ status: 200, contentType: "text/plain", body: "profile" }));
  const [tab] = await Promise.all([page.context().waitForEvent("page"), icon.click()]);
  expect(tab.url()).toContain("linkedin.com/in/ACwAAMadeUp-Asha_1");
  await tab.close();
  await expect(page).toHaveURL(/firm=e2e-bk-f1/);
  await firm.getByRole("button", { name: "Asha Madeup" }).click();
  await expect(page.getByRole("region", { name: "Banker: Asha Madeup" }).getByRole("heading", { level: 1 }).getByRole("link", { name: /on LinkedIn/ })).toBeVisible();

  // A profile to confirm for a stored person: Add stores it (with a fixed name); Wrong profile stores nothing.
  await sql(`insert into "BankerCheck"(id, key, "bankerId", "linkedinUrl", name, title, email, "firmName", reason) values
    ('e2e-bk-l1', 'linkedin:e2e-bk-p2:a', 'e2e-bk-p2', 'https://www.linkedin.com/in/ravi-testname-full', 'Ravi Testname', 'Associate', null, 'Made-up Advisory', 'only first name known'),
    ('e2e-bk-l2', 'linkedin:e2e-bk-p1:b', 'e2e-bk-p1', 'https://www.linkedin.com/in/someone-else', 'Asha Madeup', null, 'asha@madeup.example', 'Made-up Advisory', 'two profiles came up')`);
  await page.goto("/?view=bankers");
  const box = page.locator(".bk-check-box");
  await box.getByRole("button", { name: /To confirm/ }).click();
  const r1 = box.locator(".bk-check").filter({ hasText: "LinkedIn for Ravi Testname" });
  await expect(r1).toContainText("only first name known");
  await expect(r1.getByRole("link", { name: "Open candidate profile" })).toHaveAttribute("href", "https://www.linkedin.com/in/ravi-testname-full");
  await r1.getByLabel("Name").fill("Ravi K Testname");
  await r1.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("LinkedIn added.");
  await box.locator(".bk-check").filter({ hasText: "LinkedIn for Asha Madeup" }).getByRole("button", { name: "Wrong profile" }).click();
  await expect(page.getByRole("status")).toContainText("Closed: wrong profile.");
  await expect(box).toHaveCount(0);
  const b = (await sql(`select name, "linkedinUrl" from "Banker" where id in ('e2e-bk-p1','e2e-bk-p2') order by id`)).rows;
  expect(b).toEqual([
    { name: "Asha Madeup", linkedinUrl: "https://www.linkedin.com/in/ACwAAMadeUp-Asha_1" },
    { name: "Ravi K Testname", linkedinUrl: "https://www.linkedin.com/in/ravi-testname-full" },
  ]);

  // On a phone: the icon sits beside the name, nothing scrolls sideways.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?view=bankers&firm=e2e-bk-f1");
  await expect(page.getByRole("link", { name: "Ravi K Testname on LinkedIn (opens in a new tab)" })).toBeVisible();
  expect(await noSideScroll(page)).toBe(true);
  await page.goto("/?view=bankers&person=e2e-bk-p2");
  await expect(page.getByRole("heading", { level: 1 }).getByRole("link", { name: /on LinkedIn/ })).toBeVisible();
  expect(await noSideScroll(page)).toBe(true);
  await sql(`update "Banker" set name = 'Ravi Testname', "nameKey" = 'ravi testname', "linkedinUrl" = null where id = 'e2e-bk-p2'`);
  await sql(`update "Banker" set "linkedinUrl" = null where id = 'e2e-bk-p1'`);
});

test("a new deck: known and certain bankers are linked at once, an unsure one waits in To confirm", async ({ page }) => {
  // The made-up deck names two people at one firm; one of them is already stored (by email).
  await sql(`insert into "Banker"(id, name, "nameKey", "firmId", email, "updatedAt") values
    ('e2e-bk-p3', 'Kabir Examplar', 'kabir examplar', 'e2e-bk-f2', 'kexamplar@testbank.example', now())`);
  const upload = async () => {
    const r = await page.request.post("/api/files", {
      multipart: {
        kind: "DECK",
        companyId: "e2e-orrin",
        file: { name: "made-up-deck.pdf", mimeType: "application/pdf", buffer: readFileSync(path.join(__dirname, "../fixtures/banker-deck.pdf")) },
      },
    });
    expect(r.ok()).toBe(true);
    return ((await r.json()) as { file: { id: string } }).file.id;
  };
  const fileId = await upload();
  // Read after the response, without AI.
  await expect
    .poll(async () => (await sql(`select b.name from "DealBanker" d join "Banker" b on b.id = d."bankerId" where d."companyId" = 'e2e-orrin' order by b.name`)).rows.map((r) => r.name))
    .toEqual(["Kabir Examplar", "Meera Testname"]);
  // The new one's firm is printed as an adviser and the name matches the email: stored and in Via without asking.
  expect((await sql(`select 1 from "BankerCheck" where "companyId" = 'e2e-orrin'`)).rowCount).toBe(0);
  // The same deck again adds nothing new.
  await upload();
  await page.waitForTimeout(1500);
  expect((await sql(`select count(*)::int n from "DealBanker" where "companyId" = 'e2e-orrin'`)).rows[0].n).toBe(2);
  expect((await sql(`select count(*)::int n from "Banker" where email like '%@testbank.example'`)).rows[0].n).toBe(2);

  // Put back to unconfirmed, as an unsure read leaves it.
  await sql(`delete from "Banker" where email = 'meera.testname@testbank.example'`);
  await sql(`delete from "BankerFirm" where domain = 'testbank.example'`);
  await sql(`insert into "BankerCheck"(id, key, "companyId", "fileId", page, name, title, email, "firmName", reason) values
    ('e2e-bk-c1', 'e2e-orrin:meera.testname@testbank.example', 'e2e-orrin', $1, 2, 'Meera Testname', 'Director', 'meera.testname@testbank.example', 'Testbank', 'firm name made from the email domain')`, [fileId]);
  expect((await sql(`select 1 from "DealBanker" where "companyId" = 'e2e-orrin' and "bankerId" = 'e2e-bk-p3' and "fileId" = $1`, [fileId])).rowCount).toBe(1);

  await page.goto("/?view=bankers");
  const box = page.locator(".bk-check-box");
  // Below the firm cards, closed until opened.
  await expect(box.getByRole("button", { name: /To confirm/ })).toHaveAttribute("aria-expanded", "false");
  await expect(box.locator(".bk-check")).toHaveCount(0);
  await expect(box.getByRole("heading", { name: /To confirm/ })).toContainText("1");
  await expect(page.locator(".bk > *").last()).toHaveClass(/bk-check-box/);
  await box.getByRole("button", { name: /To confirm/ }).click();
  const row = box.locator(".bk-check").first();
  await expect(row).toContainText("Orrin Looms");
  await expect(row).toContainText("meera.testname@testbank.example");
  await expect(row.getByLabel("Name")).toHaveValue("Meera Testname");
  await expect(row.getByLabel("Title")).toHaveValue("Director");
  await row.getByLabel("Firm").fill("Testbank Advisory");
  await row.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Banker added.");
  await expect(box).toHaveCount(0);
  const card = page.getByRole("button", { name: /Testbank Advisory/ });
  await expect(card).toContainText("1 person");
  await expect(card).toContainText("1 sent");
  await card.click();
  await expect(page.getByRole("region", { name: "Firm: Testbank Advisory" }).locator(".bk-deals")).toContainText("Orrin Looms");

  // Not a banker: closed, nothing stored. On a phone the box never scrolls sideways.
  await sql(`insert into "BankerCheck"(id, key, "companyId", page, name, email, "firmName", reason) values
    ('e2e-bk-c2', 'e2e-orrin:someone@elsewhere.example', 'e2e-orrin', 3, 'Some Onename', 'someone@elsewhere.example', 'Elsewhere', 'name not matched to the email')`);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?view=bankers");
  await box.getByRole("button", { name: /To confirm/ }).click();
  await expect(box.locator(".bk-check")).toContainText("name not matched to the email");
  expect(await noSideScroll(page)).toBe(true);
  await box.getByRole("button", { name: "Not a banker" }).click();
  await expect(page.getByRole("status")).toContainText("Marked as not a banker.");
  await expect(box).toHaveCount(0);
  expect((await sql(`select status from "BankerCheck" where id = 'e2e-bk-c2'`)).rows[0].status).toBe("DISMISSED");
  expect((await sql(`select 1 from "BankerFirm" where name = 'Elsewhere'`)).rowCount).toBe(0);
  await sql(`delete from "File" where "companyId" = 'e2e-orrin' and "originalName" = 'made-up-deck.pdf'`);
});
