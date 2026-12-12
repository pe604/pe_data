import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { E2E_DB_ENV } from "../../playwright.config";
import { dbConfig, pgSsl } from "../../src/lib/db-config";

// Numbers → Money flow (2026-12-11), on a made-up company with made-up figures: revenue and an EBITDA line, and a
// stored money flow map (AppSetting "moneyflow:<id>") naming lines the company doesn't have. The section still shows
// (never a blank page) and lists the lines it couldn't find as a data issue.
const CO = "e2e-flow-co";
const MAP = {
  model: "manufacturer",
  revenue: ["Revenue from operations"],
  splits: [],
  steps: [{ block: "Materials", after: "EBITDA", role: "variable", parts: [{ name: "Materials", lines: ["Raw materials"] }] }],
  ebitda: "Adjusted EBITDA",
  ebitdaLabel: "Adjusted EBITDA",
  below: [],
};

test.beforeAll(async () => {
  const cfg = dbConfig(E2E_DB_ENV);
  const db = new Client({ connectionString: cfg.url, ssl: pgSsl(cfg) });
  await db.connect();
  try {
    const user = (await db.query(`select id from "User" limit 1`)).rows[0].id as string;
    await db.query(`delete from "Company" where id = $1`, [CO]);
    await db.query(`insert into "Company"(id, name, stage, status, "createdById", "updatedAt") values ($1, 'Flowline Works', 'NOT_ASSIGNED', 'INVESTED', $2, now())`, [CO, user]);
    const months = ["2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09"];
    const lines: [string, string, string, number[]][] = [
      ["e2e-flow-rev", "Revenue from operations", "REV_OPS", [10, 10, 10, 12, 12, 12]],
      ["e2e-flow-ebitda", "EBITDA", "EBITDA", [2, 2, 2, 3, 3, 3]],
    ];
    for (const [i, [id, label, std, vals]] of lines.entries()) {
      await db.query(
        `insert into "MisLine"(id, "companyId", label, key, section, unit, kind, "sortOrder", aliases, std, entity, "updatedAt") values ($1, $2, $3, lower($3), 'P&L', 'INR_CR', 'FLOW', $4, '{}', $5, '', now())`,
        [id, CO, label, i, std],
      );
      for (const [k, m] of months.entries())
        await db.query(`insert into "MisValue"(id, "lineId", period, value, source, "updatedById", "updatedAt") values ($1, $2, $3, $4, 'MIS', $5, now())`, [`${id}-${m}`, id, m, vals[k], user]);
    }
    await db.query(`insert into "AppSetting"(key, value, "updatedAt") values ($1, $2, now()) on conflict (key) do update set value = $2`, [`moneyflow:${CO}`, JSON.stringify(MAP)]);
  } finally {
    await db.end();
  }
});

test("money flow: its own section after key figures, a headline, and a data issue when it can't tie", async ({ page }) => {
  await page.goto(`/?view=numbers&co=${CO}`);
  const nav = page.locator(".np-nav a");
  await expect(nav.nth(0)).toHaveText("Key figures");
  await expect(nav.nth(1)).toHaveText("Money flow");
  await expect(nav.nth(2)).toHaveText("Profit & loss");
  const sec = page.locator("#np-flow");
  await expect(sec.locator(".mf-h")).toHaveText("Q2 FY27: ₹36.0 Cr in");
  await expect(sec.locator(".mf-tie")).toContainText("Data issue");
  await expect(sec.locator(".mf-issues")).toContainText("No cost lines have a figure for this period");
  await expect(sec.locator(".mf-issues")).toContainText('No line called "Adjusted EBITDA"');
  // Its own picker; Monthly uses the quarter of the month picked
  await sec.getByRole("combobox").selectOption({ label: "Q1 FY27" });
  await expect(sec.locator(".mf-h")).toHaveText("Q1 FY27: ₹30.0 Cr in");
  await page.getByRole("radio", { name: "Monthly" }).click();
  await expect(sec.locator(".mf-h")).toContainText("Q2 FY27");
});

