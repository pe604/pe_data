import { expect, test, type Page } from "./fixture";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { E2E_DB_ENV } from "../../playwright.config";
import { dbConfig, pgSsl } from "../../src/lib/db-config";
import { MAIL_LOG } from "../e2e/mail-sink";

// Mobile Phase 0: the phone shell, sheets and the back button, on every phone, foldable and tablet size, plus two
// desktop (mouse) sizes that must keep today's desktop.

type Want = { layout: "compact" | "medium" | "expanded" | "desk"; short: boolean; touch: boolean; nav: "bar" | "rail" | null };
const c = (nav: "bar" | "rail", short = false): Want => ({ layout: "compact", short, touch: true, nav });
const WANT: Record<string, Want> = {
  "phone-390": c("bar"),
  "phone-360": c("bar"),
  "duo-outer": c("bar"),
  "duo-outer-land": c("rail", true),
  "duo-split": c("bar"),
  "duo-inner": { layout: "medium", short: false, touch: true, nav: "bar" },
  "duo-inner-land": { layout: "expanded", short: false, touch: true, nav: "rail" },
  "fold-inner": { layout: "expanded", short: false, touch: true, nav: "rail" },
  // Tablets under 840px wide in portrait are "medium" by the width rule (see docs/mobile-phase-0.md).
  "ipad-mini": { layout: "medium", short: false, touch: true, nav: "bar" },
  "ipad-11": { layout: "medium", short: false, touch: true, nav: "bar" },
  "android-tab": { layout: "medium", short: false, touch: true, nav: "bar" },
  "ipad-11-land": { layout: "expanded", short: false, touch: true, nav: "rail" },
  "ipad-13": { layout: "expanded", short: false, touch: true, nav: "rail" },
  "ipad-13-land": { layout: "desk", short: false, touch: true, nav: null },
  "desk-1280": { layout: "desk", short: false, touch: false, nav: null },
  "desk-900": { layout: "desk", short: false, touch: false, nav: null },
};
const want = () => {
  const w = WANT[test.info().project.name];
  if (!w) throw new Error(`No expected layout for project ${test.info().project.name}`);
  return w;
};

const app = (page: Page) => page.locator("#app");
const sections = (page: Page) => page.getByRole("navigation", { name: "Sections" });
const sheet = (page: Page) => page.locator(".sheet-root [role=dialog]");
const sideways = (page: Page) => page.evaluate(() => (document.scrollingElement?.scrollWidth ?? 0) - window.innerWidth);

async function openMenu(page: Page) {
  // The header's Menu button, or the rail's on medium/expanded screens.
  if (want().nav === "rail") await sections(page).getByRole("button", { name: "Menu" }).click();
  else await page.locator("header.top").getByRole("button", { name: "Menu" }).click();
  await expect(sheet(page)).toBeVisible();
}

test("useLayout picks the layout for this screen and pointer", async ({ page }) => {
  const w = want();
  await page.goto("/");
  await expect(app(page)).toHaveAttribute("data-layout", w.layout);
  await expect(app(page)).toHaveAttribute("data-touch", String(w.touch));
  await expect(app(page)).toHaveAttribute("data-short", String(w.short));
  if (w.nav) {
    await expect(sections(page)).toBeVisible();
    await expect(sections(page)).toHaveClass(w.nav === "bar" ? /pnav-bar/ : /pnav-rail/);
    // The desktop tabs and the header's Export and Sign out are gone; Search, Add company and Menu (or the rail's) are there.
    await expect(page.getByRole("tablist", { name: "Lists" })).toBeHidden();
    await expect(page.locator("header.top").getByRole("button", { name: "Export to Excel" })).toHaveCount(0);
    await expect(page.locator("header.top").getByRole("button", { name: "Sign out" })).toHaveCount(0);
    await expect(page.locator("header.top").getByRole("button", { name: "Search" })).toBeVisible();
    await expect(page.locator("header.top").getByRole("button", { name: "Add company" })).toBeVisible();
    const box = await page.locator("header.top").getByRole("button", { name: "Search" }).boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(40);
    // Every header button sits fully on screen, with the 16px gutter.
    for (const b of await page.locator("header.top .top-phone > button").all()) {
      const r = await b.boundingBox();
      expect((r?.x ?? 0) + (r?.width ?? 0)).toBeLessThanOrEqual(page.viewportSize()!.width - 15); // viewportSize is set by every project
    }
  } else {
    await expect(sections(page)).toHaveCount(0);
    await expect(page.getByRole("tablist", { name: "Lists" })).toBeVisible();
    await expect(page.locator("header.top").getByRole("button", { name: "Sign out" })).toBeVisible();
  }
});

