import { expect, test, type Page } from "./fixture";
import { Client } from "pg";
import { E2E_DB_ENV } from "../../playwright.config";
import { dbConfig, pgSsl } from "../../src/lib/db-config";

// Mobile Phase 5: Events, Funding, Thesis and Add company on phones, foldables and tablets. Made-up data only.

const project = () => test.info().project.name;
const phoneLayout = () => !project().startsWith("desk-") && project() !== "ipad-13-land";
const sheet = (page: Page) => page.locator(".sheet-root [role=dialog]");
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const nav = (page: Page) => page.getByRole("navigation", { name: "Sections" });

async function sql(text: string) {
  const cfg = dbConfig(E2E_DB_ENV);
  const db = new Client({ connectionString: cfg.url, ssl: pgSsl(cfg) });
  await db.connect();
  try {
    await db.query(text);
  } finally {
    await db.end();
  }
}

// One made-up event per project, a month out, removed afterwards.
test.beforeEach(async () => {
  const id = `e2e-ev-${project()}`;
  await sql(`delete from "Event" where id = '${id}'`);
  await sql(`insert into "Event"(id, name, kind, "startDate", status, attendees, "updatedAt")
    values ('${id}', 'Made-up Summit ${project()}', 'NETWORKING', current_date + 30, 'NEW', '{}', now())`);
});
test.afterEach(async () => {
  await sql(`delete from "Event" where id = 'e2e-ev-${project()}'`);
});

test("events: a segmented filter, and going is two taps from the list", async ({ page }) => {
  test.skip(!phoneLayout(), "phone layouts only");
  await page.goto("/");
  await nav(page).getByRole("button", { name: "Events" }).click();
  const seg = page.getByRole("tablist", { name: "Show" });
  await expect(seg.getByRole("tab", { name: "Upcoming" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("combobox", { name: "Filter by status" })).toHaveCount(0);
  const status = page.getByRole("button", { name: new RegExp(`^Status of Made-up Summit ${project()}:`) });
  await expect(status).toBeVisible();
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  if (project() !== "phone-390") return;
  const label = (await status.getAttribute("aria-label")) ?? "";
  const name = label.replace(/^Status of /, "").replace(/: [^:]+$/, "");
  const before = label.split(": ").pop() ?? "";
  // Tap 1: the status button; tap 2: Going
  await status.click();
  await sheet(page).getByRole("button", { name: "Going", exact: true }).click();
  await expect(page.getByRole("button", { name: `Status of ${name}: Going` })).toBeVisible();
  // The Going view shows it
  await seg.getByRole("tab", { name: "Going" }).click();
  await expect(page.getByRole("button", { name: `Status of ${name}: Going` })).toBeVisible();
  // Put it back as it was
  await page.getByRole("button", { name: `Status of ${name}: Going` }).click();
  await sheet(page).getByRole("button", { name: before, exact: true }).click();
  await seg.getByRole("tab", { name: "Upcoming" }).click();
  await expect(page.getByRole("button", { name: `Status of ${name}: ${before}` })).toBeVisible();
});

test("events: Add event opens a sheet that back closes", async ({ page }) => {
  test.skip(project() !== "phone-390", "once, on a phone");
  await page.goto("/");
  await nav(page).getByRole("button", { name: "Events" }).click();
  await page.getByRole("button", { name: "Add event" }).click();
  await expect(sheet(page)).toBeVisible();
  await page.goBack();
  await expect(sheet(page)).toHaveCount(0);
});

test("funding: the period choices sit on one line and nothing scrolls sideways", async ({ page }) => {
  test.skip(!phoneLayout(), "phone layouts only");
  await page.goto("/?view=funding");
  const chips = page.getByRole("group", { name: "Period" });
  await expect(chips).toBeVisible();
  if (page.viewportSize()?.width && (page.viewportSize()?.width ?? 0) <= 760) {
    const tops = await chips.locator(".fd-chip").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
    expect(new Set(tops).size).toBe(1);
  }
  expect(await sideways(page)).toBeLessThanOrEqual(0);
});

test("thesis: Second look and theme tables are stacked rows with their column names on a phone", async ({ page }) => {
  test.skip(project() !== "phone-390" && project() !== "phone-360", "phones only");
  await page.goto("/?view=thesis");
  await expect(page.getByRole("heading", { name: /^Thesis, version/ })).toBeVisible();
  const tables = page.locator("table.th-table");
  if ((await tables.count()) > 0) {
    const cell = tables.first().locator("tbody td").nth(1);
    await expect(cell).toHaveAttribute("data-label", /.+/);
    await expect(tables.first().locator("thead")).toBeHidden();
  }
  expect(await sideways(page)).toBeLessThanOrEqual(0);
});

test("add company opens as a full-height sheet", async ({ page }) => {
  test.skip(project() !== "phone-390" && project() !== "duo-outer", "phones only");
  await page.goto("/");
  await page.locator("header.top").getByRole("button", { name: "Add company" }).click();
  await expect(sheet(page)).toBeVisible();
  await expect(page.locator(".sheet-bottom.is-full")).toHaveCount(1);
  await page.goBack();
  await expect(sheet(page)).toHaveCount(0);
});

test("events and funding never sit on Loading: a failed load says so with Retry, and Retry loads", async ({ page }) => {
  test.skip(project() !== "phone-390", "once, on a phone");
  await page.goto("/?tab=pipeline");
  await expect(page.locator("#app[data-nav]")).toHaveCount(1);
  // Every server call fails (the network drops) until the route is lifted
  const block = (route: import("@playwright/test").Route) =>
    route.request().method() === "POST" && route.request().headers()["next-action"] ? route.abort() : route.fallback();
  await page.route("**/*", block);
  await nav(page).getByRole("button", { name: "Events" }).click();
  const failed = page.getByRole("alert").filter({ hasText: "The events couldn't load." });
  await expect(failed).toBeVisible();
  await page.unroute("**/*", block);
  await failed.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByRole("button", { name: "Add event" })).toBeVisible();
  await expect(page.locator(".pview", { has: page.getByRole("button", { name: "Add event" }) }).getByText("Loading…")).toHaveCount(0);
  await expect(failed).toHaveCount(0);

  await page.route("**/*", block);
  await nav(page).getByRole("button", { name: "Funding" }).click();
  const fdFailed = page.getByRole("alert").filter({ hasText: "Funding couldn't load." });
  await expect(fdFailed).toBeVisible();
  await page.unroute("**/*", block);
  await fdFailed.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByRole("group", { name: "Period" })).toBeVisible();
});
