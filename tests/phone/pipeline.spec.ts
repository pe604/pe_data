import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import { E2E_DB_ENV } from "../../playwright.config";
import { dbConfig, pgSsl } from "../../src/lib/db-config";

// Mobile Phase 1: the Pipeline and Rejected lists on phones, foldables and tablets. Made-up companies only.

const phoneLayout = () => !test.info().project.name.startsWith("desk-") && test.info().project.name !== "ipad-13-land";
const sheet = (page: Page) => page.locator(".sheet-root [role=dialog]");
const list = (page: Page) => page.getByRole("list", { name: "Companies" });
const sideways = (page: Page) => page.evaluate(() => (document.scrollingElement?.scrollWidth ?? 0) - window.innerWidth);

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

test("the stage ladder is one row of six bars rising strictly left to right, and fits with no sideways scroll", async ({ page }) => {
  test.skip(!phoneLayout(), "phone layouts only");
  await page.goto("/");
  const bars = page.getByRole("group", { name: "Stages" }).locator(".lad");
  await expect(bars).toHaveCount(6);
  const boxes = await bars.evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => ({ x: r.x, h: r.height, bottom: r.bottom })));
  for (let i = 1; i < 6; i++) {
    expect(boxes[i].h, `bar ${i} taller than bar ${i - 1}`).toBeGreaterThan(boxes[i - 1].h);
    expect(boxes[i].x).toBeGreaterThan(boxes[i - 1].x); // one row, left to right
    expect(Math.abs(boxes[i].bottom - boxes[0].bottom)).toBeLessThan(1); // on one baseline
  }
  // The full stage name stays in the accessible name; tapping filters by that stage.
  const first = page.getByRole("button", { name: /^Not Assigned: \d+$/ });
  await expect(first).toBeVisible();
  await page.getByRole("button", { name: /^Internal Discussion: \d+$/ }).click();
  await expect(page).toHaveURL(/stage=INTERNAL_DISCUSSION/);
  expect(await sideways(page)).toBeLessThanOrEqual(0);
});

test("rows: name and priority, AI view and stage, next step, days waiting; no native selects", async ({ page }) => {
  test.skip(!phoneLayout(), "phone layouts only");
  await page.goto("/");
  const row = list(page).locator("li", { hasText: "Kestrel Foods" });
  await expect(row.getByRole("button", { name: "Kestrel Foods", exact: true })).toBeVisible();
  await expect(row.getByRole("button", { name: /^Priority for Kestrel Foods/ })).toHaveText("P2");
  await expect(row.getByRole("button", { name: /^Stage for Kestrel Foods: Internal Discussion/ })).toBeVisible();
  await expect(row).toContainText("d waiting");
  await expect(list(page).locator("select")).toHaveCount(0);
  // Rows are dense: a row with no next step is about an eighth of a phone screen; with two lines of next step, still under 120px.
  const h = (await row.boundingBox())?.height ?? 999;
  expect(h).toBeLessThan(100);
  for (const r of await list(page).locator("li.drow").all()) expect((await r.boundingBox())?.height ?? 0).toBeLessThan(120);
  // Anywhere else on the row opens the company
  await row.locator(".dr-foot").click();
  await expect(page.locator(".drawer.open .dh-name")).toHaveText("Kestrel Foods");
});

test("change a deal's stage from the list in 3 taps or fewer, and it saves", async ({ page }) => {
  test.skip(test.info().project.name !== "phone-390", "once, on a phone");
  const name = `Ladderco ${Date.now().toString(36).slice(-5)}`;
  await page.goto("/");
  await page.locator("header.top").getByRole("button", { name: "Add company" }).click();
  await sheet(page).getByRole("button", { name: "Add to Pipeline" }).click();
  await sheet(page).getByLabel("Company name").fill(name);
  await sheet(page).getByRole("button", { name: "Continue" }).click();
  await sheet(page).getByRole("button", { name: "Add to pipeline" }).click();
  await expect(page.getByRole("status")).toContainText(name);
  await page.keyboard.press("Escape"); // close the company, if adding opened it

  const row = list(page).locator("li", { hasText: name });
  let taps = 0;
  await row.getByRole("button", { name: new RegExp(`^Stage for ${name}`) }).click();
  taps++;
  await sheet(page).getByRole("button", { name: "Scuttlebutt" }).click();
  taps++;
  expect(taps).toBeLessThanOrEqual(3);
  await expect(row.getByRole("button", { name: `Stage for ${name}: Scuttlebutt` })).toBeVisible();
  // Priority the same way: two taps
  await row.getByRole("button", { name: new RegExp(`^Priority for ${name}`) }).click();
  await sheet(page).getByRole("button", { name: "P3" }).click();
  await expect(row.getByRole("button", { name: `Priority for ${name}: P3` })).toBeVisible();
  await page.reload();
  await expect(list(page).locator("li", { hasText: name }).getByRole("button", { name: `Stage for ${name}: Scuttlebutt` })).toBeVisible();

  // Clean up: delete it, so no other test's counts move.
  await list(page).getByRole("button", { name, exact: true }).click();
  await page.locator(".drawer.open").getByRole("button", { name: "More actions" }).click();
  await sheet(page).getByRole("button", { name: "Delete", exact: true }).click();
  await sheet(page).getByLabel("Reason for deleting").fill("Made-up test entry");
  await sheet(page).getByRole("button", { name: "Delete permanently" }).click();
  await expect(page.getByRole("status")).toContainText(`${name} was deleted.`);
});

