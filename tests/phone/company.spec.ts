import { expect, test, type Page } from "./fixture";
import { Client } from "pg";
import { E2E_DB_ENV } from "../../playwright.config";
import { dbConfig, pgSsl } from "../../src/lib/db-config";

// Mobile Phase 2: the company sheet on phones, foldables and tablets. Made-up companies only.

const project = () => test.info().project.name;
const phoneLayout = () => !project().startsWith("desk-") && project() !== "ipad-13-land";
const sheet = (page: Page) => page.locator(".sheet-root [role=dialog]");
const list = (page: Page) => page.getByRole("list", { name: "Companies" });
const drawer = (page: Page) => page.locator(".drawer.open");

async function idOf(name: string): Promise<string> {
  const cfg = dbConfig(E2E_DB_ENV);
  const db = new Client({ connectionString: cfg.url, ssl: pgSsl(cfg) });
  await db.connect();
  try {
    const r = await db.query<{ id: string }>(`select id from "Company" where name = $1 limit 1`, [name]);
    return r.rows[0]?.id ?? "";
  } finally {
    await db.end();
  }
}

async function addCompany(page: Page, name: string) {
  await page.locator("header.top").getByRole("button", { name: "Add company" }).click();
  await sheet(page).getByRole("button", { name: "Add to Pipeline" }).click();
  await sheet(page).getByLabel("Company name").fill(name);
  await sheet(page).getByRole("button", { name: "Continue" }).click();
  await sheet(page).getByRole("button", { name: "Add to pipeline" }).click();
  await expect(page.getByRole("status")).toContainText(name);
}

async function deleteOpen(page: Page, name: string) {
  await drawer(page).getByRole("button", { name: "More actions" }).click();
  await sheet(page).getByRole("button", { name: "Delete", exact: true }).click();
  await sheet(page).getByLabel("Reason for deleting").fill("Made-up test entry");
  await sheet(page).getByRole("button", { name: "Delete permanently" }).click();
  await expect(page.getByRole("status")).toContainText(`${name} was deleted.`);
}

