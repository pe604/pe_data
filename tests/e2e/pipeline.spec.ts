import { expect, test } from "@playwright/test";
import path from "node:path";
import { addByName, openCompany, openTab, row, toTop, uniq } from "./helpers";
import { e2eSlot } from "./slot";
import { addDays, todayISO } from "../../src/lib/domain/dates";
import { lastEndedQuarter, quarterLabel, shiftQuarter } from "../../src/lib/domain/quarters";
import ExcelJS from "exceljs";

test("add a company with a deck, review, and it appears in Pipeline", async ({ page }) => {
  const name = uniq("Deckco");
  await page.goto("/");
  await page.getByRole("button", { name: "Add company" }).first().click();
  const dlg = page.getByRole("dialog");
  await dlg.locator('input[type="file"]').setInputFiles(path.join(__dirname, "../fixtures/sample-deck.pdf"));
  // Without an AI key the review step opens after the upload; with one, skip the summary.
  const skip = dlg.getByRole("button", { name: "Skip summary and fill in by hand" });
  const review = dlg.getByRole("heading", { name: "Review and add" });
  await expect(skip.and(page.locator(":enabled")).or(review)).toBeVisible();
  if (await skip.isVisible()) await skip.click();
  await expect(review).toBeVisible();
  await dlg.locator("input.inp").first().fill(name);
  await dlg.getByRole("button", { name: "Add to pipeline" }).click();
  const r = row(page, name);
  await expect(r).toBeVisible();
  await expect(r).toContainText("1 file");
  await expect(r.locator(".stage-sel")).toHaveValue("NOT_ASSIGNED");
});

test("change stage and priority inline, and History records it", async ({ page }) => {
  const name = uniq("Inline");
  await page.goto("/");
  await addByName(page, name);
  const r = row(page, name);
  // The cells update optimistically, so wait for each save to finish before reloading.
  const saved = () => page.waitForResponse((res) => res.request().method() === "POST" && res.url().endsWith("/"));
  await Promise.all([saved(), r.locator(".stage-sel").selectOption("SCUTTLEBUTT")]);
  await Promise.all([saved(), r.locator(".pri-sel").selectOption("2")]);
  await expect(r.locator(".pri-sel")).toHaveClass(/p2/);
  await page.reload();
  await expect(row(page, name).locator(".stage-sel")).toHaveValue("SCUTTLEBUTT");
  await openCompany(page, name);
  await page.getByRole("tab", { name: "History" }).click();
  await expect(page.locator(".hist")).toContainText("changed Stage from Not Assigned to Scuttlebutt");
  await expect(page.locator(".hist")).toContainText("changed Priority from empty to P2");
});

test("assigning PE moves Not Assigned to Call Pending, and new names can be added", async ({ page }) => {
  const name = uniq("Assign");
  const person = uniq("Newperson").replace(/\s/g, "");
  await page.goto("/");
  await addByName(page, name);
  const r = row(page, name);
  // The popover closes on a page scroll; centre the row first so its suggestions open without one.
  await r.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await r.locator("td.c-pe").click();
  const pop = page.locator(".pop");
  const input = pop.getByRole("textbox", { name: "Assigned PE" });
  await input.fill("keyurr");
  await input.press("Enter");
  await input.fill(person.toLowerCase());
  await pop.getByRole("option", { name: new RegExp(`Add .* as a new team member`) }).click();
  await pop.getByRole("button", { name: "Done" }).click();
  await expect(r.locator("td.c-pe")).toContainText("Keyur");
  await expect(r.locator("td.c-pe")).toContainText(person.charAt(0).toUpperCase() + person.slice(1).toLowerCase());
  await expect(r.locator(".stage-sel")).toHaveValue("CALL_PENDING");
});

test("under the Not Assigned filter, assigning PE keeps the row until the filter changes, so Research can be assigned", async ({ page }) => {
  const name = uniq("Keeprow");
  await page.goto("/");
  await addByName(page, name);
  await page.goto("/?stage=NOT_ASSIGNED");
  const r = row(page, name);
  await r.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await r.locator("td.c-pe").click();
  const pop = page.locator(".pop");
  const input = pop.getByRole("textbox", { name: "Assigned PE" });
  await input.fill("keyurr");
  await input.press("Enter");
  await pop.getByRole("button", { name: "Done" }).click();
  // Moved to Call Pending, still here, marked.
  await expect(r.locator(".stage-sel")).toHaveValue("CALL_PENDING");
  await expect(r.locator(".kept-note")).toHaveText("No longer matches the filter");
  // Research can still be assigned on the same row.
  await r.locator("td.c-re").click();
  const rin = page.locator(".pop").getByRole("textbox", { name: "Assigned Research" });
  const person = uniq("Keepres").replace(/\s/g, "");
  await rin.fill(person.toLowerCase());
  await page.locator(".pop").getByRole("option", { name: /Add .* as a new team member/ }).click();
  await page.locator(".pop").getByRole("button", { name: "Done" }).click();
  await expect(r.locator("td.c-re")).toContainText(person.charAt(0).toUpperCase() + person.slice(1).toLowerCase());
  // A new filter drops it.
  await page.locator(".strip-stages .seg", { hasText: "Internal Discussion" }).first().click();
  await page.locator(".strip-stages .seg", { hasText: "Not Assigned" }).first().click();
  await expect(row(page, name)).toHaveCount(0);
});

test("picking a person shows all their deals, whatever stage was selected", async ({ page }) => {
  const one = uniq("Personone");
  const two = uniq("Persontwo");
  const person = uniq("Pickme").replace(/\s/g, "");
  const shown = person.charAt(0).toUpperCase() + person.slice(1).toLowerCase();
  await page.goto("/");
  for (const name of [one, two]) {
    await addByName(page, name);
    const r = row(page, name);
    await r.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await r.locator("td.c-pe").click();
    const input = page.locator(".pop").getByRole("textbox", { name: "Assigned PE" });
    await input.fill(person.toLowerCase());
    const add = page.locator(".pop").getByRole("option", { name: /Add .* as a new team member/ });
    if (await add.count()) await add.click();
    else await input.press("Enter");
    await page.locator(".pop").getByRole("button", { name: "Done" }).click();
    await expect(r.locator("td.c-pe")).toContainText(shown);
  }
  // Both are Call Pending now. With Not Assigned selected, picking the person still shows both.
  await page.goto("/?stage=NOT_ASSIGNED");
  const card = page.locator(".strip.pe .seg", { hasText: shown });
  await expect(card).toContainText("2");
  await card.click();
  await expect(row(page, one)).toBeVisible();
  await expect(row(page, two)).toBeVisible();
  await expect(page).not.toHaveURL(/stage=/);
});

test("an old page asks for a reload as soon as a newer version is live, before anything fails", async ({ page }) => {
  await page.goto("/");
  // The real server answers with this page's own build: no bar.
  const own = await page.evaluate(async () => (await (await fetch("/api/version")).json()) as { build: string });
  expect(own.build).toBeTruthy();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForTimeout(300);
  await expect(page.locator(".app-updated")).toHaveCount(0);
  // Then a newer build goes live: coming back to the tab shows the bar.
  await page.route("**/api/version", (route) => route.fulfill({ json: { build: "newer-build" } }));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const bar = page.locator(".app-updated");
  await expect(bar).toContainText("A newer version of PE Desk is live. Please reload to use it.");
  await expect(bar.getByRole("button", { name: "Reload" })).toBeVisible();
});

test("a save on a page a deploy left behind says to reload, not to check the connection", async ({ page }) => {
  const name = uniq("Deployed");
  await page.goto("/");
  await addByName(page, name);
  const r = row(page, name);
  await r.evaluate((el) => el.scrollIntoView({ block: "center" }));
  // The server answers every action as a new build would: it no longer knows this page's actions.
  await page.route("**/*", (route) =>
    route.request().method() === "POST" && route.request().headers()["next-action"]
      ? route.fulfill({ status: 404, headers: { "x-nextjs-action-not-found": "1" }, body: "" })
      : route.fallback(),
  );
  await r.locator("td.c-pe").click();
  const pop = page.locator(".pop");
  const input = pop.getByRole("textbox", { name: "Assigned PE" });
  await input.fill("keyurr");
  await input.press("Enter");
  await pop.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText("PE Desk was updated. Reload the page, then make that change again.")).toBeVisible();
  await expect(page.getByText("Check your connection")).toHaveCount(0);
  await expect(page.locator(".app-updated").getByRole("button", { name: "Reload" })).toBeVisible();
  await expect(r.locator("td.c-pe")).not.toContainText("Keyur");
});

test("a new PE name joins the PE team bar; PE and Research suggest separate names; Via suggests PE names", async ({ page }) => {
  const name = uniq("Lists");
  const person = "Pe" + uniq("x").replace(/\W/g, "").toLowerCase();
  const display = person.charAt(0).toUpperCase() + person.slice(1);
  await page.goto("/");
  await addByName(page, name);
  const r = row(page, name);
  const pop = page.locator(".pop");
  const bar = page.getByRole("group", { name: "PE team" });

  await r.locator("td.c-pe").click();
  let input = pop.getByRole("textbox", { name: "Assigned PE" });
  await input.fill(person);
  await pop.getByRole("option", { name: /as a new team member/ }).click();
  await pop.getByRole("button", { name: "Done" }).click();
  await toTop(page);
  await expect(bar).toContainText(display);
  await page.reload();
  await expect(page.getByRole("group", { name: "PE team" })).toContainText(display);

  // Research: no PE names, only Research names.
  await row(page, name).locator("td.c-re").click();
  input = pop.getByRole("textbox", { name: "Assigned Research" });
  await input.fill("Ke");
  await expect(pop.getByRole("option", { name: "Keyur", exact: true })).toHaveCount(0);
  await input.fill("Ri");
  await expect(pop.getByRole("option", { name: "Riya", exact: true })).toBeVisible();
  await input.fill("");
  await pop.getByRole("button", { name: "Done" }).click();
  await expect(pop).toHaveCount(0);

  // PE: no Research names. Via: PE names are suggested.
  await row(page, name).locator("td.c-pe").click();
  input = pop.getByRole("textbox", { name: "Assigned PE" });
  await input.fill("Ri");
  await expect(pop.getByRole("option", { name: "Riya", exact: true })).toHaveCount(0);
  await input.fill("");
  await pop.getByRole("button", { name: "Done" }).click();
  await expect(pop).toHaveCount(0);
  // The Via column needs a scroll; popovers close on scroll, so let it settle before clicking.
  const via = row(page, name).locator("td.c-via");
  await via.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await via.click();
  await pop.getByRole("textbox", { name: "Via" }).fill("Ke");
  await expect(pop.getByRole("option", { name: "Keyur", exact: true })).toBeVisible();
});