test("filters live in one sheet; it applies, and active filters show as chips that remove", async ({ page }) => {
  test.skip(!phoneLayout(), "phone layouts only");
  await page.goto("/");
  await page.locator(".toolbar").getByRole("button", { name: /^Filters/ }).click();
  const s = sheet(page);
  await expect(s.getByRole("heading", { name: "Filters" })).toBeVisible();
  // Sections in order
  const titles = await s.locator("summary > span:first-child").allTextContents();
  expect(titles.slice(0, 5)).toEqual(["Priority", "Stage", "Sector", "Theme", "Highlights"]);
  expect(titles.at(-1)).toBe("Date received");
  await s.locator("summary", { hasText: "Priority" }).click();
  await s.locator("label.ck", { hasText: "P1" }).click();
  const show = s.getByRole("button", { name: /^Show \d+ deals?$/ });
  await expect(show).toBeVisible();
  await show.click();
  await expect(sheet(page)).toHaveCount(0);
  const chip = page.getByRole("button", { name: "Remove filter P1" });
  await expect(chip).toBeVisible();
  for (const p of await list(page).getByRole("button", { name: /^Priority for / }).allTextContents()) expect(p).toBe("P1");
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  await chip.click();
  await expect(chip).toHaveCount(0);
  await expect(page).not.toHaveURL(/priority=/);
});

test("sort opens a sheet of this tab's sorts", async ({ page }) => {
  test.skip(!phoneLayout(), "phone layouts only");
  await page.goto("/");
  await page.locator(".toolbar").getByRole("button", { name: /^Sort: / }).click();
  await sheet(page).getByRole("button", { name: /^Company A–Z/ }).click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(page.locator(".toolbar").getByRole("button", { name: "Sort: Company A–Z" })).toBeVisible();
});

test("PE row is chips: initials, first name and count; Manage and WhatsApp are in the menu", async ({ page }) => {
  test.skip(!phoneLayout(), "phone layouts only");
  await page.goto("/");
  const pe = page.getByRole("group", { name: "PE team" });
  await expect(pe.getByRole("button", { name: /^Keyur: \d+$/ })).toBeVisible();
  await expect(pe.getByRole("button", { name: "Manage" })).toHaveCount(0);
  await expect(pe.getByRole("button", { name: "WhatsApp" })).toHaveCount(0);
});

test("scrolling folds the ladder into a slim bar that goes back to the top", async ({ page }) => {
  test.skip(!["phone-390", "phone-360"].includes(test.info().project.name), "phones");
  await page.goto("/");
  await expect(page.locator(".fold-bar")).toHaveCount(0);
  await page.evaluate(() => window.scrollTo({ top: 600 }));
  const bar = page.locator(".fold-bar");
  // Only when the page is long enough to scroll that far
  if ((await page.evaluate(() => window.scrollY)) > 400) {
    await expect(bar).toBeVisible();
    await expect(bar).toHaveText(/^\d+ live · \d+ in DD/);
    await bar.click();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(5);
  }
});

test("Rejected shows 50 rows, then the next 50, each with its reason and date", async ({ page }) => {
  test.skip(test.info().project.name !== "phone-390", "once, on a phone");
  // 60 made-up rejected companies for this test only, removed after.
  await sql(
    `insert into "Company"(id, name, stage, status, "dateReceived", "exitAt", "exitStage", "rejectReason", "createdById", "updatedAt")
     select 'e2e-rj-' || g, 'Made-up Reject ' || lpad(g::text, 2, '0'), 'CALL_PENDING', 'REJECTED', current_date - 90, current_date - g, 'CALL_PENDING', 'A made-up reason ' || g, 'e2e-seed', now()
     from generate_series(1, 60) g on conflict (id) do nothing`,
  );
  try {
    await page.goto("/?tab=rejected");
    const rows = list(page).locator("li.drow");
    await expect(rows).toHaveCount(50);
    const mine = rows.filter({ hasText: "Made-up Reject" }).first();
    await expect(mine).toContainText(/Rejected \d+ \w{3} \d{4}/);
    await expect(mine).toContainText("A made-up reason");
    await expect(mine.locator(".dr-stage")).toHaveCount(0);
    // Scrolling to the end loads the rest (the button is the fallback)
    await list(page).locator(".dr-more").scrollIntoViewIfNeeded();
    await expect.poll(() => rows.count()).toBeGreaterThan(50);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  } finally {
    await sql(`delete from "Company" where id like 'e2e-rj-%'`);
  }
});