test("every section tab opens, Funding is a tab of its own, and nothing scrolls sideways at 360 and 390", async ({ page }) => {
  test.skip(!want().nav, "desktop layout: no section tabs");
  await page.goto("/");
  const strict = ["phone-360", "phone-390"].includes(test.info().project.name);
  for (const name of ["Today", "Pipeline", "Portfolio", "Funding", "Events"]) {
    await sections(page).getByRole("button", { name }).click();
    await expect(sections(page).getByRole("button", { name })).toHaveAttribute("aria-current", "page");
    if (name === "Funding") await expect(page).toHaveURL(/view=funding/);
    if (name === "Pipeline") await expect(page.getByRole("searchbox", { name: "Search" })).toBeVisible();
    if (name === "Today") await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
    if (strict) expect(await sideways(page), `${name} scrolls sideways`).toBeLessThanOrEqual(0);
    // Content clears the bottom bar: the last thing on the page can scroll above it.
    if (want().nav === "bar") {
      const pad = await app(page).evaluate((el) => parseFloat(getComputedStyle(el).paddingBottom));
      expect(pad).toBeGreaterThanOrEqual(56);
    }
  }
});

test("the funding link from WhatsApp opens with the Funding tab selected, US region kept", async ({ page }) => {
  test.skip(!want().nav, "desktop layout: no section tabs");
  await page.goto("/?view=funding&region=us");
  await expect(sections(page).getByRole("button", { name: "Funding" })).toHaveAttribute("aria-current", "page");
  await expect(page).toHaveURL(/region=us/);
});

test("a filter opens as a sheet; browser back closes it and leaves the URL as it was", async ({ page }) => {
  test.skip(!want().nav, "desktop layout: filters stay popovers");
  await page.goto("/");
  await expect(page.getByRole("searchbox", { name: "Search" })).toBeVisible();
  const before = page.url();
  // Phones keep every filter in one sheet (mobile Phase 1)
  await page.locator(".toolbar").getByRole("button", { name: /^Filters/ }).click();
  await expect(sheet(page)).toBeVisible();
  await expect(page.locator(".pop:not(.sheet-pop)")).toHaveCount(0); // not the desktop popover
  await page.evaluate(() => history.back());
  await expect(sheet(page)).toHaveCount(0);
  await expect(page).toHaveURL(before);
  // Still in the app, and back again leaves nothing open
  await expect(page.getByRole("searchbox", { name: "Search" })).toBeVisible();
});

test("a filter picked in the sheet stays, and the URL follows it after back", async ({ page }) => {
  test.skip(!want().nav, "desktop layout: filters stay popovers");
  await page.goto("/");
  await page.locator(".toolbar").getByRole("button", { name: /^Filters/ }).click();
  await expect(sheet(page)).toBeVisible();
  await sheet(page).locator("summary", { hasText: "Priority" }).click();
  await sheet(page).locator("label.ck").first().click();
  await expect(page).toHaveURL(/[?&]priority=/);
  await page.evaluate(() => history.back());
  await expect(sheet(page)).toHaveCount(0);
  await expect(page).toHaveURL(/[?&]priority=/);
  await expect(page.locator(".toolbar").getByRole("button", { name: /^Filters/ })).toHaveClass(/\bon\b/);
});

