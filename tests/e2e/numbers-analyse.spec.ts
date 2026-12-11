import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { E2E_DB_ENV } from "../../playwright.config";
import { dbConfig, pgSsl } from "../../src/lib/db-config";

// The full Numbers page's Analyse view (SPEC §15.17, 2026-12-11), on a made-up company with made-up figures and no
// stored story: Analyse shows the standard charts its figures support, or the empty state.
const CO = "e2e-analyse-co";

test.beforeAll(async () => {
  const cfg = dbConfig(E2E_DB_ENV);
  const db = new Client({ connectionString: cfg.url, ssl: pgSsl(cfg) });
  await db.connect();
  try {
    const user = (await db.query(`select id from "User" limit 1`)).rows[0].id as string;
    await db.query(`delete from "Company" where id = $1`, [CO]);
    await db.query(`insert into "Company"(id, name, stage, status, "createdById", "updatedAt") values ($1, 'Brightline Works', 'NOT_ASSIGNED', 'INVESTED', $2, now())`, [CO, user]);
    const months = ["2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09"];
    const lines: [string, string, string, number[]][] = [
      ["e2e-an-rev", "Revenue from operations", "REV_OPS", [10, 10, 10, 12, 12, 12]],
      ["e2e-an-cogs", "Cost of materials consumed", "COGS", [6, 6, 6, 7, 7, 7]],
      ["e2e-an-ebitda", "EBITDA", "EBITDA", [4, 4, 4, 5, 5, 5]],
    ];
    for (const [i, [id, label, std, vals]] of lines.entries()) {
      await db.query(
        `insert into "MisLine"(id, "companyId", label, key, section, unit, kind, "sortOrder", aliases, std, entity, "updatedAt") values ($1, $2, $3, lower($3), 'P&L', 'INR_CR', 'FLOW', $4, '{}', $5, '', now())`,
        [id, CO, label, i, std],
      );
      for (const [k, m] of months.entries())
        await db.query(`insert into "MisValue"(id, "lineId", period, value, source, "updatedById", "updatedAt") values ($1, $2, $3, $4, 'MIS', $5, now())`, [`${id}-${m}`, id, m, vals[k], user]);
    }
  } finally {
    await db.end();
  }
});

test("numbers | analyse: the switch, Open Analyse, its own address, and Back and Forward", async ({ page }) => {
  await page.goto(`/?view=numbers&co=${CO}`);
  const view = page.getByRole("radiogroup", { name: "View" });
  await expect(view.getByRole("radio", { name: "Numbers" })).toHaveAttribute("aria-checked", "true");
  const nav = page.locator(".np-nav a");
  await expect(nav.last()).toHaveText("Open Analyse");

  // Open Analyse: its own address; the period controls and the section bar go; name and Back to Invested stay
  await nav.last().click();
  await expect(page).toHaveURL(new RegExp(`\\?view=analyse&co=${CO}$`));
  await expect(view.getByRole("radio", { name: "Analyse" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("radiogroup", { name: "Period" })).toHaveCount(0);
  await expect(page.locator(".np-nav")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Brightline Works", level: 2 })).toBeVisible();
  await expect(page.getByRole("button", { name: "Back to Invested" })).toBeVisible();
  await expect(page.locator(".an, .empty").first()).toBeVisible({ timeout: 30_000 });

  // Back and Forward switch between the two
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`view=numbers&co=${CO}`));
  await expect(page.getByRole("radiogroup", { name: "Period" })).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(new RegExp(`view=analyse&co=${CO}`));
  await expect(page.locator(".np-nav")).toHaveCount(0);

  // A refresh keeps Analyse; the switch goes back to Numbers
  await page.reload();
  await expect(view.getByRole("radio", { name: "Analyse" })).toHaveAttribute("aria-checked", "true");
  await view.getByRole("radio", { name: "Numbers" }).click();
  await expect(page).toHaveURL(new RegExp(`view=numbers&co=${CO}`));
  await expect(page.locator("#np-pnl")).toBeVisible();
});