// Revenue that opens two ways (2026-12-12), on a second made-up company: + Revenue offers by category (first) and by
// channel as a floating list on hover; the chosen one opens, and the list switches it until Revenue is closed.
const CO2 = "e2e-flow-two";
const MAP2 = {
  model: "d2c_brand",
  revenue: ["Revenue from operations"],
  splits: [
    { kind: "mix", label: "Revenue by channel", parts: [{ name: "Online", lines: ["Online"] }, { name: "Stores", lines: ["Stores"] }] },
    { kind: "category", label: "Revenue by category", parts: [{ name: "Bags", lines: ["Bags"] }, { name: "Shoes", lines: ["Shoes"] }] },
  ],
  steps: [{ block: "Materials", after: "EBITDA", role: "variable", parts: [{ name: "Materials", lines: ["Raw materials"] }] }],
  ebitda: "EBITDA",
  ebitdaLabel: "EBITDA",
  below: [],
};

test("money flow: revenue that opens two ways offers the choice, by category first", async ({ page }) => {
  const cfg = dbConfig(E2E_DB_ENV);
  const db = new Client({ connectionString: cfg.url, ssl: pgSsl(cfg) });
  await db.connect();
  try {
    const user = (await db.query(`select id from "User" limit 1`)).rows[0].id as string;
    await db.query(`delete from "Company" where id = $1`, [CO2]);
    await db.query(`insert into "Company"(id, name, stage, status, "createdById", "updatedAt") values ($1, 'Twoway Goods', 'NOT_ASSIGNED', 'INVESTED', $2, now())`, [CO2, user]);
    const lines: [string, string, string | null, number][] = [
      ["e2e-two-rev", "Revenue from operations", "REV_OPS", 10],
      ["e2e-two-online", "Online", null, 4],
      ["e2e-two-stores", "Stores", null, 6],
      ["e2e-two-bags", "Bags", null, 7],
      ["e2e-two-shoes", "Shoes", null, 3],
      ["e2e-two-raw", "Raw materials", null, 8],
      ["e2e-two-ebitda", "EBITDA", "EBITDA", 2],
    ];
    for (const [i, [id, label, std, v]] of lines.entries()) {
      await db.query(
        `insert into "MisLine"(id, "companyId", label, key, section, unit, kind, "sortOrder", aliases, std, entity, "updatedAt") values ($1, $2, $3, lower($3), 'P&L', 'INR_CR', 'FLOW', $4, '{}', $5, '', now())`,
        [id, CO2, label, i, std],
      );
      for (const m of ["2026-04", "2026-05", "2026-06"])
        await db.query(`insert into "MisValue"(id, "lineId", period, value, source, "updatedById", "updatedAt") values ($1, $2, $3, $4, 'MIS', $5, now())`, [`${id}-${m}`, id, m, v, user]);
    }
    await db.query(`insert into "AppSetting"(key, value, "updatedAt") values ($1, $2, now()) on conflict (key) do update set value = $2`, [`moneyflow:${CO2}`, JSON.stringify(MAP2)]);
  } finally {
    await db.end();
  }

  await page.goto(`/?view=numbers&co=${CO2}`);
  const sec = page.locator("#np-flow");
  await expect(sec.locator(".mf-tie")).toContainText("✓");
  const rev = sec.getByRole("button", { name: /^.?\s*Revenue$/ });
  const ways = sec.getByRole("radiogroup", { name: "Break revenue down" });
  const way = (name: string) => ways.getByRole("radio", { name });
  // the ways show beside + Revenue without hovering, none picked while revenue is closed
  await expect(ways.getByRole("radio")).toHaveText(["By category", "By channel"]);
  await expect(ways.getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(rev).toHaveAttribute("aria-pressed", "false");
  // a way picked opens revenue that way
  await way("By channel").click();
  await expect(rev).toHaveAttribute("aria-pressed", "true");
  await expect(way("By channel")).toHaveAttribute("aria-checked", "true");
  await expect(sec.locator(".mf-chart")).toBeVisible();
  await way("By category").click();
  await expect(way("By category")).toHaveAttribute("aria-checked", "true");
  await expect(way("By channel")).toHaveAttribute("aria-checked", "false");
  // − Revenue closes it; + Revenue opens it by category first
  await rev.click();
  await expect(rev).toHaveAttribute("aria-pressed", "false");
  await expect(ways.getByRole("radio", { checked: true })).toHaveCount(0);
  await rev.click();
  await expect(way("By category")).toHaveAttribute("aria-checked", "true");
  // by keyboard too
  await way("By channel").focus();
  await page.keyboard.press("Enter");
  await expect(way("By channel")).toHaveAttribute("aria-checked", "true");
});