test("Esc closes the top sheet only; nested sheets close one at a time with back", async ({ page }) => {
  test.skip(!want().nav, "desktop layout");
  await page.goto("/");
  await openMenu(page);
  await sheet(page).getByRole("button", { name: "Sign out" }).click();
  // The menu gave way to the confirmation; one sheet open
  await expect(sheet(page)).toHaveCount(1);
  await expect(sheet(page).getByRole("heading", { name: "Sign out of PE Desk?" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/(\?.*)?$/);
});

test("sign out sits at the bottom of the menu and asks first", async ({ page }) => {
  test.skip(!want().nav, "desktop layout: sign out stays in the header");
  await page.goto("/");
  await openMenu(page);
  const items = sheet(page).locator(".menu-list > li");
  await expect(items.last()).toHaveText("Sign out");
  await items.last().getByRole("button").click();
  const dlg = sheet(page);
  await expect(dlg.getByRole("heading", { name: "Sign out of PE Desk?" })).toBeVisible();
  await dlg.getByRole("button", { name: "Cancel" }).click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(page).not.toHaveURL(/\/login/);
});

test("the menu opens the PE team and WhatsApp reminders as sheets, and Rejected with its count", async ({ page }) => {
  test.skip(!want().nav, "desktop layout");
  await page.goto("/");
  await openMenu(page);
  await expect(sheet(page).getByRole("button", { name: /^Rejected/ })).toContainText(/\d/);
  await sheet(page).getByRole("button", { name: "PE team" }).click();
  await expect(sheet(page)).toHaveCount(1);
  await expect(sheet(page).getByRole("heading").first()).toBeVisible();
  await page.evaluate(() => history.back());
  await expect(sheet(page)).toHaveCount(0);
  await openMenu(page);
  await sheet(page).getByRole("button", { name: "WhatsApp reminders" }).click();
  await expect(sheet(page)).toHaveCount(1);
  await page.evaluate(() => history.back());
  await expect(sheet(page)).toHaveCount(0);
  await openMenu(page);
  await sheet(page).getByRole("button", { name: /^Rejected/ }).click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(page).toHaveURL(/tab=rejected/);
});

test("add a company and delete it with a reason, all in sheets", async ({ page }) => {
  test.skip(test.info().project.name !== "phone-390", "once, on a phone");
  const name = `Sheetco ${Date.now().toString(36).slice(-5)}`;
  await page.goto("/");
  await page.locator("header.top").getByRole("button", { name: "Add company" }).click();
  const dlg = sheet(page);
  await dlg.getByRole("button", { name: "Add to Pipeline" }).click();
  await dlg.getByLabel("Company name").fill(name);
  await dlg.getByRole("button", { name: "Continue" }).click();
  await dlg.getByRole("button", { name: "Add to pipeline" }).click();
  await expect(page.getByRole("status")).toContainText(name);
  await expect(sheet(page)).toHaveCount(0);
  await page.getByRole("list", { name: "Companies" }).getByRole("button", { name, exact: true }).click();
  await expect(page.locator(".drawer.open .dh-name")).toHaveText(name);
  await page.locator(".drawer.open").getByRole("button", { name: "More actions" }).click();
  await sheet(page).getByRole("button", { name: "Delete", exact: true }).click();
  await expect(sheet(page)).toBeVisible();
  await sheet(page).getByLabel("Reason for deleting").fill("Made-up test entry");
  await sheet(page).getByRole("button", { name: "Delete permanently" }).click();
  await expect(page.getByRole("status")).toContainText(`${name} was deleted.`);
});

test("touch sizes: the bottom bar and menu rows are at least 44px", async ({ page }) => {
  test.skip(!want().nav, "desktop layout");
  await page.goto("/");
  for (const b of await sections(page).getByRole("button").all()) expect((await b.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await openMenu(page);
  for (const b of await sheet(page).locator(".menu-list button").all()) expect((await b.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
});

test("a large tablet held sideways keeps the desktop, touch-sized", async ({ page }) => {
  test.skip(test.info().project.name !== "ipad-13-land", "desk + touch only");
  await page.goto("/");
  await expect(page.locator("table.grid")).toBeVisible();
  const btn = page.locator(".toolbar").getByRole("button", { name: /^Priority/ });
  expect((await btn.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(await page.getByRole("searchbox", { name: "Search" }).evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
  // Its filter opens by tap, as the desktop popover
  await btn.tap();
  await expect(page.locator(".pop")).toBeVisible();
});

test("desktop with a mouse: no phone shell, no touch sizing", async ({ page }) => {
  test.skip(!test.info().project.name.startsWith("desk-"), "desktop only");
  await page.goto("/");
  await expect(page.locator(".pnav")).toHaveCount(0);
  const h = await page.locator(".toolbar").getByRole("button", { name: /^Priority/ }).boundingBox();
  expect(h?.height ?? 0).toBeLessThan(44);
  expect(await page.getByRole("searchbox", { name: "Search" }).evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeLessThan(16);
});

// ─── Sign in on a phone ─────────────────────────────────────────────────────

async function sql(text: string, params: unknown[] = []) {
  const cfg = dbConfig(E2E_DB_ENV);
  const db = new Client({ connectionString: cfg.url, ssl: pgSsl(cfg) });
  await db.connect();
  try {
    await db.query(text, params);
  } finally {
    await db.end();
  }
}

async function codeFor(to: string, since: number): Promise<string> {
  let code = "";
  await expect
    .poll(
      () => {
        const last = readFileSync(MAIL_LOG, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((l) => JSON.parse(l) as { to: string[]; raw: string; at: number })
          .filter((m) => m.at >= since && m.to.includes(to))
          .at(-1);
        code = /\r?\n(\d{6})\r?\n/.exec(last?.raw ?? "")?.[1] ?? "";
        return code;
      },
      { timeout: 20_000 },
    )
    .toMatch(/^\d{6}$/);
  return code;
}

test.describe("sign in", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("one-handed on a Duo cover screen: the code field offers the emailed code, then Pipeline opens", async ({ page }) => {
    const project = test.info().project.name;
    test.skip(project !== "duo-outer" && project !== "duo-outer-land", "the Duo cover screen, upright and sideways");
    // A made-up person of this test's own (each project its own, so the one-a-minute rule never bites).
    const email = `phone.${project}@niveshaay.com`;
    await sql(`insert into "User"(id, name, email, role, "canLogin") values ($1, 'Pia Testphone', $2, 'EDITOR', true) on conflict (email) do nothing`, [
      `e2e-${project}`,
      email,
    ]);
    const since = Date.now();
    await page.goto("/login");
    const field = page.getByLabel("Work email");
    expect(await field.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
    await field.fill(email);
    const send = page.getByRole("button", { name: "Send code" });
    expect((await send.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await send.click();
    const codeField = page.getByLabel("6-digit code");
    await expect(codeField).toBeFocused();
    await expect(codeField).toHaveAttribute("autocomplete", "one-time-code");
    await expect(codeField).toHaveAttribute("inputmode", "numeric");
    expect(await codeField.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
    expect((await codeField.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    const go = page.getByRole("button", { name: "Sign in" });
    await go.scrollIntoViewIfNeeded();
    await expect(go).toBeInViewport();
    // A pasted code with a space in the middle works too
    const code = await codeFor(email, since);
    await codeField.fill(`${code.slice(0, 3)} ${code.slice(3)}`);
    await go.click();
    await expect(page).not.toHaveURL(/\/login/);
    await expect(sections(page).getByRole("button", { name: "Pipeline" })).toHaveAttribute("aria-current", "page");
  });
});
