import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { E2E_DB_ENV } from "../../playwright.config";
import { dbConfig, pgSsl } from "../../src/lib/db-config";

// Mobile Phase 6: Today is the phone's landing screen; refresh, pull to refresh, offline banner. Made-up data only.

const project = () => test.info().project.name;
const PHONES = ["phone-390", "phone-360", "duo-outer", "duo-split"];

test("a phone opens on Today; a reload stays where you were; rows open the company", async ({ page }) => {
  test.skip(!PHONES.includes(project()), "touch phones only");
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  const nav = page.getByRole("navigation", { name: "Sections" });
  await expect(nav.getByRole("button", { name: "Today" })).toHaveAttribute("aria-current", "page");
  // The personal view (SPEC §15.26): your pipeline and portfolio first, the team's lists folded below
  await expect(page.getByRole("heading", { name: "Your pipeline" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your portfolio" })).toBeVisible();
  await page.getByText("Team: priority 1, waiting longest, new this week").click();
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

// SPEC §15.26: Today for each person. Made-up people and companies only; everything is put back afterwards.
test("Today per person: personal pipeline and portfolio, the founder view, the shared view and View as", async ({ page }) => {
  test.skip(project() !== "phone-390", "once, on a phone");
  const cfg = dbConfig(E2E_DB_ENV);
  const db = new Client({ connectionString: cfg.url, ssl: pgSsl(cfg) });
  await db.connect();
  const sql = (q: string, v: unknown[] = []) => db.query(q, v);
  const ids = `('e2e-home-a', 'e2e-home-b', 'e2e-home-c', 'e2e-home-i')`;
  const reset = async () => {
    await sql(`update "User" set "teamMemberId" = null where id = 'e2e-person'`);
    await sql(`delete from "AppSetting" where key = 'home:views'`);
    await sql(`delete from "Company" where id in ${ids}`);
    await sql(`delete from "TeamMember" where id in ('e2e-home-pe', 'e2e-home-via')`);
  };
  const openToday = async () => {
    await page.goto("/?tab=pipeline");
    await page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Today" }).click();
    await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  };
  const sec = (name: string) => page.locator("section", { has: page.getByRole("heading", { name, exact: true }) });
  const note = page.getByText("Your login isn't linked to a team name yet");
  try {
    await reset();
    await sql(
      `insert into "TeamMember"(id, name, "nameKey", "inPe", "inVia") values ('e2e-home-pe', 'Tamsin Hometest', 'tamsin hometest', true, false),
         ('e2e-home-via', 'Orrin Viasir', 'orrin viasir', false, true)`,
    );
    await sql(
      `insert into "Company"(id, name, stage, status, priority, "dateReceived", "createdById", "updatedAt")
       values ('e2e-home-a', 'Quillon Mills', 'CALL_PENDING', 'PIPELINE', null, current_date - 5, 'e2e-seed', now()),
              ('e2e-home-b', 'Brindle Works', 'CALL_PENDING', 'PIPELINE', null, current_date - 3, 'e2e-seed', now()),
              ('e2e-home-c', 'Copperline Labs', 'DUE_DILIGENCE', 'PIPELINE', null, current_date - 60, 'e2e-seed', now()),
              ('e2e-home-i', 'Larkspur Tools', 'NOT_ASSIGNED', 'INVESTED', null, null, 'e2e-seed', now())`,
    );
    await sql(
      `insert into "CompanyPerson"("companyId", "teamMemberId", role, position) values ('e2e-home-a', 'e2e-home-pe', 'PE', 0),
         ('e2e-home-b', 'e2e-home-via', 'VIA', 0), ('e2e-home-i', 'e2e-home-pe', 'PE', 0)`,
    );
    // Copperline Labs reached Due Diligence three days ago (stored as UTC, as the app stores times)
    await sql(
      `insert into "AuditLog"(id, "companyId", "actorId", field, "fromValue", "toValue", at)
       values ('e2e-home-aud', 'e2e-home-c', 'e2e-seed', 'stage', 'Allocation', 'Due Diligence', (now() at time zone 'utc') - interval '3 days')`,
    );

    // Not linked: Today says so
    await openToday();
    await expect(note).toBeVisible();

    // Linked to a PE name: its pipeline deal by stage and its portfolio company; the Via-only deal isn't there
    await sql(`update "User" set "teamMemberId" = 'e2e-home-pe' where id = 'e2e-person'`);
    await openToday();
    await expect(note).toHaveCount(0);
    const pipe = sec("Your pipeline");
    await expect(pipe.getByRole("heading", { name: "Call Pending" })).toBeVisible();
    await expect(pipe.getByRole("button", { name: /Quillon Mills/ })).toContainText("5 d waiting");
    await expect(pipe.getByRole("button", { name: /Brindle Works/ })).toHaveCount(0);
    await expect(sec("Your portfolio").getByRole("button", { name: /Larkspur Tools/ })).toContainText("No updates yet");
    await expect(page.getByRole("combobox", { name: "View as" })).toHaveCount(0);

    // A founder linked to a Via name: decisions due, this week, and the deals they brought in
    await sql(`update "User" set "teamMemberId" = 'e2e-home-via' where id = 'e2e-person'`);
    await sql(`insert into "AppSetting"(key, value, "updatedAt") values ('home:views', '{"e2e-person":"founder"}', now())`);
    await openToday();
    await expect(sec("Decisions due").getByRole("button", { name: /Copperline Labs/ })).toContainText("Due Diligence · 3 d at this stage");
    await expect(sec("This week").getByRole("button", { name: /Copperline Labs/ })).toContainText("Moved to Due Diligence");
    await expect(sec("This week").getByRole("button", { name: /Brindle Works/ })).toContainText("New");
    await expect(sec("Your deals").getByRole("button", { name: /Brindle Works/ })).toBeVisible();
    await expect(sec("Your deals").getByRole("button", { name: /Quillon Mills/ })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Your pipeline" })).toHaveCount(0);

    // The shared login: the team's lists, no deals of its own; View as opens a person's view and survives a reload
    await sql(`update "AppSetting" set value = '{"e2e-person":"shared"}' where key = 'home:views'`);
    await openToday();
    await expect(page.getByRole("heading", { name: "Priority 1" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Your deals" })).toHaveCount(0);
    await expect(note).toHaveCount(0);
    await page.getByRole("combobox", { name: "View as" }).selectOption("Tamsin Hometest");
    await expect(page.getByRole("status").filter({ hasText: "Viewing as Tamsin Hometest" })).toBeVisible();
    await expect(sec("Tamsin Hometest's pipeline").getByRole("button", { name: /Quillon Mills/ })).toBeVisible();
    await page.reload();
    await page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Today" }).click();
    await expect(sec("Tamsin Hometest's portfolio").getByRole("button", { name: /Larkspur Tools/ })).toBeVisible();
    await page.getByRole("button", { name: "Back to your view" }).click();
    await expect(page.getByRole("heading", { name: "Priority 1" })).toBeVisible();
    await expect(page.getByText("Viewing as")).toHaveCount(0);
  } finally {
    await reset();
    await db.end();
  }
});
