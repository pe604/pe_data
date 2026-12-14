import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { E2E_DB_ENV } from "../../playwright.config";
import { dbConfig, pgSsl } from "../../src/lib/db-config";
import { openTab } from "./helpers";

// The result maker (SPEC §15.24, 2026-12-14): every control changes the preview. A made-up company with made-up monthly
// figures: revenue with a by-channel breakup that adds up and a by-category one with no figures for the result's
// quarter (can't draw), costs and EBITDA. Nothing is saved: everything pressed is undone, and Save stays off.
const CO = "e2e-rm-co";
const NAME = "Chipcheck Goods";
const Q2_FY26 = ["2025-07", "2025-08", "2025-09"];
const Q1_FY27 = ["2026-04", "2026-05", "2026-06"];
const Q2_FY27 = ["2026-07", "2026-08", "2026-09"];
const REV: Record<string, number> = Object.fromEntries([...Q2_FY26.map((m) => [m, 20]), ...Q1_FY27.map((m) => [m, 25]), ...Q2_FY27.map((m) => [m, 30])]);

test.beforeAll(async () => {
  const cfg = dbConfig(E2E_DB_ENV);
  const db = new Client({ connectionString: cfg.url, ssl: pgSsl(cfg) });
  await db.connect();
  try {
    const user = (await db.query(`select id from "User" limit 1`)).rows[0].id as string;
    await db.query(`delete from "Company" where id = $1`, [CO]);
    await db.query(`insert into "Company"(id, name, stage, status, "createdById", "updatedAt") values ($1, $2, 'NOT_ASSIGNED', 'INVESTED', $3, now())`, [CO, NAME, user]);
    const share = (k: number, months = Object.keys(REV)) => Object.fromEntries(months.map((m) => [m, Math.round((REV[m] ?? 0) * k * 100) / 100]));
    const lines: [string, string, string | null, string, Record<string, number>][] = [
      ["e2e-rm-rev", "Revenue from operations", "REV_OPS", "P&L", share(1)],
      ["e2e-rm-on", "Online", null, "Revenue by channel", share(0.6)],
      ["e2e-rm-st", "Stores", null, "Revenue by channel", share(0.4)],
      ["e2e-rm-bags", "Bags", null, "Revenue by category", share(0.7, Q2_FY26)],
      ["e2e-rm-shoes", "Shoes", null, "Revenue by category", share(0.3, Q2_FY26)],
      ["e2e-rm-cogs", "Cost of goods sold", "COGS", "P&L", share(0.4)],
      ["e2e-rm-mkt", "Marketing", null, "P&L", share(0.1)],
      ["e2e-rm-eb", "EBITDA", "EBITDA", "P&L", share(0.12)],
    ];
    for (const [i, [id, label, std, section, vals]] of lines.entries()) {
      await db.query(
        `insert into "MisLine"(id, "companyId", label, key, section, unit, kind, "sortOrder", aliases, std, entity, "updatedAt") values ($1, $2, $3, lower($3), $4, 'INR_CR', 'FLOW', $5, '{}', $6, '', now())`,
        [id, CO, label, section, i, std],
      );
      for (const [m, v] of Object.entries(vals))
        await db.query(`insert into "MisValue"(id, "lineId", period, value, source, "updatedById", "updatedAt") values ($1, $2, $3, $4, 'MIS', $5, now())`, [`${id}-${m}`, id, m, v, user]);
    }
    for (const [g, kids] of [
      ["e2e-rm-g-ch", ["e2e-rm-on", "e2e-rm-st"]],
      ["e2e-rm-g-cat", ["e2e-rm-bags", "e2e-rm-shoes"]],
    ] as const)
      for (const c of kids)
        await db.query(`insert into "LineLink"(id, "companyId", "groupId", "parentId", "childId", op, sign, source) values ($1, $2, $3, 'e2e-rm-rev', $4, 'SUM', 1, 'MANUAL')`, [`${g}-${c}`, CO, g, c]);
  } finally {
    await db.end();
  }
});

