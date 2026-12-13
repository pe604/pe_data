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
  await page.locator(".toolbar").getByRole("button", { name: /^Priority/ }).click();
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