test("the sheet fills the screen: band header, meta line, four tabs and the action bar", async ({ page }) => {
  test.skip(!phoneLayout(), "phone layouts only");
  await page.goto("/");
  await list(page).getByRole("button", { name: "Kestrel Foods", exact: true }).click();
  const d = drawer(page);
  await expect(d.locator(".pd-name")).toHaveText("Kestrel Foods");
  await expect(d.locator(".pd-meta").first()).toContainText("P2 · Internal Discussion");
  await expect(d.getByRole("tab")).toHaveText([/^Overview/, /^Read/, /^Activity/, /^Files/]);
  const bar = d.getByRole("toolbar", { name: "Company actions" });
  await expect(bar.getByRole("button", { name: /^Stage: / })).toBeVisible();
  await expect(bar.getByRole("button", { name: /^Priority: / })).toBeVisible();
  await expect(bar.getByRole("button", { name: "Comment" })).toBeVisible();
  // Full screen, the bar inside it, every bar button at least 44px tall
  const box = await d.boundingBox();
  const vp = page.viewportSize();
  // Full width on phones; beside the list (right edge on the screen's edge) on unfolded foldables and tablets (Phase 3)
  if (await page.locator("#app[data-pane]").count()) {
    await expect.poll(async () => Math.round(((await d.boundingBox())?.x ?? 0) + ((await d.boundingBox())?.width ?? 0))).toBe(vp?.width ?? 0);
    expect(box?.width ?? 0).toBeLessThan((vp?.width ?? 0) * 0.7);
  } else expect(box?.width ?? 0).toBeCloseTo(vp?.width ?? 0, 0);
  for (const b of await bar.getByRole("button").all()) expect((await b.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  // Measured once the sheet has finished sliding up
  await expect
    .poll(async () => {
      const b = await bar.boundingBox();
      return (b?.y ?? 9999) + (b?.height ?? 0);
    })
    .toBeLessThanOrEqual((vp?.height ?? 0) + 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test("open a company, change its stage and comment: 3 taps to the new stage, 2 more and the text to comment", async ({ page }) => {
  test.skip(project() !== "phone-390", "once, on a phone");
  const name = `Sheetstage ${Date.now().toString(36).slice(-5)}`;
  await page.goto("/");
  await addCompany(page, name);
  await page.keyboard.press("Escape"); // close the company, if adding opened it
  await expect(drawer(page)).toHaveCount(0);

  let taps = 0;
  await list(page).getByRole("button", { name, exact: true }).click();
  taps++;
  await drawer(page).getByRole("button", { name: /^Stage: / }).click();
  taps++;
  await sheet(page).getByRole("button", { name: "Scuttlebutt" }).click();
  taps++;
  expect(taps).toBeLessThanOrEqual(3);
  await expect(drawer(page).getByRole("button", { name: "Stage: Scuttlebutt" })).toBeVisible();

  await drawer(page).getByRole("button", { name: "Comment", exact: true }).click();
  taps++;
  // The composer sits above the keyboard: its field and Add button are on screen
  const field = sheet(page).getByLabel("New comment");
  await expect(field).toBeFocused();
  await field.fill("A made-up comment from a phone");
  await sheet(page).getByRole("button", { name: "Add comment" }).click();
  taps++;
  expect(taps).toBeLessThanOrEqual(5);
  await expect(page.getByRole("status")).toContainText("Comment added.");
  await expect(sheet(page)).toHaveCount(0);

  // Activity: the comment and the stage change together, newest first
  await drawer(page).getByRole("tab", { name: /^Activity/ }).click();
  const items = drawer(page).getByRole("list", { name: "Activity" }).locator("li");
  await expect(items.first()).toContainText("A made-up comment from a phone");
  await expect(drawer(page).getByRole("list", { name: "Activity" })).toContainText("Scuttlebutt");

  await page.reload();
  await expect(list(page).locator("li", { hasText: name }).getByRole("button", { name: `Stage for ${name}: Scuttlebutt` })).toBeVisible();
  await list(page).getByRole("button", { name, exact: true }).click();
  await deleteOpen(page, name);
});

test("assign PE from the More sheet: the picker opens, the name saves and the stage moves to Call Pending", async ({ page }) => {
  test.skip(!["phone-390", "fold-inner"].includes(project()), "once on a phone, once on a two-pane size");
  const name = `Sheetassign ${Date.now().toString(36).slice(-5)}`;
  await page.goto("/");
  await addCompany(page, name);
  if (!(await drawer(page).count())) await list(page).getByRole("button", { name, exact: true }).click();
  const d = drawer(page);
  await expect(d.locator(".pd-name")).toHaveText(name);
  await d.getByRole("button", { name: "More actions" }).click();
  await sheet(page).getByRole("button", { name: "Assign PE" }).click();
  const input = page.getByRole("textbox", { name: "Assigned PE" });
  await expect(input).toBeVisible();
  await input.fill("keyurr");
  await input.press("Enter");
  await page.getByRole("button", { name: "Done" }).click();
  await expect(d.locator(".pd-meta").first()).toContainText("K");
  await expect(d.getByRole("toolbar", { name: "Company actions" }).getByRole("button", { name: "Stage: Call Pending" })).toBeVisible();
  // Saved on the server, not only on screen
  await page.reload();
  const id = await idOf(name);
  expect(id).not.toBe("");
  await page.goto(`/?open=${id}`);
  await d.getByRole("button", { name: "More actions" }).click();
  await expect(sheet(page).getByRole("button", { name: "Change assigned PE" })).toBeVisible();
  await sheet(page).getByRole("button", { name: "Delete", exact: true }).click();
  await sheet(page).getByLabel("Reason for deleting").fill("Made-up test entry");
  await sheet(page).getByRole("button", { name: "Delete permanently" }).click();
  await expect(page.getByRole("status")).toContainText(`${name} was deleted.`);
});

test("back closes the top sheet, then the company, and stays in the app", async ({ page }) => {
  test.skip(!phoneLayout(), "phone layouts only");
  await page.goto("/");
  const url = page.url();
  await list(page).getByRole("button", { name: "Kestrel Foods", exact: true }).click();
  await expect(drawer(page)).toHaveCount(1);
  await drawer(page).getByRole("button", { name: /^Priority: / }).click();
  await expect(sheet(page)).toBeVisible();
  await page.goBack();
  await expect(sheet(page)).toHaveCount(0);
  await expect(drawer(page)).toHaveCount(1);
  await page.goBack();
  await expect(drawer(page)).toHaveCount(0);
  await expect(list(page)).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(new URL(url).pathname);
});

test("links with the old tab names open the tab that now holds them", async ({ page }) => {
  test.skip(!phoneLayout(), "phone layouts only");
  const id = await idOf("Kestrel Foods");
  expect(id).not.toBe("");
  const cases: [string, RegExp][] = [
    ["comments", /^Activity/],
    ["history", /^Activity/],
    ["materials", /^Files/],
    ["files", /^Files/],
    ["read", /^Read/],
    ["overview", /^Overview/],
  ];
  for (const [t, want] of cases) {
    await page.goto(`/?open=${id}&tab=${t}`);
    await expect(drawer(page).getByRole("tab", { selected: true }), `tab=${t}`).toHaveText(want);
  }
});

test("the Read tab on a phone: the findings show, later sections fold away", async ({ page }) => {
  test.skip(project() !== "phone-390", "once, on a phone");
  await page.goto("/");
  await list(page).getByRole("button", { name: "Kestrel Foods", exact: true }).click();
  await drawer(page).getByRole("tab", { name: /^Read/ }).click();
  const toggles = drawer(page).locator(".rd-part-h button");
  if ((await toggles.count()) === 0) return; // no read loaded for this made-up company
  const first = toggles.first();
  await expect(first).toHaveAttribute("aria-expanded", "false");
  await first.click();
  await expect(first).toHaveAttribute("aria-expanded", "true");
});

test("on a computer the company file is the desktop drawer", async ({ page }) => {
  test.skip(!project().startsWith("desk-"), "desktop only");
  await page.goto("/");
  await page.getByRole("button", { name: "Kestrel Foods", exact: true }).first().click();
  await expect(drawer(page)).not.toHaveClass(/drawer-phone/);
  await expect(drawer(page).locator(".pd-bar")).toHaveCount(0);
  await expect(drawer(page).getByRole("tab", { name: /^Summary/ })).toBeVisible();
});