test("reject with a reason, days freeze, then restore", async ({ page }) => {
  const name = uniq("Rejectco");
  await page.goto("/");
  await addByName(page, name);
  await openCompany(page, name);
  await page.getByRole("button", { name: "Reject", exact: true }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByRole("button", { name: "Reject company" })).toBeDisabled();
  await dlg.getByLabel("Reason for rejecting").fill("Too early for us");
  await dlg.getByRole("button", { name: "Reject company" }).click();
  await expect(page.locator(".reject-note")).toContainText("Too early for us");
  await expect(page.locator(".reject-note")).toContainText("by Asha Testwala"); // the signed-in person
  await page.keyboard.press("Escape");
  await openTab(page, "Rejected");
  const r = row(page, name);
  await expect(r).toContainText("Too early for us");
  await expect(r).toContainText("by Asha Testwala");
  await expect(r.locator(".days")).toHaveClass(/frozen/);
  await openCompany(page, name);
  await page.getByRole("button", { name: "Restore to pipeline" }).click();
  await expect(page.locator(".badge.pipeline")).toBeVisible();
  await page.keyboard.press("Escape");
  await openTab(page, "Pipeline");
  await expect(row(page, name)).toBeVisible();
});

test("change the date received from the drawer; it shows in the table and History", async ({ page }) => {
  const name = uniq("Dateco");
  await page.goto("/");
  await addByName(page, name);
  await openCompany(page, name);
  await page.getByRole("button", { name: /^Received / }).click();
  await page.locator('input[type="date"]').fill("2026-01-15");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "Received 15 Jan 2026" })).toBeVisible();
  await page.getByRole("tab", { name: "History" }).click();
  await expect(page.locator(".drawer.open")).toContainText("Jan 2026");
  await page.keyboard.press("Escape");
  await expect(row(page, name).locator("td.c-date")).toContainText("15 Jan 2026");
});

test("delete a company permanently, with a reason", async ({ page }) => {
  const name = uniq("Deleteco");
  await page.goto("/");
  await addByName(page, name);
  await openCompany(page, name);
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByRole("button", { name: "Delete permanently" })).toBeDisabled();
  await dlg.getByLabel("Reason for deleting").fill("Duplicate entry");
  await dlg.getByRole("button", { name: "Delete permanently" }).click();
  await expect(page.getByRole("status")).toContainText(`${name} was deleted.`);
  await expect(row(page, name)).toHaveCount(0);
  await page.reload();
  await expect(page.locator("table.grid")).toBeVisible();
  await expect(row(page, name)).toHaveCount(0);
});

test("invest, then undo", async ({ page }) => {
  const name = uniq("Investco");
  await page.goto("/");
  await addByName(page, name);
  await openCompany(page, name);
  await page.getByRole("button", { name: "Invest", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("moved to Invested");
  await expect(page.locator(".badge.invested")).toBeVisible();
  await page.getByRole("status").getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".badge.pipeline")).toBeVisible();
});

