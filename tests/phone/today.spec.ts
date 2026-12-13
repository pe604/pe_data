import { expect, test } from "@playwright/test";

// Mobile Phase 6: Today is the phone's landing screen; refresh, pull to refresh, offline banner. Made-up data only.

const project = () => test.info().project.name;
const PHONES = ["phone-390", "phone-360", "duo-outer", "duo-split"];

test("a phone opens on Today; a reload stays where you were; rows open the company", async ({ page }) => {
  test.skip(!PHONES.includes(project()), "touch phones only");
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  const nav = page.getByRole("navigation", { name: "Sections" });
  await expect(nav.getByRole("button", { name: "Today" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: "Priority 1" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Waiting longest" })).toBeVisible();
  // P1 rows are made-up fixture companies; one tap opens the company sheet
  const first = page.locator("section", { has: page.getByRole("heading", { name: "Priority 1" }) }).locator(".td-row").first();
  if (await first.count()) {
    const name = (await first.locator(".td-name").textContent()) ?? "";
    await first.click();
    await expect(page.locator(".drawer.open .pd-name")).toHaveText(name);
    await page.goBack();
    await expect(page.locator(".drawer.open")).toHaveCount(0);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  // A reload in the same tab opens where you were (the pipeline), not Today again
  await page.getByRole("button", { name: "Open the pipeline" }).click();
  await page.reload();
  await expect(page.getByRole("searchbox", { name: "Search" })).toBeVisible();
});

test("tablets and computers still open on the pipeline", async ({ page }) => {
  test.skip(PHONES.includes(project()) || project() === "duo-outer-land", "not a phone");
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toHaveCount(0);
});

test("offline shows a banner; back online it goes", async ({ page, context }) => {
  test.skip(project() !== "phone-390", "once, on a phone");
  await page.goto("/?tab=pipeline");
  await expect(page.getByRole("searchbox", { name: "Search" })).toBeVisible();
  await context.setOffline(true);
  await expect(page.getByRole("status").filter({ hasText: "You're offline" })).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByRole("status").filter({ hasText: "You're offline" })).toHaveCount(0);
});

test("coming back to the app refreshes; pull down at the top refreshes", async ({ page }) => {
  test.skip(project() !== "phone-390", "once, on a phone");
  await page.goto("/?tab=pipeline");
  // The phone layout is set after hydration, when the listeners are attached
  await expect(page.locator("#app[data-nav]")).toHaveCount(1);
  await expect(page.getByRole("searchbox", { name: "Search" })).toBeVisible();
  // visibilitychange back to visible fetches the dashboard again
  let calls = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && r.headers()["next-action"]) calls++;
  });
  // Headless pages under load can report themselves hidden; this is the moment the app comes back to the front.
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(() => calls).toBeGreaterThan(0);
  // Pull to refresh: a touch drag down from the top shows the indicator, then refreshes
  const before = calls;
  await page.evaluate(async () => {
    const t = (y: number) => new Touch({ identifier: 1, target: document.body, clientX: 100, clientY: y });
    document.body.dispatchEvent(new TouchEvent("touchstart", { touches: [t(120)], bubbles: true }));
    document.body.dispatchEvent(new TouchEvent("touchmove", { touches: [t(330)], bubbles: true }));
  });
  await expect(page.getByText("Release to refresh")).toBeVisible();
  await page.evaluate(() => document.body.dispatchEvent(new TouchEvent("touchend", { touches: [], bubbles: true })));
  await expect.poll(() => calls).toBeGreaterThan(before);
});
