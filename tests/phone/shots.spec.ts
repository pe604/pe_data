import { expect, test } from "@playwright/test";
import path from "node:path";

// Screenshots for a phase report, with the made-up test data only. Off unless SHOTS=<folder outside the repo>.
const dir = process.env.SHOTS;
const want = ["phone-390", "desk-1280", "fold-inner"];

test("report screenshots", async ({ page }) => {
  const project = test.info().project.name;
  test.skip(!dir || !want.includes(project), "SHOTS not set, or not a report size");
  const shot = (name: string) => page.screenshot({ path: path.join(dir ?? "", `${project}-${name}.png`) });
  await page.goto("/");
  await expect(page.getByRole("searchbox", { name: "Search" })).toBeVisible();
  await page.waitForTimeout(800);
  await shot("pipeline");
  if (project === "desk-1280") return;
  await page.locator(".toolbar").getByRole("button", { name: /^Filters/ }).click();
  await page.waitForTimeout(400);
  await shot("filter-sheet");
  await page.evaluate(() => history.back());
  const menu = project === "fold-inner" ? page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Menu" }) : page.locator("header.top").getByRole("button", { name: "Menu" });
  await menu.click();
  await page.waitForTimeout(400);
  await shot("menu");
  await page.evaluate(() => history.back());
  await page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Funding" }).click();
  await page.waitForTimeout(800);
  await shot("funding");
});

test("report screenshots: company file", async ({ page }) => {
  const project = test.info().project.name;
  test.skip(!dir || !want.includes(project), "SHOTS not set, or not a report size");
  const shot = (name: string) => page.screenshot({ path: path.join(dir ?? "", `${project}-${name}.png`) });
  await page.goto("/");
  const scope = project === "desk-1280" ? page.locator("table.grid") : page.getByRole("list", { name: "Companies" });
  await scope.getByRole("button", { name: "Kestrel Foods", exact: true }).click();
  await page.waitForTimeout(900);
  await shot("company");
  if (project === "desk-1280") return;
  await page.locator(".drawer.open").getByRole("tab", { name: /^Activity/ }).click();
  await page.waitForTimeout(800);
  await shot("company-activity");
  await page.locator(".drawer.open").getByRole("button", { name: "More actions" }).click();
  await page.waitForTimeout(500);
  await shot("company-more");
});

test("report screenshots: invested", async ({ page }) => {
  const project = test.info().project.name;
  test.skip(!dir || !want.includes(project), "SHOTS not set, or not a report size");
  const shot = (name: string) => page.screenshot({ path: path.join(dir ?? "", `${project}-${name}.png`) });
  await page.goto("/?tab=invested");
  await page.waitForTimeout(900);
  await shot("portfolio");
  if (project !== "desk-1280") {
    await page.getByRole("tab", { name: "Quarterly", exact: true }).click();
    await page.waitForTimeout(900);
    await shot("quarterly");
    await page.getByRole("tab", { name: "Meetings", exact: true }).click();
    await page.waitForTimeout(900);
    await shot("meetings");
  }
  await page.goto("/?view=numbers&co=e2e-mokobara");
  await page.waitForTimeout(1500);
  await shot("numbers");
});

test("report screenshots: events, thesis, add company", async ({ page }) => {
  const project = test.info().project.name;
  test.skip(!dir || !want.includes(project), "SHOTS not set, or not a report size");
  const shot = (name: string) => page.screenshot({ path: path.join(dir ?? "", `${project}-${name}.png`) });
  await page.goto("/?view=thesis");
  await page.waitForTimeout(1200);
  await shot("thesis");
  await page.goto("/");
  await page.waitForTimeout(600);
  if (project === "desk-1280") await page.getByRole("tab", { name: "Events" }).click();
  else await page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Events" }).click();
  await page.waitForTimeout(1200);
  await shot("events");
  await page.locator("header.top").getByRole("button", { name: "Add company" }).click();
  await page.waitForTimeout(700);
  await shot("add-company");
});

test.describe("signed out", () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  test("report screenshot: sign in", async ({ page }) => {
    const project = test.info().project.name;
    test.skip(!dir || !["phone-390", "duo-outer", "duo-outer-land"].includes(project), "SHOTS not set");
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await page.screenshot({ path: path.join(dir ?? "", `${project}-signin.png`) });
  });
});