test("move a pipeline deal to IPO, then restore it", async ({ page }) => {
  const name = uniq("Listco");
  await page.goto("/");
  await addByName(page, name);
  await openCompany(page, name);
  await page.getByRole("button", { name: "Move to IPO" }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel("Listed on").fill("2099-01-01");
  await expect(dlg.getByRole("button", { name: "Move to IPO" })).toBeDisabled();
  await dlg.getByLabel("Listed on").fill("2026-03-02");
  await dlg.getByRole("button", { name: "Move to IPO" }).click();
  await expect(page.getByRole("status")).toContainText("moved to IPO");
  await expect(page.locator(".drawer .badge.ipo")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(row(page, name)).toHaveCount(0);
  await openTab(page, "IPO");
  await expect(row(page, name)).toContainText("Not held");
  await expect(row(page, name)).toContainText("2 Mar 2026");
  await row(page, name).locator(".co-name").click();
  await page.getByRole("button", { name: "Restore to pipeline" }).click();
  await expect(page.locator(".drawer .badge.pipeline")).toBeVisible();
  await page.getByRole("tab", { name: "History" }).click();
  await expect(page.locator(".hist")).toContainText("Listing date");
});

test("a company we hold moves to IPO, stays held with its rounds, and comes back", async ({ page }) => {
  const a = uniq("Heldco");
  await page.goto("/");
  await openTab(page, "Invested");
  await page.getByRole("button", { name: "Add company" }).first().click();
  const add = page.getByRole("dialog");
  await add.getByText("Add several portfolio companies at once").click();
  await add.locator("textarea").fill(a);
  await add.locator("details").getByRole("button", { name: "Add to Invested" }).click();
  await row(page, a).locator("td.c-amt").first().click();
  const drawer = page.locator(".drawer.open");
  const form = drawer.getByRole("form", { name: "Add round" });
  await form.getByLabel("Fund").selectOption("Hedgehogs");
  await form.getByLabel("Date").fill("2024-06-10");
  await form.getByLabel("Amount invested (₹ Cr)").fill("7");
  await form.getByRole("button", { name: "Add round" }).click();
  await expect(drawer.locator(".inv-sum")).toContainText("₹ 7 Cr");
  await page.keyboard.press("Escape");
  const total = await page.locator(".pf-line .pf-total").innerText();

  await row(page, a).locator(".co-name").click();
  await drawer.getByRole("button", { name: "Move to IPO" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Move to IPO" }).click();
  await expect(page.getByRole("status")).toContainText("moved to IPO");
  await expect(drawer.getByRole("tab", { name: /Overview/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(row(page, a)).toHaveCount(0);
  await expect(page.locator(".pf-line .pf-total")).toHaveText(total);
  await expect(page.locator(".pf-line")).toContainText("1 of them listed");

  await page.reload();
  // IPO is inside Invested, not a tab of its own
  await expect(page.getByRole("tablist", { name: "Lists" }).getByRole("tab", { name: /^IPO/ })).toHaveCount(0);
  await openTab(page, "IPO");
  await expect(page.getByRole("tablist", { name: "Lists" }).getByRole("tab", { name: /^Invested/ })).toHaveAttribute("aria-selected", "true");
  const views = page.getByRole("tablist", { name: "Invested views" });
  await expect(views.getByRole("tab", { name: "IPO", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(views.getByRole("tab", { name: "Portfolio", exact: true })).toHaveAttribute("aria-selected", "false");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".pnav-item", { hasText: "Portfolio" })).toHaveAttribute("aria-current", "page");
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(row(page, a)).toContainText("₹ 7 Cr");
  await expect(row(page, a)).toContainText("Held");
  await row(page, a).locator(".co-name").click();
  await drawer.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Move back to Invested" }).click();
  await expect(page.locator(".drawer .badge.invested")).toBeVisible();
  await page.keyboard.press("Escape");
  await openTab(page, "Invested");
  await expect(row(page, a)).toContainText("₹ 7 Cr");

  // Later tests check the total invested, so this one leaves nothing behind.
  await row(page, a).locator(".co-name").click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await page.getByRole("dialog").getByLabel("Reason for deleting").fill("Test");
  await page.getByRole("dialog").getByRole("button", { name: "Delete permanently" }).click();
  await expect(page.getByRole("status")).toContainText("was deleted");
});

test("bulk add to Invested skips duplicates", async ({ page }) => {
  const a = uniq("Bulkone");
  await page.goto("/");
  await openTab(page, "Invested");
  await page.getByRole("button", { name: "Add company" }).first().click();
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByRole("button", { name: "Add to Invested" }).first()).toHaveAttribute("aria-pressed", "true");
  await dlg.getByText("Add several portfolio companies at once").click();
  await dlg.locator("textarea").fill(`1. ${a}\n- Mokobara Pvt Ltd\n`);
  await dlg.locator("details").getByRole("button", { name: "Add to Invested" }).click();
  await expect(page.getByRole("status")).toContainText("Added 1 to Invested. Skipped 1 already on the dashboard: Mokobara");
  await expect(row(page, a)).toBeVisible();
});

test("Invested tab: rounds with fund give total invested with a Hedgehogs / Sambhav split", async ({ page }) => {
  const a = uniq("Portco");
  await page.goto("/");
  await openTab(page, "Invested");
  const head = page.locator("table.grid thead");
  await expect(head.getByRole("columnheader", { name: /^Invested/ })).toHaveCount(1);
  for (const h of ["Priority", "Stage at exit", "Via", "Current value", "MOIC"]) {
    await expect(head.getByRole("columnheader", { name: new RegExp(`^${h}`) })).toHaveCount(0);
  }
  await expect(page.locator(".pf-line")).not.toContainText("MOIC");

  await page.getByRole("button", { name: "Add company" }).first().click();
  const dlg = page.getByRole("dialog");
  await dlg.getByText("Add several portfolio companies at once").click();
  await dlg.locator("textarea").fill(a);
  await dlg.locator("details").getByRole("button", { name: "Add to Invested" }).click();
  await expect(row(page, a)).toContainText("Add rounds");

  await row(page, a).locator("td.c-amt").first().click();
  const drawer = page.locator(".drawer.open");
  await expect(drawer.getByRole("tab", { name: /Overview/ })).toHaveAttribute("aria-selected", "true");
  await expect(drawer.getByRole("heading", { name: "Valuation" })).toHaveCount(0);

  // Round 1: fund is required; stake suggested from amount and pre-money.
  let form = drawer.getByRole("form", { name: "Add round" });
  await form.getByLabel("Date").fill("2024-06-10");
  await form.getByLabel("Round", { exact: true }).fill("Seed");
  await form.getByLabel("Amount invested (₹ Cr)").fill("10");
  await form.getByLabel("Pre-money (₹ Cr)").fill("190");
  await form.getByLabel("Round size (₹ Cr)").fill("10");
  await expect(form.getByRole("button", { name: "Add round" })).toBeDisabled();
  await form.getByLabel("Fund").selectOption("Hedgehogs");
  await expect(form.locator(".implied-stake")).toContainText("Implied 5% (amount ÷ post-money)");
  await form.locator(".implied-stake").getByRole("button", { name: "Use it" }).click();
  await form.getByRole("button", { name: "Add round" }).click();
  await expect(page.getByRole("status")).toContainText("Round added.");

  // Round 2 from the other fund.
  await drawer.getByRole("button", { name: "Add round", exact: true }).click();
  form = drawer.getByRole("form", { name: "Add round" });
  await form.getByLabel("Fund").selectOption("Sambhav");
  await form.getByLabel("Date").fill("2025-11-02");
  await form.getByLabel("Amount invested (₹ Cr)").fill("5");
  await form.getByRole("button", { name: "Add round" }).click();
  await expect(drawer.locator(".inv-sum")).toContainText("₹ 15 Cr");
  await expect(drawer.locator(".inv-sum")).toContainText("Hedgehogs ₹ 10 Cr · Sambhav ₹ 5 Cr");

  await drawer.getByRole("tab", { name: /Files/ }).click();
  await expect(page.locator(".hist")).toContainText("added investment Seed (Hedgehogs): ₹ 10 Cr on 10 Jun 2024");
  await page.keyboard.press("Escape");

  const r = row(page, a);
  await expect(r.locator("td.c-amt")).toContainText("₹ 15 Cr");
  await expect(r.locator("td.c-amt")).toContainText("Hedgehogs ₹ 10 Cr · Sambhav ₹ 5 Cr");
  await expect(page.locator(".pf-line")).toContainText("Hedgehogs");
  // ₹ 15 Cr here plus the seeded Orrin Looms round (₹ 3 Cr, Hedgehogs; auth.setup.ts).
  await expect(page.locator("tfoot .total-row")).toContainText("₹ 18 Cr");

  // Removing a round updates the totals.
  await r.locator("td.c-amt").first().click();
  await drawer.getByRole("row", { name: /2 Nov 2025/ }).getByRole("button", { name: "Remove" }).click();
  await drawer.getByRole("button", { name: "Confirm remove" }).click();
  await expect(drawer.locator(".inv-sum")).toContainText("₹ 10 Cr");
  await expect(drawer.locator(".inv-sum")).not.toContainText("Sambhav");
});
test("rounds: a primary with post-money filled, a secondary with valuation, type not confirmed, export", async ({ page }) => {
  const a = uniq("Roundco");
  await page.goto("/");
  await openTab(page, "Invested");
  await page.getByRole("button", { name: "Add company" }).first().click();
  const dlg = page.getByRole("dialog");
  await dlg.getByText("Add several portfolio companies at once").click();
  await dlg.locator("textarea").fill(a);
  await dlg.locator("details").getByRole("button", { name: "Add to Invested" }).click();
  await row(page, a).locator("td.c-amt").first().click();
  const drawer = page.locator(".drawer.open");

  // Primary: type toggle first; post-money fills from pre-money + round size and can be overridden.
  let form = drawer.getByRole("form", { name: "Add round" });
  await expect(form.getByRole("button", { name: "Primary" })).toHaveAttribute("aria-pressed", "true");
  await expect(form.getByLabel("Valuation (₹ Cr)")).toHaveCount(0);
  await form.getByLabel("Fund").selectOption("Hedgehogs");
  await form.getByLabel("Date").fill("2024-06-10");
  await form.getByLabel("Round", { exact: true }).fill("Series A");
  await form.getByLabel("Amount invested (₹ Cr)").fill("10");
  await form.getByLabel("Pre-money (₹ Cr)").fill("90");
  await form.getByLabel("Round size (₹ Cr)").fill("10");
  await expect(form.getByLabel("Post-money (₹ Cr)")).toHaveAttribute("placeholder", "100");
  await expect(form).toContainText("Filled as pre-money + round size");
  await expect(form.locator(".implied-stake")).toContainText("Implied 10% (amount ÷ post-money)");
  await form.getByLabel("Post-money (₹ Cr)").fill("105");
  await expect(form).toContainText("Post-money differs from pre-money + round size (100) by more than 1%.");
  await form.getByLabel("Post-money (₹ Cr)").fill("");
  await form.getByLabel("Stake bought (%)").fill("12");
  await expect(form).toContainText("Stake differs from the implied 10% by more than 0.5 points.");
  await form.locator(".implied-stake").getByRole("button", { name: "Use it" }).click();
  await expect(form.locator(".hint.warn")).toHaveCount(0);
  await form.getByRole("button", { name: "Add round" }).click();
  await expect(page.getByRole("status")).toContainText("Round added.");

  // Secondary: valuation only; implied stake = amount ÷ valuation.
  await drawer.getByRole("button", { name: "Add round", exact: true }).click();
  form = drawer.getByRole("form", { name: "Add round" });
  await form.getByRole("button", { name: "Secondary" }).click();
  await expect(form.getByLabel("Pre-money (₹ Cr)")).toHaveCount(0);
  await expect(form.getByLabel("Round size (₹ Cr)")).toHaveCount(0);
  await form.getByLabel("Fund").selectOption("Sambhav");
  await form.getByLabel("Date").fill("2025-03-01");
  await form.getByLabel("Amount invested (₹ Cr)").fill("5");
  await expect(form.getByRole("button", { name: "Add round" })).toBeDisabled();
  await form.getByLabel("Valuation (₹ Cr)").fill("250");
  await expect(form.locator(".implied-stake")).toContainText("Implied 2% (amount ÷ valuation)");
  await form.getByRole("button", { name: "Add round" }).click();
  await expect(page.getByRole("status")).toContainText("Round added.");

  // Table: the field order, a Secondary chip, "–" for empty cells; totals count both; latest valuation is the newer secondary.
  const table = drawer.locator(".inv-table");
  const heads = await table.locator("thead th").allTextContents();
  expect(heads.slice(0, 11)).toEqual(["Date", "Fund", "Round", "Type", "Instrument", "Amount", "Pre-money", "Post-money", "Round size", "Valuation", "Stake"]);
  const prim = table.getByRole("row", { name: /10 Jun 2024/ });
  await expect(prim.locator("td").nth(7)).toHaveText("₹ 100 Cr");
  await expect(prim.locator("td").nth(9)).toHaveText("–");
  const sec = table.getByRole("row", { name: /1 Mar 2025/ });
  await expect(sec.locator(".tag")).toHaveText("Secondary");
  await expect(sec.locator("td").nth(6)).toHaveText("–");
  await expect(sec.locator("td").nth(9)).toHaveText("₹ 250 Cr");
  await expect(table).not.toContainText("Type not confirmed");
  await expect(drawer.locator(".inv-sum")).toContainText("₹ 15 Cr");
  await expect(drawer.locator(".inv-sum")).toContainText("Primary ₹ 10 Cr · Secondary ₹ 5 Cr");
  await expect(drawer.locator(".inv-sum")).toContainText("Latest valuation ₹ 250 Cr (secondary, 1 Mar 2025)");
  await page.keyboard.press("Escape");
  await expect(page.locator(".pf-line")).toContainText("Secondary");

  // "N rounds to confirm" (the seeded older round) filters to those companies, in the URL.
  const confirm = page.locator(".pf-confirm");
  await expect(confirm).toHaveText("1 round to confirm");
  await confirm.click();
  await expect(page).toHaveURL(/confirm=1/);
  await expect(row(page, "Orrin Looms")).toHaveCount(1);
  await expect(row(page, a)).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".pf-confirm")).toHaveAttribute("aria-pressed", "true");
  await row(page, "Orrin Looms").locator("td.c-amt").first().click();
  await expect(drawer.locator(".inv-table")).toContainText("Type not confirmed");
  // Saving the round from the form confirms its type.
  await drawer.locator(".inv-table").getByRole("button", { name: "Edit" }).click();
  await drawer.getByRole("form", { name: "Edit round" }).getByRole("button", { name: "Save round" }).click();
  await expect(page.getByRole("status")).toContainText("Round updated.");
  await expect(drawer.locator(".inv-table")).not.toContainText("Type not confirmed");
  await page.keyboard.press("Escape");
  await expect(page.locator(".pf-confirm")).toHaveText("0 rounds to confirm");
  await page.locator(".pf-confirm").click();
  await expect(page.locator(".pf-confirm")).toHaveCount(0);

  // Excel: a Rounds sheet with the same columns plus "Type confirmed".
  const res = await page.request.get("/api/export");
  expect(res.status()).toBe(200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(await res.body()) as unknown as ArrayBuffer);
  const ws = wb.getWorksheet("Rounds");
  expect(ws).toBeTruthy();
  const h = (ws?.getRow(3).values as unknown[]).slice(1);
  expect(h).toEqual(["Sr. No.", "Company", "Date", "Fund", "Round", "Type", "Instrument", "Amount (₹ Cr)", "Pre-money (₹ Cr)", "Post-money (₹ Cr)", "Round size (₹ Cr)", "Valuation (₹ Cr)", "Stake (%)", "Type confirmed"]);
  const mine: unknown[][] = [];
  ws?.eachRow((r, i) => {
    if (i > 3 && r.getCell(2).value === a) mine.push((r.values as unknown[]).slice(1));
  });
  expect(mine).toHaveLength(2);
  expect(mine[0].slice(5, 14)).toEqual(["Primary", "", 10, 90, 100, 10, "", 10, "Yes"]);
  expect(mine[1].slice(5, 14)).toEqual(["Secondary", "", 5, "", "", "", 250, "", "Yes"]);
});

test("bulk add to Rejected with one reason and date, skipping duplicates", async ({ page }) => {
  const a = uniq("Rejone");
  const b = uniq("Rejtwo");
  await page.goto("/");
  await openTab(page, "Rejected");
  await expect(page.getByRole("combobox", { name: "Sort" })).toHaveValue("rejected-old");
  await page.getByRole("button", { name: "Add company" }).first().click();
  const dlg = page.getByRole("dialog");
  const box = dlg.locator("details", { hasText: "Add several rejected companies at once" });
  await expect(box).toHaveAttribute("open", "");
  await box.locator("textarea").fill(`1. ${a}\n- ${b}\nVoltaris Grid Systems\n`);
  const add = box.getByRole("button", { name: "Add to Rejected" });
  await expect(add).toBeDisabled();
  await box.getByLabel("Reason for rejecting (applies to all)").fill("Passed in 2025, valuation");
  await box.locator('input[type="date"]').fill("2025-11-20");
  await add.click();
  await expect(page.getByRole("status")).toContainText("Added 2 to Rejected. Skipped 1 already on the dashboard: Voltaris Grid Systems");
  await expect(row(page, a)).toContainText("Passed in 2025, valuation");
  await expect(row(page, b)).toContainText("20 Nov 2025");
});

test("OneDrive link: rejects javascript:, warns for other hosts, saves", async ({ page }) => {
  const name = uniq("Linkco");
  await page.goto("/");
  await addByName(page, name);
  const r = row(page, name);
  await r.getByRole("button", { name: `Add the OneDrive link for ${name}` }).click();
  const pop = page.locator(".pop");
  const input = pop.getByLabel("OneDrive link");
  await input.fill("javascript:alert(1)");
  await pop.getByRole("button", { name: "Save" }).click();
  await expect(pop.locator(".od-warn.bad")).toBeVisible();
  await input.fill("https://example.com/folder");
  await pop.getByRole("button", { name: "Save" }).click();
  await expect(pop.locator(".od-warn")).toContainText("does not look like a OneDrive or SharePoint link");
  await pop.getByRole("button", { name: "Save anyway" }).click();
  const link = r.getByRole("link", { name: `Open the OneDrive folder for ${name}` });
  await expect(link).toHaveAttribute("href", "https://example.com/folder");
  await expect(link).toHaveAttribute("target", "_blank");
});

test("comments and materials in the drawer", async ({ page }) => {
  const name = uniq("Drawerco");
  await page.goto("/");
  await addByName(page, name);
  await openCompany(page, name);
  await page.getByRole("tab", { name: /Comments/ }).click();
  await page.getByLabel("New comment").fill("First call booked");
  await page.locator(".cbox").getByRole("button", { name: "Add comment" }).click();
  await expect(page.locator(".clist")).toContainText("First call booked");
  await page.getByRole("tab", { name: /Materials/ }).click();
  await page.locator(".upl input[type=file]").setInputFiles(path.join(__dirname, "../fixtures/model.csv"));
  await expect(page.locator(".files")).toContainText("model.csv");
  await page.keyboard.press("Escape");
  await expect(row(page, name)).toContainText("First call booked");
  await expect(row(page, name)).toContainText("1 file");
});

test("filters and search update the view and the URL", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Search").fill("Voltaris");
  await expect(page.locator("table.grid tbody tr")).toHaveCount(1);
  await expect(page).toHaveURL(/q=Voltaris/);
  await page.getByRole("button", { name: "Clear all" }).click();
  await page.locator(".strip-stages .seg").nth(2).click();
  await expect(page).toHaveURL(/stage=INTERNAL_DISCUSSION/);
  // One stage at a time: another stage replaces it, and a second click clears it
  await page.locator(".strip-stages .seg").nth(3).click();
  await expect(page).toHaveURL(/stage=SCUTTLEBUTT(?!,)/);
  await expect(page).not.toHaveURL(/INTERNAL_DISCUSSION/);
  await expect(page.locator(".strip-stages .seg[aria-pressed=true]")).toHaveCount(1);
  await page.locator(".strip-stages .seg").nth(3).click();
  await expect(page).not.toHaveURL(/stage=/);
});

test("Excel export downloads", async ({ page }) => {
  await page.goto("/");
  const dl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export to Excel" }).click();
  const d = await dl;
  expect(d.suggestedFilename()).toMatch(/^Niveshaay PE Desk \d{4}-\d{2}-\d{2}\.xlsx$/);
});

test("quarterly tracker: upload MIS and result note from the table, view them in the company file; contacts show as POC", async ({ page }) => {
  await page.goto("/");
  await openTab(page, "Invested");

  // Contacts on Mokobara: the first is primary and shows as POC.
  await page.getByRole("button", { name: "Mokobara", exact: true }).click();
  const drawer = page.locator(".drawer.open");
  await drawer.getByRole("tab", { name: /Overview/ }).click();
  await drawer.getByRole("button", { name: "Add contact" }).click();
  let cf = drawer.getByRole("form", { name: "Add contact" });
  await cf.getByLabel("Name").fill("Priya Shah");
  await cf.getByLabel("Designation").fill("CFO");
  await cf.getByLabel("Email").fill("not-an-email");
  await expect(cf.getByRole("button", { name: "Add contact" })).toBeDisabled();
  await cf.getByLabel("Email").fill("priya@example.com");
  await cf.getByRole("button", { name: "Add contact" }).click();
  await expect(drawer.locator(".contacts")).toContainText("Priya Shah");
  await expect(drawer.locator(".contacts")).toContainText("Primary");
  await drawer.getByRole("button", { name: "Add contact" }).click();
  cf = drawer.getByRole("form", { name: "Add contact" });
  await cf.getByLabel("Name").fill("Rahul Mehta");
  await cf.getByRole("button", { name: "Add contact" }).click();
  await expect(drawer.locator(".contacts li")).toHaveCount(2);
  await page.keyboard.press("Escape");

  await page.getByRole("tab", { name: "Quarterly tracker" }).click();
  const head = page.locator("table.qgrid thead");
  for (const h of ["Result update", "Quarterly calls", "Shared with BDO"]) await expect(head).not.toContainText(h);
  const tr = page.locator("table.qgrid tbody tr", { hasText: "Mokobara" });
  await expect(tr.locator("td").nth(2)).toHaveText("Priya Shah");

  // Show filter: MIS not received / received.
  const show = page.getByLabel("Show", { exact: true });
  await show.selectOption("mis-received");
  await expect(tr).toHaveCount(0);
  await show.selectOption("mis-missing");
  await expect(tr).toHaveCount(1);
  await show.selectOption("all");

  // MIS: an upload icon until received; several files at once, wrong types skipped; then a tick with the date.
  const mis = page.getByRole("button", { name: "MIS received for Mokobara" });
  await expect(mis.locator(".q-upload")).toBeVisible();
  await mis.click();
  const pop = page.locator(".pop");
  const pdf = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF");
  await pop.locator('input[aria-label="Upload MIS files"]').setInputFiles([
    { name: "mokobara-mis.pdf", mimeType: "application/pdf", buffer: pdf },
    { name: "mokobara-mis-annexure.pdf", mimeType: "application/pdf", buffer: pdf },
    { name: "readme.txt", mimeType: "text/plain", buffer: Buffer.from("hello") },
  ]);
  await expect(page.locator(".toast")).toContainText("Uploaded 2 MIS files");
  await expect(page.locator(".toast")).toContainText("skipped 1");
  await expect(mis).toContainText("✓");
  await expect(mis).toContainText("2 files");
  await expect(pop).toContainText("mokobara-mis.pdf");
  await expect(pop).toContainText("mokobara-mis-annexure.pdf");
  await expect(pop.getByRole("button", { name: "View" }).first()).toBeVisible();
  await expect(pop.getByRole("button", { name: "Download" }).first()).toBeVisible();
  await expect(pop.getByRole("button", { name: "Upload a folder" })).toBeVisible();
  await pop.getByRole("button", { name: "Close" }).click();
  await expect(page.locator(".q-progress")).toContainText("MIS received: 1/");
  await show.selectOption("mis-received");
  await expect(tr).toHaveCount(1);
  await show.selectOption("mis-missing");
  await expect(tr).toHaveCount(0);
  await show.selectOption("all");

  // Result note: an upload icon until a file is uploaded.
  const note = page.getByRole("button", { name: "Result note for Mokobara" });
  await expect(note.locator(".q-upload")).toBeVisible();
  await note.click();
  await page.locator(".pop").locator('input[aria-label="Upload result note files"]').setInputFiles({
    name: "mokobara-result-note.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n%%EOF"),
  });
  await expect(note).toContainText("✓ Made");
  await page.locator(".pop").getByRole("button", { name: "Close" }).click();

  // Remarks (far-right column: scroll first, popovers close on scroll).
  const remarks = page.getByRole("button", { name: "Remarks for Mokobara" });
  await remarks.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await remarks.click();
  await page.locator(".pop").getByLabel("Remarks").fill("Raghav will visit this month");
  await page.locator(".pop").getByRole("button", { name: "Save" }).click();
  await expect(remarks).toHaveText("Raghav will visit this month");

  // No MIS due date in the tracker any more.
  await expect(page.getByRole("button", { name: /MIS due/ })).toHaveCount(0);

  // The company's numbers open full page at its Files (SPEC §15.17): both files under the quarter, viewable.
  await page.getByRole("button", { name: "Mokobara", exact: true }).click();
  await expect(page).toHaveURL(/t=files/);
  const q = page.locator("#np-files .qfiles-q").first();
  await expect(q).toContainText(quarterLabel(lastEndedQuarter(todayISO())));
  await expect(q).toContainText("mokobara-mis.pdf");
  await expect(q).toContainText("mokobara-result-note.pdf");
  await q.getByRole("button", { name: "View" }).first().click();
  await expect(page.locator(".pdf-frame")).toBeVisible();
  // The reader fills the window, with Back and Close (2026-12-20)
  const vp = page.viewportSize();
  const box = await page.locator(".modal.reader").boundingBox();
  expect(box && vp && box.width >= vp.width - 1 && box.height >= vp.height - 1).toBe(true);
  expect((await page.locator(".pdf-frame").boundingBox())?.height ?? 0).toBeGreaterThan((vp?.height ?? 0) - 80);
  await page.waitForTimeout(400);
  await page.screenshot({ path: "test-results/reader.png" });
  await page.locator(".modal.reader").getByRole("button", { name: "Back" }).click();
  await expect(page.locator(".pdf-frame")).toHaveCount(0);
  await q.getByRole("button", { name: "View" }).first().click();
  await page.locator(".modal.reader").getByRole("button", { name: "Close" }).click();
  await expect(page.locator(".pdf-frame")).toHaveCount(0);
  await q.getByRole("button", { name: "View" }).first().click();
  await page.keyboard.press("Escape");
  await expect(page.locator(".pdf-frame")).toHaveCount(0);
  // History is in the company file
  await page.getByRole("button", { name: "Back to Invested" }).click();
  await page.getByRole("tab", { name: "Portfolio" }).click();
  await openCompany(page, "Mokobara");
  await drawer.getByRole("tab", { name: /Files/ }).click();
  await expect(page.locator(".hist")).toContainText("uploaded mokobara-mis.pdf (MIS,");
  await expect(page.locator(".hist")).toContainText("added contact Priya Shah (CFO)");
});

test("events: add one with a date, mark going, filter, delete", async ({ page }) => {
  const name = uniq("Test drone expo");
  const start = addDays(todayISO(), 20);
  await page.goto("/");
  await page.getByRole("tab", { name: "Events" }).click();
  await page.getByRole("button", { name: "Add event" }).click();
  const form = page.getByRole("form", { name: "Add event" });
  await form.getByLabel("Event name").fill(name);
  await form.getByLabel("Type").selectOption({ label: "Sector expo" });
  // The Type dropdown's "Sector expo" option also matches a "Sector" label.
  await form.locator("label", { has: page.locator("span", { hasText: /^Sector$/ }) }).locator("select").selectOption("Defence and aerospace");
  await form.getByLabel("Tier").selectOption({ label: "Top" });
  await form.getByLabel("Start date").fill(start);
  await form.getByLabel("Link").fill("javascript:alert(1)");
  await expect(form.getByText("Enter a link starting with")).toBeVisible();
  await form.getByLabel("Link").fill("https://example.com/expo");
  await form.getByRole("button", { name: "Add event" }).click();
  await expect(page.getByRole("status")).toContainText("Event added.");

  const row = page.locator(".ev-row", { hasText: name });
  await expect(row.getByRole("link", { name })).toHaveAttribute("href", "https://example.com/expo");
  await row.getByLabel(`Status of ${name}`).selectOption({ label: "Going" });
  await row.getByLabel(`Assigned to, ${name}`).selectOption("Keyur");
  await expect(page.getByRole("status")).toContainText("Keyur will be reminded 7 days and 2 days before.");
  await expect(row).toContainText("Owner: Keyur");
  await page.getByLabel("Filter by status").selectOption({ label: "Going" });
  await expect(row).toBeVisible();
  await page.getByLabel("Filter by status").selectOption({ label: "Skipped" });
  await expect(row).toHaveCount(0);
  await page.getByLabel("Filter by status").selectOption({ label: "Not skipped" });

  await page.reload();
  await page.getByRole("tab", { name: "Events" }).click();
  await expect(row.getByLabel(`Status of ${name}`)).toHaveValue("GOING");
  page.once("dialog", (d) => d.accept());
  await row.getByRole("button", { name: `Delete ${name}` }).click();
  await expect(page.getByRole("status")).toContainText("Event deleted.");
  await expect(row).toHaveCount(0);

  await page.getByRole("tab", { name: "Pipeline" }).click();
  await expect(page.getByRole("button", { name: "Add event" })).toHaveCount(0);
});

test("events radar: fund watchlist add, star, edit aliases, remove; radar figures shown", async ({ page }) => {
  const name = uniq("Qorvanta Test Ventures");
  await page.goto("/");
  await page.getByRole("tab", { name: "Events" }).click();
  await page.getByRole("button", { name: /^Fund watchlist/ }).click();
  await page.getByRole("button", { name: "Add a fund" }).click();
  const form = page.getByRole("form", { name: "Add a fund" });
  await form.getByLabel("Fund name").fill(name);
  await form.getByLabel("Aliases (separate with ;)").fill("QTV; Qorvanta");
  await form.getByLabel("Group").fill("Test group");
  await form.getByRole("button", { name: "Add fund" }).click();
  await expect(page.getByRole("status")).toContainText("Fund added to the watchlist.");
  const row = page.locator(".wl-row", { hasText: name });
  await expect(row).toContainText("Also: QTV, Qorvanta");

  await row.getByRole("button", { name: `Star ${name}` }).click();
  await expect(row.getByRole("button", { name: `Unstar ${name}` })).toHaveAttribute("aria-pressed", "true");

  await row.getByRole("button", { name: "Edit" }).click();
  const edit = page.getByRole("form", { name: `Edit ${name}` });
  await edit.getByLabel("Aliases (separate with ;)").fill("QTV");
  await edit.getByRole("button", { name: "Save fund" }).click();
  await expect(page.getByRole("status")).toContainText("Fund updated.");
  await expect(row).toContainText("Also: QTV");

  await page.reload();
  await page.getByRole("tab", { name: "Events" }).click();
  await page.getByRole("button", { name: /^Fund watchlist/ }).click();
  await expect(row.getByRole("button", { name: `Unstar ${name}` })).toBeVisible();
  page.once("dialog", (d) => d.accept());
  await row.getByRole("button", { name: `Remove ${name}` }).click();
  await expect(page.getByRole("status")).toContainText("Fund removed.");
  await expect(row).toHaveCount(0);

  await page.getByRole("button", { name: "Radar this month" }).click();
  await expect(page.getByText(/Image spend, /)).toBeVisible();
  await expect(page.getByText("Events checked for funds")).toBeVisible();
});

test("funding: figures, column, sector tile with its rounds, leave a round out", async ({ page }) => {
  // Last month, where the seed's rounds and column are (the tab opens on the last 3 months, SPEC §15.16.2).
  const last = new Date();
  last.setUTCDate(1);
  last.setUTCMonth(last.getUTCMonth() - 1);
  await page.goto(`/?view=funding&period=${last.toISOString().slice(0, 7)}`);
  const kpis = page.getByRole("region", { name: "Key figures" });
  await expect(kpis).toContainText("$60M"); // 40 + 12 + 8 (the undisclosed seed counts as a round, not money)
  await expect(kpis).toContainText("4");
  await expect(page.getByRole("heading", { name: "Robots lead a quiet month" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Zentrix Robotics" }).first()).toHaveAttribute("href", "https://example.com/zentrixrobotics");
  await expect(page.getByRole("region", { name: "Companies we have seen" })).toContainText("Voltaris Grid Systems");
  await expect(page.getByRole("region", { name: "Investors by money deployed" })).toContainText("Fund Alpha");

  await page.getByRole("button", { name: /^Consumer/ }).click();
  const panel = page.getByRole("region", { name: "Consumer" });
  await expect(panel.getByRole("heading", { name: "Food leads consumer" })).toBeVisible();
  // Two rounds, grouped by sub-sector (SPEC §15.16.1), so count the rounds rather than every row.
  await expect(panel.getByRole("row", { name: /Kiran Foods|Hush Labs/ })).toHaveCount(2);
  await panel.getByRole("row", { name: /Kiran Foods/ }).getByRole("button", { name: "Leave out" }).click();
  await expect(kpis).toContainText("$48M");
  await page.reload();
  await page.getByRole("tab", { name: "Funding" }).click();
  await expect(page.getByRole("region", { name: "Key figures" })).toContainText("$48M");
  await page.getByRole("button", { name: /^Consumer/ }).click();
  await page.getByRole("region", { name: "Consumer" }).getByRole("row", { name: /Kiran Foods/ }).getByRole("button", { name: "Count it" }).click();
  await expect(page.getByRole("region", { name: "Key figures" })).toContainText("$60M");
});

test("meetings: plan, mark done, listed in the Meetings view and the company file", async ({ page }) => {
  const today = todayISO();
  const yesterday = addDays(today, -1);
  await page.goto("/");
  await openTab(page, "Invested");
  await page.getByRole("tab", { name: "Meetings" }).click();
  for (const [date, type] of [[today, "Plant visit"], [yesterday, "Management meeting"]] as const) {
    await page.getByRole("button", { name: "Add meeting" }).click();
    const form = page.getByRole("form", { name: "Add meeting" });
    await form.getByLabel("Company").selectOption({ label: "Mokobara" });
    await form.getByLabel("Meeting date").fill(date);
    await form.getByLabel("Type").selectOption(type);
    const who = form.getByRole("textbox", { name: "Who is going" });
    await who.fill("Keyur");
    await who.press("Enter");
    await who.press("Escape");
    await form.getByRole("button", { name: "Add meeting" }).click();
    await expect(page.getByRole("status")).toContainText("Meeting planned.");
  }
  const needs = page.locator(".mtg-group", { hasText: "Needs updating" });
  await expect(needs).toContainText("Not marked done");
  await needs.getByRole("button", { name: "Mark done" }).click();
  const edit = page.getByRole("form", { name: "Edit meeting" });
  await expect(edit.getByLabel("Status")).toHaveValue("DONE");
  await edit.getByLabel("Notes and next steps").fill("Met the CFO, Q2 numbers due next week");
  await edit.getByRole("button", { name: "Save meeting" }).click();
  await expect(page.locator(".mtg-group", { hasText: "Past" })).toContainText("Met the CFO");
  await page.locator(".mtg-group", { hasText: "Past" }).getByRole("button", { name: "Mokobara" }).click();
  const drawer = page.locator(".drawer.open");
  await expect(drawer.getByRole("tab", { name: /Updates/ })).toHaveAttribute("aria-selected", "true");
  await expect(drawer.getByRole("heading", { name: "Company updates" })).toBeVisible();
  await expect(drawer).toContainText("Met the CFO");
});

test("MIS figures: upload from the company file, build the figures history by hand (AI off in tests)", async ({ page }) => {
  const a = uniq("Misco");
  await page.goto("/");
  await openTab(page, "Invested");
  await page.getByRole("button", { name: "Add company" }).first().click();
  const dlg = page.getByRole("dialog");
  await dlg.getByText("Add several portfolio companies at once").click();
  await dlg.locator("textarea").fill(a);
  await dlg.locator("details").getByRole("button", { name: "Add to Invested" }).click();
  await row(page, a).locator("td.c-amt").first().click();
  const drawer = page.locator(".drawer.open");
  // Five tabs for an Invested company (SPEC §15.5, plus Analyse from 2026-12-11); Numbers opens the full page (SPEC §15.17).
  await expect(drawer.getByRole("tab")).toHaveText(["Overview", "Numbers", "Analyse", "Updates", /Files/]);
  await drawer.getByRole("tab", { name: "Numbers" }).click();
  await expect(page.getByRole("heading", { name: "No figures yet" })).toBeVisible();
  const np = page.locator(".np");
  await expect(np.getByRole("heading", { name: "Quarterly files" })).toBeVisible();

  const wb = new ExcelJS.Workbook();
  wb.addWorksheet("P&L").addRow(["Revenue", 410.2, 431.8, 455.6]);
  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  const q = quarterLabel(lastEndedQuarter(todayISO()));
  await np.locator('input[aria-label="MIS file"]').setInputFiles({
    name: "mis.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer,
  });
  // Without an AI key the upload is kept and the reader says so; figures can still be entered by hand.
  await expect(page.locator(".toast")).toContainText("AI reading is not set up");
  await expect(np.locator(".qfiles-q").first()).toContainText("mis.xlsx");
  await np.locator("summary", { hasText: "Edit figures" }).click();
  await expect(np.locator(".mf")).toContainText("No figures yet");

  // A file uploaded as MIS by mistake moves to Other files, and back.
  await np.getByLabel("Move mis.xlsx to").selectOption("OTHER");
  await expect(page.locator(".toast")).toContainText("Moved to Other files.");
  await expect(np.locator(".qfiles-q").first().locator(".qfiles-row", { hasText: "Other files" })).toContainText("mis.xlsx");
  await np.getByLabel("Move mis.xlsx to").selectOption("MIS");
  await expect(page.locator(".toast")).toContainText("Moved to MIS.");

  // Add a line and a quarter, then type figures into the grid.
  const pop = page.locator(".pop");
  await np.getByRole("button", { name: "Add line" }).click();
  await pop.getByLabel("Name").fill("Revenue");
  await pop.getByLabel("Section").fill("P&L");
  await pop.getByRole("button", { name: "Add line" }).click();
  await expect(page.locator(".toast")).toContainText("Line added.");
  const qKey = lastEndedQuarter(todayISO());
  await np.getByRole("button", { name: "Add period" }).click();
  await pop.getByLabel("Period").fill(qKey);
  await pop.getByRole("button", { name: "Add column" }).click();
  const cell = np.getByRole("button", { name: `Revenue, ${q}` });
  await cell.click();
  await pop.getByLabel("Figure").fill("(12.98)");
  await pop.getByRole("button", { name: "Save" }).click();
  await expect(cell).toHaveText("(12.98)");

  // Rename the line; the figure stays with it.
  await np.getByRole("button", { name: "Revenue", exact: true }).click();
  await pop.getByLabel("Name").fill("Net revenue");
  await pop.getByRole("button", { name: "Save" }).click();
  await expect(np.getByRole("button", { name: `Net revenue, ${q}` })).toHaveText("(12.98)");

  // Paste a table from Excel: periods are recognised, growth columns left out, the review saves it (no AI).
  await np.getByRole("button", { name: "Paste from Excel" }).click();
  const paste = page.getByRole("dialog", { name: "Paste from Excel" });
  await paste.getByLabel("Table").fill(["Rs Cr\tFY25\tFY26\tYoY %", "Net revenue\t820.5\t1,150.2\t15%", "EBITDA margin\t-4.8%\t-3.4%\t"].join("\n"));
  await paste.getByRole("button", { name: "Review figures" }).click();
  const review = page.getByRole("dialog", { name: /Review figures/ });
  await expect(review).toContainText("Columns left out: YoY %");
  await expect(review).toContainText("1,150.20");
  await review.getByRole("button", { name: "Save 2 lines" }).click();
  await expect(page.locator(".toast")).toContainText("Saved 4 figures from the pasted table.");

  await page.getByRole("button", { name: "Back to Invested" }).click();
  await openCompany(page, a);
  await drawer.getByRole("tab", { name: /Files/ }).click();
  await expect(page.locator(".hist")).toContainText("from a pasted table");
  await expect(page.locator(".hist")).toContainText(`set Revenue for ${q} to -12.98`);
  await expect(page.locator(".hist")).toContainText("edited MIS line Revenue (now Net revenue)");
  await page.keyboard.press("Escape");

  // The MIS uploaded from the company file ticks the tracker for that quarter.
  await page.getByRole("tab", { name: "Quarterly tracker" }).click();
  await expect(page.getByRole("button", { name: `MIS received for ${a}` })).toContainText("✓");
});

test("results: figures pasted in the company file build the result maker; defaults are set, reset, restored and locked", async ({ page }) => {
  const a = uniq("Resco");
  await page.goto("/");
  await openTab(page, "Invested");
  await page.getByRole("button", { name: "Add company" }).first().click();
  const dlg = page.getByRole("dialog");
  await dlg.getByText("Add several portfolio companies at once").click();
  await dlg.locator("textarea").fill(a);
  await dlg.locator("details").getByRole("button", { name: "Add to Invested" }).click();
  await row(page, a).locator("td.c-amt").first().click();
  const drawer = page.locator(".drawer.open");
  await drawer.getByRole("tab", { name: "Numbers" }).click();
  const np = page.locator(".np");

  // Made-up figures (tests are public), pasted for the last two ended quarters.
  const q = lastEndedQuarter(todayISO());
  const prev = shiftQuarter(q, -1);
  await np.locator("summary", { hasText: "Edit figures" }).click();
  await np.getByRole("button", { name: "Paste from Excel" }).click();
  const paste = page.getByRole("dialog", { name: "Paste from Excel" });
  await paste
    .getByLabel("Table")
    .fill(
      [`Rs Cr\t${quarterLabel(prev)}\t${quarterLabel(q)}`, "Revenue\t200\t250", "Online\t120\t150", "Offline\t80\t100", "COGS\t120\t150", "EBITDA\t-12\t-10"].join("\n"),
    );
  await paste.getByRole("button", { name: "Review figures" }).click();
  await page.getByRole("dialog", { name: /Review figures/ }).getByRole("button", { name: "Save 5 lines" }).click();
  await expect(page.locator(".toast")).toContainText("Saved 10 figures");

  // The one-scroll page redraws from the pasted figures (SPEC §15.17): pasted lines are standard lines too, so the key
  // figures and the P&L with its parts show them.
  const kf = np.getByRole("group", { name: "Key figures" });
  await expect(kf).toContainText("250.00");
  await expect(kf).toContainText("+25.0% QoQ");
  const pnl = np.locator("#np-pnl");
  // Screener's standard rows (SPEC §15.20, #94): Sales with its parts behind +, OPM % under Operating profit.
  await expect(pnl.locator("tr", { hasText: "OPM %" })).toContainText("(4.0%)");
  await expect(pnl.getByText("Online")).toHaveCount(0);
  await pnl.getByRole("button", { name: "Sales", exact: true }).click();
  await expect(pnl.getByText("Online")).toBeVisible();
  // The company file's Overview has the key numbers; All numbers opens the full page again.
  await page.getByRole("button", { name: "Back to Invested" }).click();
  await openCompany(page, a);
  await expect(drawer.locator(".nb-keys")).toContainText("250.00");
  await drawer.getByRole("button", { name: "All numbers" }).click();

  // Make result opens the result maker (SPEC §15.24) on this company, at the latest quarter with figures.
  await page.getByRole("button", { name: "Make result" }).click();
  await expect(page.locator(".drawer.open")).toHaveCount(0);
  await expect(page.getByLabel("Result quarter")).toHaveValue(q);
  const preview = page.getByLabel(`Result preview: ${a}`);
  const image1 = preview.locator('.rs2[data-image="1"]');
  await expect(image1).toContainText("250.00");
  await expect(image1).toContainText("+25.0%");
  // A loss: the change is in ₹ Cr, not %; margins move in bps.
  await expect(image1.locator("tr", { hasText: "EBITDA" }).first()).toContainText("+2.00 Cr");
  await expect(image1).toContainText("EBITDA margin");
  await expect(image1).toContainText("−4.0%");
  await expect(image1).toContainText("bps");
  await expect(page.getByLabel("Default in use")).toHaveText(`Default format for ${a}, built from its business map`);
  await expect(page.getByLabel("Format status")).toHaveCount(0);
  const maker = page.getByLabel("Result maker");
  const setAsDefault = page.getByRole("button", { name: `Set as default for ${a}` });
  await expect(setAsDefault).toBeDisabled();

  // Every word is edited in place on the preview; a new headline stays with this quarter only.
  const headline = image1.locator('[data-edit="headline"]');
  await headline.fill("Made-up headline for the quarter.");
  await headline.press("Enter");
  await expect(maker.getByLabel("Headline line")).toHaveValue("Made-up headline for the quarter.");
  await expect(page.getByLabel("Format status")).toHaveText("Changed from default");
  await expect(setAsDefault).toBeDisabled();

  // Hiding a line changes the default: the confirm sheet says what changes, in words.
  const firstShown = maker.getByRole("checkbox", { name: /^Show / }).nth(1);
  const hidden = ((await firstShown.getAttribute("aria-label")) ?? "").replace(/^Show /, "");
  await firstShown.uncheck();
  await expect(image1.locator("tr", { hasText: hidden })).toHaveCount(0);
  await setAsDefault.click();
  const confirm = page.getByRole("dialog", { name: `Set as default for ${a}?` });
  await expect(confirm).toContainText(`Hides ${hidden}`);
  await confirm.getByRole("button", { name: "Set as default" }).click();
  await expect(page.locator(".toast")).toContainText(`Default for ${a} saved.`);
  await expect(page.getByLabel("Default in use")).toContainText("Default · v1 ·");
  // The edited headline stayed with this quarter (it never carries over to the default).
  await expect(page.getByLabel("Format status")).toHaveText("Changed from default");

  // Reloaded, the quarter's headline and the default come back.
  await page.reload();
  await openTab(page, "Invested");
  await page.getByRole("tablist", { name: "Invested views" }).getByRole("tab", { name: "Results" }).click();
  await page.getByLabel("Company", { exact: true }).selectOption({ label: a });
  await expect(preview.locator('[data-edit="headline"]')).toHaveText("Made-up headline for the quarter.");
  await expect(preview.locator('.rs2[data-image="1"] tr', { hasText: hidden })).toHaveCount(0);

  // Reset to default: the quarter starts from the default again, with the sentence written from the figures.
  await page.getByRole("button", { name: "Reset to default" }).click();
  await expect(page.locator(".toast")).toContainText("Back to the default.");
  await expect(preview.locator('[data-edit="headline"]')).not.toHaveText("Made-up headline for the quarter.");
  await expect(page.getByLabel("Format status")).toHaveCount(0);

  // Earlier defaults: reset to the business map (a new version), then restore version 1.
  await page.getByRole("button", { name: "Earlier defaults" }).click();
  let versions = page.getByRole("dialog", { name: `Earlier defaults for ${a}` });
  await expect(versions.getByRole("list", { name: "Versions" }).locator("li")).toHaveCount(1);
  await versions.getByRole("button", { name: "Reset to business map" }).click();
  await expect(page.locator(".toast")).toContainText("Default reset to the business map.");
  await expect(page.getByLabel("Default in use")).toContainText("Default · v2 ·");
  await expect(preview.locator('.rs2[data-image="1"] tr', { hasText: hidden })).toHaveCount(1);
  await page.getByRole("button", { name: "Earlier defaults" }).click();
  versions = page.getByRole("dialog", { name: `Earlier defaults for ${a}` });
  await expect(versions).toContainText("Reset to business map");
  await versions.getByRole("button", { name: "Version 1", exact: true }).click();
  await expect(versions.getByLabel("Preview of version 1")).toBeVisible();
  await versions.getByRole("button", { name: "Restore version 1" }).click();
  await expect(page.locator(".toast")).toContainText("Restored.");
  await expect(page.getByLabel("Default in use")).toContainText("Default · v1 ·");
  await expect(preview.locator('.rs2[data-image="1"] tr', { hasText: hidden })).toHaveCount(0);

  // Lock: nothing can change until it is unlocked.
  await page.getByRole("button", { name: "Lock format" }).click();
  await expect(page.locator(".toast")).toContainText("Format locked");
  await expect(page.getByLabel("Format status")).toHaveText("Format locked");
  await expect(page.getByRole("button", { name: "Save for this quarter" })).toHaveCount(0);
  await expect(maker.getByRole("checkbox", { name: /^Show / }).first()).toBeDisabled();
  await expect(preview.locator("[data-edit]")).toHaveCount(0);
  await page.getByRole("button", { name: "Unlock format" }).click();
  await expect(page.locator(".toast")).toContainText("Format unlocked.");

  // A download also saves the result as the quarter's note, once (SPEC §15.24): the image (one here: no mix that ties with six metrics) and an Excel with real numbers.
  const [png] = await Promise.all([page.waitForEvent("download"), maker.getByRole("button", { name: "Download image" }).click()]);
  expect(png.suggestedFilename()).toBe(`${a} result ${quarterLabel(q)}.png`);
  await expect(page.locator(".toast")).toContainText(`Image downloaded, and saved as ${quarterLabel(q)}'s result note.`);
  await expect(maker.getByRole("button", { name: `Saved as result note (${quarterLabel(q)})` })).toBeDisabled();
  const [xlsx] = await Promise.all([page.waitForEvent("download"), maker.getByRole("button", { name: "Download Excel" }).click()]);
  expect(xlsx.suggestedFilename()).toBe(`${a} result ${quarterLabel(q)}.xlsx`);
  // The same result again: nothing new is saved.
  await expect(page.locator(".toast")).toContainText(`Excel downloaded. It is already saved as ${quarterLabel(q)}'s result note.`);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(await xlsx.path());
  const ws = wb.worksheets[0];
  expect(ws?.getCell("A1").value).toBe(`${a} · quarterly result · ${quarterLabel(q)}`);
  expect(ws?.getCell("B2").value).toBe(quarterLabel(q));
  expect(ws?.getCell("D2").value).toBe("QoQ");
  expect(ws?.getCell("B3").value).toBe(250);
  expect(ws?.getCell("D3").value).toBe("+25.0%");

  // A changed result is not saved yet: Save as result note asks first, and its files are marked revised.
  await maker.getByRole("checkbox", { name: /^Show / }).first().click();
  await maker.getByRole("button", { name: `Save as result note (${quarterLabel(q)})` }).click();
  const ask = page.getByRole("dialog", { name: `Add to ${quarterLabel(q)}'s result note?` });
  await expect(ask).toContainText(`${a} result ${quarterLabel(q)}.png`);
  await ask.getByRole("button", { name: "Cancel" }).click();

  // The saved result stays after a reload: in the company file (the quarter's result note under Numbers, and the Files tab) and the tracker.
  await page.goto("/");
  await openTab(page, "Invested");
  await row(page, a).locator("td.c-amt").first().click();
  await page.locator(".drawer.open").getByRole("tab", { name: "Numbers" }).click();
  const quarterly = page.getByRole("region", { name: "Files" });
  await expect(quarterly).toContainText(`${a} result ${quarterLabel(q)}.png`);
  await expect(quarterly).toContainText(`${a} result ${quarterLabel(q)}.xlsx`);
  await page.goto("/");
  await openTab(page, "Invested");
  await row(page, a).locator("td.c-amt").first().click();
  await page.locator(".drawer.open").getByRole("tab", { name: /^Files/ }).click();
  await expect(page.locator(".drawer.open .files")).toContainText(`${a} result ${quarterLabel(q)}.png`);
  await expect(page.locator(".drawer.open .files")).toContainText(`${a} result ${quarterLabel(q)}.xlsx`);
  await page.keyboard.press("Escape");
  await page.getByRole("tablist", { name: "Invested views" }).getByRole("tab", { name: "Quarterly tracker" }).click();
  await expect(page.getByRole("button", { name: `Result note for ${a}` })).toContainText("✓");
});

test("result maker at 390 px: the panel stacks above the preview, nothing runs off the screen", async ({ page }) => {
  // Set up at desktop width (390 px is the phone layout, with its own navigation); the maker is checked at 390 px below.
  const a = uniq("Phonres");
  await page.goto("/");
  await openTab(page, "Invested");
  await page.getByRole("button", { name: "Add company" }).first().click();
  const dlg = page.getByRole("dialog");
  await dlg.getByText("Add several portfolio companies at once").click();
  await dlg.locator("textarea").fill(a);
  await dlg.locator("details").getByRole("button", { name: "Add to Invested" }).click();
  await openCompany(page, a);
  const drawer = page.locator(".drawer.open");
  await drawer.getByRole("tab", { name: "Numbers" }).click();
  const q = lastEndedQuarter(todayISO());
  const prev = shiftQuarter(q, -1);
  const np = page.locator(".np");
  await np.locator("summary", { hasText: "Edit figures" }).click();
  await np.getByRole("button", { name: "Paste from Excel" }).click();
  const paste = page.getByRole("dialog", { name: "Paste from Excel" });
  await paste.getByLabel("Table").fill([`Rs Cr\t${quarterLabel(prev)}\t${quarterLabel(q)}`, "Revenue\t40\t44", "COGS\t24\t25", "EBITDA\t3\t4"].join("\n"));
  await paste.getByRole("button", { name: "Review figures" }).click();
  await page.getByRole("dialog", { name: /Review figures/ }).getByRole("button", { name: "Save 3 lines" }).click();
  await expect(page.locator(".toast")).toContainText("Saved 6 figures");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Make result" }).click();

  const maker = page.getByLabel("Result maker");
  const images = page.locator(".mk-images");
  await expect(images.locator('.rs2[data-image="1"]')).toContainText("44.00");
  const [m, i] = [await maker.boundingBox(), await images.boundingBox()];
  expect(m && i && m.y + m.height <= i.y).toBe(true);
  expect(m && m.x >= 0 && m.x + m.width <= 390).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  // The 800 px image is scaled to fit, and the export still draws it at its own size.
  const img = await images.locator('.rs2[data-image="1"]').boundingBox();
  expect(img && img.width <= 390).toBe(true);

  // Change only drops the comparison figures from the table.
  const head = images.locator('.rs2[data-image="1"] thead');
  await expect(head).toContainText(quarterLabel(prev));
  await maker.getByRole("group", { name: "Columns show" }).getByRole("button", { name: "Change only" }).click();
  await expect(head).not.toContainText(quarterLabel(prev));
  await expect(head).toContainText("QoQ");
  // One compare is the minimum: the last chip on can't be turned off.
  const compare = maker.getByRole("group", { name: "Compare with" });
  await compare.getByRole("button", { name: "Same quarter last year" }).click();
  await expect(compare.getByRole("button", { name: "Previous quarter" })).toHaveAttribute("aria-pressed", "true");
  await compare.getByRole("button", { name: "Previous quarter" }).click();
  await expect(compare.getByRole("button", { name: "Previous quarter" })).toHaveAttribute("aria-pressed", "true");
});

test("company updates replace the comment column on Invested; sector allocation pie drills into companies", async ({ page }) => {
  const a = uniq("Updco");
  await page.goto("/");
  await openTab(page, "Invested");
  const head = page.locator("table.grid thead");
  await expect(head.getByRole("columnheader", { name: "Latest update" })).toHaveCount(1);
  await expect(head.getByRole("columnheader", { name: "Comment" })).toHaveCount(0);

  await page.getByRole("button", { name: "Add company" }).first().click();
  const dlg = page.getByRole("dialog");
  await dlg.getByText("Add several portfolio companies at once").click();
  await dlg.locator("textarea").fill(a);
  await dlg.locator("details").getByRole("button", { name: "Add to Invested" }).click();

  // Update from the table cell.
  await expect(row(page, a).locator("td.c-cm")).toContainText("Add update");
  await row(page, a).locator("td.c-cm").click();
  const drawer = page.locator(".drawer.open");
  await expect(drawer.getByRole("tab", { name: /Updates/ })).toHaveAttribute("aria-selected", "true");
  await drawer.getByRole("button", { name: "Add update" }).click();
  const form = drawer.getByRole("form", { name: "Add update" });
  await form.getByLabel("New update").fill("Raised ₹40 Cr Series B led by X");
  await form.getByLabel("Update date").fill("2026-09-15");
  await form.getByRole("button", { name: "Add update" }).click();
  await expect(drawer.locator(".updates")).toContainText("Raised ₹40 Cr Series B led by X");
  await expect(form).toHaveCount(0);
  await drawer.getByRole("button", { name: "Add update" }).click();
  await form.getByLabel("New update").fill("New plant in Hosur commissioned");
  await form.getByRole("button", { name: "Add update" }).click();
  await expect(drawer.locator(".updates li").first()).toContainText("New plant in Hosur commissioned");

  // A round so the company shows in the allocation pie.
  await drawer.getByRole("tab", { name: /Overview/ }).click();
  const rf = drawer.getByRole("form", { name: "Add round" });
  await rf.getByLabel("Fund").selectOption("Sambhav");
  await rf.getByLabel("Amount invested (₹ Cr)").fill("7");
  await rf.getByRole("button", { name: "Add round" }).click();
  await expect(page.getByRole("status")).toContainText("Round added.");
  await page.keyboard.press("Escape");
  await expect(row(page, a).locator("td.c-cm")).toContainText("New plant in Hosur commissioned");
  await expect(row(page, a).locator("td.c-cm")).toContainText("2 updates");

  // Pie: sectors → this company's sector ("No sector") → the company → opens it.
  await page.getByRole("button", { name: "Sector allocation" }).click();
  const modal = page.getByRole("dialog", { name: "Portfolio allocation" });
  await expect(modal.locator(".alloc-pie svg")).toBeVisible();
  await modal.getByRole("button", { name: /^No sector:/ }).click();
  await expect(modal.locator(".alloc-crumbs")).toContainText("No sector");
  await expect(modal.getByRole("button", { name: new RegExp(`^${a}:`) })).toBeVisible();
  await modal.getByRole("tab", { name: "Hedgehogs" }).click();
  await expect(modal.getByRole("button", { name: new RegExp(`^${a}:`) })).toHaveCount(0);
  await modal.getByRole("tab", { name: "Sambhav" }).click();
  await modal.getByRole("button", { name: new RegExp(`^${a}:`) }).click();
  await expect(modal).toHaveCount(0);
  await expect(page.locator(".drawer.open .dh-name")).toHaveText(a);
});

test("WhatsApp panel: save a number per person, reject a bad one, Research team listed", async ({ page }) => {
  await page.goto("/");
  await page.locator(".pe-lab").getByRole("button", { name: "WhatsApp" }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByRole("heading", { name: "WhatsApp", exact: true })).toBeVisible();
  await expect(dlg).toContainText("WhatsApp isn’t connected");
  const person = dlg.locator(".rm-row").filter({ hasText: "Arvind Sir" });
  const num = person.getByLabel("WhatsApp number for Arvind Sir");
  await num.fill("12345");
  await num.press("Enter");
  await expect(page.locator(".toast")).toContainText("Enter the WhatsApp number with country code");
  await num.fill("98765 43210");
  await person.getByRole("button", { name: "Save" }).click();
  await expect(page.locator(".toast")).toContainText("Saved for Arvind Sir.");
  await expect(num).toHaveValue("+91 98765 43210");
  // Send test stays off while WhatsApp isn't connected.
  await expect(person.getByRole("button", { name: "Send test" })).toBeDisabled();
  // Research people are listed too, for assignment messages.
  await expect(dlg.getByRole("heading", { name: "Research team" })).toBeVisible();
  await expect(dlg.locator(".rm-row").filter({ hasText: "Riya" })).toContainText("won’t get assignment messages");
});

test("WhatsApp panel: rename a person everywhere, delete them and their assignments", async ({ page }) => {
  const name = uniq("Ppl");
  const person = "Rs" + uniq("x").replace(/\W/g, "").toLowerCase();
  const display = person.charAt(0).toUpperCase() + person.slice(1);
  const renamed = display + " Two";
  await page.goto("/");
  await addByName(page, name);
  const pop = page.locator(".pop");
  // Popovers close on scroll, so let the cell settle in view before clicking.
  const cell = row(page, name).locator("td.c-re");
  await cell.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await cell.click();
  await pop.getByRole("textbox", { name: "Assigned Research" }).fill(person);
  await pop.getByRole("option", { name: /as a new team member/ }).click();
  await pop.getByRole("button", { name: "Done" }).click();
  await expect(row(page, name).locator("td.c-re")).toContainText(display);

  const open = async () => {
    await toTop(page);
    await page.locator(".pe-lab").getByRole("button", { name: "WhatsApp" }).click();
    return page.getByRole("dialog");
  };
  let dlg = await open();
  await dlg.locator(".rm-row").filter({ hasText: display }).getByRole("button", { name: "Rename" }).click();
  await dlg.getByLabel(`New name for ${display}`).fill(renamed);
  await dlg.getByRole("button", { name: "Save name" }).click();
  await expect(page.locator(".toast")).toContainText(`Renamed ${display}.`);
  await expect(dlg.locator(".rm-row").filter({ hasText: renamed })).toBeVisible();
  await dlg.getByRole("button", { name: "Close" }).last().click();
  await expect(row(page, name).locator("td.c-re")).toContainText(renamed);

  dlg = await open();
  const r = dlg.locator(".rm-row").filter({ hasText: renamed });
  await r.getByRole("button", { name: "Delete" }).click();
  await expect(r.locator(".rm-confirm")).toContainText("will be removed from 1 company");
  await r.locator(".rm-confirm").getByRole("button", { name: "Delete" }).click();
  await expect(page.locator(".toast")).toContainText(`Deleted ${renamed}.`);
  await expect(dlg.locator(".rm-row").filter({ hasText: renamed })).toHaveCount(0);
  await dlg.getByRole("button", { name: "Close" }).last().click();
  await expect(row(page, name).locator("td.c-re")).not.toContainText(renamed);
  await openCompany(page, name);
  await page.getByRole("tab", { name: "History" }).click();
  await expect(page.locator(".hist")).toContainText(`renamed ${display} to ${renamed}`);
  await expect(page.locator(".hist")).toContainText("Assigned Research");
});

test("WhatsApp panel: Scuttlebutt team with one head; add a person into a team", async ({ page }) => {
  const head = "Sbh" + uniq("x").replace(/\W/g, "").toLowerCase();
  const member = "Sbm" + uniq("x").replace(/\W/g, "").toLowerCase();
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  await page.goto("/");
  await page.locator(".pe-lab").getByRole("button", { name: "WhatsApp" }).click();
  const dlg = page.getByRole("dialog");
  const team = dlg.locator("div").filter({ has: page.getByRole("heading", { name: "Scuttlebutt team" }) }).last();

  await dlg.getByLabel("Name of the person to add").fill(head);
  await dlg.getByLabel("Team for the new person").selectOption("SCUTTLEBUTT_HEAD");
  await dlg.locator(".rm-add").getByRole("button", { name: "Add" }).click();
  await expect(page.locator(".toast")).toContainText(`Added ${head}.`);
  await expect(team.locator(".rm-row").filter({ hasText: cap(head) })).toContainText("Head");

  await dlg.getByLabel("Name of the person to add").fill(member);
  await dlg.getByLabel("Team for the new person").selectOption("SCUTTLEBUTT");
  await dlg.locator(".rm-add").getByRole("button", { name: "Add" }).click();
  const m = team.locator(".rm-row").filter({ hasText: cap(member) });
  await expect(m).toBeVisible();
  await expect(m.locator(".rm-tag")).toHaveCount(0);

  // Making the member head replaces the old head.
  await dlg.getByLabel(`Team for ${cap(member)}`).selectOption("SCUTTLEBUTT_HEAD");
  await expect(page.locator(".toast")).toContainText(`${cap(member)} is now in charge of Scuttlebutt.`);
  await expect(team.locator(".rm-row").filter({ hasText: cap(member) })).toContainText("Head");
  await expect(team.locator(".rm-row").filter({ hasText: cap(head) }).locator(".rm-tag")).toHaveCount(0);

  // Back to plain Research: leaves the Scuttlebutt section.
  await dlg.getByLabel(`Team for ${cap(head)}`).selectOption("");
  await expect(team.locator(".rm-row").filter({ hasText: cap(head) })).toHaveCount(0);
  await expect(dlg.locator(".rm-row").filter({ hasText: cap(head) })).toBeVisible();
});

test("news short links redirect to the article; unknown or malformed codes are 404", async ({ request }) => {
  const res = await request.get("/n/E2eTst1", { maxRedirects: 0 });
  expect(res.status()).toBe(302);
  expect(res.headers()["location"]).toBe(`http://127.0.0.1:${e2eSlot().port}/robots.txt`);
  expect((await request.get("/n/Zzzzzz9", { maxRedirects: 0 })).status()).toBe(404);
  expect((await request.get("/n/bad", { maxRedirects: 0 })).status()).toBe(404);
});