test("result maker: every control changes the preview, and undoing them all leaves nothing to save", async ({ page }) => {
  await page.goto("/");
  await openTab(page, "Invested");
  await page.getByRole("tablist", { name: "Invested views" }).getByRole("tab", { name: "Results" }).click();
  await page.getByLabel("Company", { exact: true }).selectOption({ label: NAME });
  await expect(page.getByLabel("Result quarter")).toHaveValue("FY27-Q2");
  const maker = page.getByLabel("Result maker");
  const preview = page.getByLabel(`Result preview: ${NAME}`);
  const image1 = preview.locator('.rs2[data-image="1"]');
  const image2 = preview.locator('.rs2[data-image="2"]');
  const summary = maker.getByLabel("Image 2 summary");
  const save = page.getByRole("button", { name: "Save for this quarter" });
  await expect(image1).toContainText("90.00");
  await expect(save).toBeDisabled();

  // Mix chips: the one that adds up is on and drawn; pressing it takes Image 2 away (auto: no mix, few tiles), and back.
  const mixes = maker.getByRole("group", { name: "Mix" });
  const channel = mixes.getByRole("button", { name: "Revenue by channel" });
  await expect(channel).toHaveAttribute("aria-pressed", "true");
  await expect(image2).toContainText("Online");
  await expect(summary).toHaveText(/^Image 2: 1 pie/);
  await channel.click();
  await expect(channel).toHaveAttribute("aria-pressed", "false");
  await expect(image2).toHaveCount(0);
  await expect(summary).toHaveText(/^Image 2 off: no mix on/);
  await channel.click();
  await expect(image2).toContainText("Online");

  // The one that can't draw says why, and can't be turned on.
  const category = mixes.getByRole("button", { name: /^Revenue by category: can't draw, no figures for the parts in Q2 FY27$/ });
  await expect(category).toBeDisabled();
  await expect(category).toHaveAttribute("aria-pressed", "false");
  await expect(mixes).toContainText("Can't draw: no figures for the parts in Q2 FY27");

  // Always 1 with a mix on: a note and a one-tap switch to two images.
  await maker.getByRole("group", { name: "Images" }).getByRole("button", { name: "Always 1" }).click();
  await expect(image2).toHaveCount(0);
  await maker.getByRole("button", { name: "Make it two images" }).click();
  await expect(image2).toContainText("Online");
  await maker.getByRole("group", { name: "Images" }).getByRole("button", { name: /^Auto/ }).click();

  // Margin controls: only on shown ₹ rows that aren't revenue; each adds a row (tinted, scrolled to), pressed again it goes.
  const lineRows = maker.getByRole("list", { name: "Image 1 lines" });
  await expect(lineRows.getByRole("button", { name: /^\+ .* for Revenue from operations$/ })).toHaveCount(0);
  await expect(lineRows.getByRole("button", { name: "+ % of revenue for Cost of goods sold" })).toBeVisible();
  const margins = lineRows.getByRole("button", { name: /^\+ (% of revenue|margin) for / });
  const n = await margins.count();
  expect(n).toBeGreaterThanOrEqual(2);
  for (let i = 0; i < n; i++) {
    const b = margins.nth(i);
    const before = await image1.locator("tbody tr").count();
    const was = (await b.getAttribute("aria-pressed")) === "true";
    await b.click();
    await expect(image1.locator("tbody tr")).toHaveCount(was ? before - 1 : before + 1);
    if (!was) await expect(image1.locator("tr.rs2-flash")).toHaveCount(1);
    await b.click();
    await expect(image1.locator("tbody tr")).toHaveCount(before);
  }
  // A hidden row has no margin control.
  const show = lineRows.getByRole("checkbox", { name: "Show Marketing" });
  await show.uncheck();
  await expect(image1.locator("tr", { hasText: "Marketing" })).toHaveCount(0);
  await expect(lineRows.getByRole("button", { name: /^\+ .* for Marketing$/ })).toHaveCount(0);
  await show.check();
  await expect(image1.locator("tr", { hasText: "Marketing" }).first()).toBeVisible();

  // Everything undone: nothing to save.
  await expect(save).toBeDisabled();
  await expect(page.getByLabel("Format status")).toHaveCount(0);
});

test("result maker: a word edited in place on the preview is replaced whole, not mixed with the old text", async ({ page }) => {
  await page.goto("/");
  await openTab(page, "Invested");
  await page.getByRole("tablist", { name: "Invested views" }).getByRole("tab", { name: "Results" }).click();
  await page.getByLabel("Company", { exact: true }).selectOption({ label: NAME });
  const image1 = page.getByLabel(`Result preview: ${NAME}`).locator('.rs2[data-image="1"]');
  // Focus selects the whole label: typing replaces it; Enter saves.
  const label = image1.locator('[data-edit^="row:"]', { hasText: /^Marketing$/ });
  await label.click();
  await page.keyboard.type("Brand spend");
  await page.keyboard.press("Enter");
  const renamed = image1.locator('[data-edit^="row:"]', { hasText: "Brand spend" });
  await expect(renamed).toHaveText("Brand spend");
  // Its margin row follows the shown label.
  await expect(image1.locator('[data-edit^="margin:"]', { hasText: /^Brand spend as % of revenue$/ })).toHaveCount(1);
  // Cmd/Ctrl+A selects only the label, and the new name saves on blur.
  await renamed.click();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Ad spend");
  await page.getByLabel("Result maker").getByRole("heading").first().click();
  await expect(image1.locator('[data-edit^="row:"]', { hasText: /^Ad spend$/ })).toHaveText("Ad spend");
  await expect(image1).not.toContainText("Brand spend");
});
