import { expect, test, type Browser } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import { Client } from "pg";
import { E2E_DB_ENV } from "../../playwright.config";
import { dbConfig, pgSsl } from "../../src/lib/db-config";

// Research login (SPEC §3.2), with made-up people and companies added here and removed afterwards (tests run one at a
// time, so no other spec sees them). A researcher sees only the companies they are on, plus Events and Funding.

async function sql<T extends Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const cfg = dbConfig(E2E_DB_ENV);
  const db = new Client({ connectionString: cfg.url, ssl: pgSsl(cfg) });
  await db.connect();
  try {
    return (await db.query(text, params)).rows as T[];
  } finally {
    await db.end();
  }
}

const tokens: Record<string, string> = {};

/** A browser signed in as one of the made-up Research logins. */
async function as(browser: Browser, who: "tara" | "noor" | "finn", phone = false) {
  const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] }, ...(phone ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } : {}) });
  await ctx.addCookies([{ name: "pe_session", value: tokens[who], domain: "127.0.0.1", path: "/", httpOnly: true, sameSite: "Lax" }]);
  return ctx;
}

test.beforeAll(async () => {
  const seed = (await sql<{ id: string }>(`select id from "User" where id = 'e2e-seed'`))[0].id;
  await sql(
    `insert into "TeamMember"(id, name, "nameKey", "inResearch", team, "teamHead") values
       ('e2e-rs-tara', 'Tara Testmoor', 'tara testmoor', true, null, false),
       ('e2e-rs-noor', 'Noor Testfield', 'noor testfield', true, 'SCUTTLEBUTT', false)`,
  );
  await sql(
    `insert into "Company"(id, name, stage, status, "dateReceived", "createdById", "updatedAt") values
       ('e2e-rs-wren', 'Wrenfield Ceramics', 'CALL_PENDING', 'PIPELINE', current_date - 5, $1, now()),
       ('e2e-rs-quill', 'Quillmark Paper', 'NOT_ASSIGNED', 'INVESTED', null, $1, now()),
       ('e2e-rs-slate', 'Slateway Tiles', 'CALL_PENDING', 'REJECTED', current_date - 50, $1, now())`,
    [seed],
  );
  await sql(
    `insert into "CompanyPerson"("companyId", "teamMemberId", role, position) values
       ('e2e-rs-wren', 'e2e-rs-tara', 'RESEARCH', 0), ('e2e-rs-quill', 'e2e-rs-tara', 'RESEARCH', 0),
       ('e2e-rs-slate', 'e2e-rs-tara', 'RESEARCH', 0), ('e2e-rs-quill', 'e2e-rs-noor', 'RESEARCH', 1),
       ('e2e-rs-wren', 'e2e-rs-noor', 'RESEARCH', 1)`,
  );
  await sql(
    `insert into "User"(id, name, email, role, "canLogin", "teamMemberId") values
       ('e2e-rs-u-tara', 'Tara Testmoor', 'tara.test@niveshaay.com', 'RESEARCH', true, 'e2e-rs-tara'),
       ('e2e-rs-u-noor', 'Noor Testfield', 'noor.test@niveshaay.com', 'RESEARCH', true, 'e2e-rs-noor'),
       ('e2e-rs-u-finn', 'Finn Testbrook', 'finn.test@niveshaay.com', 'RESEARCH', true, null)`,
  );
  for (const who of ["tara", "noor", "finn"] as const) {
    tokens[who] = randomBytes(32).toString("base64url");
    await sql(`insert into "Session"(id, "tokenHash", "userId", "expiresAt") values ($1, $2, $3, (now() at time zone 'utc') + interval '10 days')`, [
      `e2e-rs-s-${who}`,
      createHash("sha256").update(tokens[who]).digest("hex"),
      `e2e-rs-u-${who}`,
    ]);
  }
});

test.afterAll(async () => {
  await sql(`delete from "Session" where "userId" in ('e2e-rs-u-tara', 'e2e-rs-u-noor', 'e2e-rs-u-finn')`);
  await sql(`delete from "Comment" where "authorId" in ('e2e-rs-u-tara', 'e2e-rs-u-noor', 'e2e-rs-u-finn')`);
  await sql(`delete from "AuditLog" where "actorId" in ('e2e-rs-u-tara', 'e2e-rs-u-noor', 'e2e-rs-u-finn')`);
  await sql(`delete from "User" where id in ('e2e-rs-u-tara', 'e2e-rs-u-noor', 'e2e-rs-u-finn')`);
  await sql(`delete from "Company" where id in ('e2e-rs-wren', 'e2e-rs-quill', 'e2e-rs-slate')`);
  await sql(`delete from "TeamMember" where id in ('e2e-rs-tara', 'e2e-rs-noor')`);
});

test("a researcher sees only their own deals, and no Rejected, Thesis or PE-team tools", async ({ browser }) => {
  const ctx = await as(browser, "tara");
  const page = await ctx.newPage();
  await page.goto("/");
  const tabs = page.getByRole("tablist", { name: "Lists" });
  await expect(tabs.getByRole("tab", { name: /Pipeline/ })).toBeVisible();
  await expect(tabs.getByRole("tab", { name: /Rejected/ })).toHaveCount(0);
  await expect(tabs.getByRole("tab", { name: "Thesis" })).toHaveCount(0);
  await expect(tabs.getByRole("tab", { name: "Events" })).toBeVisible();
  await expect(tabs.getByRole("tab", { name: "Funding" })).toBeVisible();
  for (const name of ["Export to Excel", "Add company", "Running costs"]) await expect(page.getByRole("button", { name })).toHaveCount(0);
  // Their deal is listed; the seeded deals they are not on are not.
  await expect(page.getByRole("button", { name: "Wrenfield Ceramics", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Voltaris Grid Systems", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Kestrel Foods", exact: true })).toHaveCount(0);
  // Invested: only their own portfolio company.
  await tabs.getByRole("tab", { name: /Invested/ }).click();
  await expect(page.getByRole("button", { name: "Quillmark Paper", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Mokobara", exact: true })).toHaveCount(0);
  // A link to Thesis opens the dashboard instead.
  await page.goto("/?view=thesis");
  await expect(page.getByRole("button", { name: "Wrenfield Ceramics", exact: true })).toBeVisible();
  await ctx.close();
});

test("a researcher reads the company file and comments, but can't change it", async ({ browser }) => {
  const ctx = await as(browser, "tara");
  const page = await ctx.newPage();
  await page.goto("/");
  await page.getByRole("button", { name: "Wrenfield Ceramics", exact: true }).click();
  const drawer = page.locator(".dh");
  await expect(drawer.getByRole("heading", { name: "Wrenfield Ceramics" })).toBeVisible();
  for (const name of ["Invest", "Reject", "Delete"]) await expect(drawer.getByRole("button", { name, exact: true })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Stage for Wrenfield Ceramics" })).toBeDisabled();
  await page.getByRole("tab", { name: /Comments/ }).click();
  await page.getByPlaceholder("Add a comment for the team").fill("A made-up note from research.");
  await page.locator(".dbody").getByRole("button", { name: "Add comment", exact: true }).click();
  await expect(page.getByText("A made-up note from research.").first()).toBeVisible();
  await ctx.close();
});

test("the server refuses a researcher anything outside their companies", async ({ browser }) => {
  const ctx = await as(browser, "tara");
  const req = ctx.request;
  // Someone else's deck, someone else's company zip, the export: refused, and the deck reads as not found.
  expect((await req.get("/api/files/e2e-deck")).status()).toBe(404);
  expect((await req.get("/api/companies/e2e-kestrel/download-all")).status()).toBe(404);
  expect((await req.get("/api/companies/e2e-rs-slate/download-all")).status()).toBe(404); // rejected: gone from view
  expect((await req.get("/api/export")).status()).toBe(403);
  // Their own company's zip works.
  expect((await req.get("/api/companies/e2e-rs-wren/download-all")).status()).toBe(200);
  await ctx.close();
});

test("a Scuttlebutt member gets no Invested tab", async ({ browser }) => {
  const ctx = await as(browser, "noor");
  const page = await ctx.newPage();
  await page.goto("/?tab=invested");
  const tabs = page.getByRole("tablist", { name: "Lists" });
  await expect(tabs.getByRole("tab", { name: /Pipeline/ })).toBeVisible();
  await expect(tabs.getByRole("tab", { name: /Invested/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Wrenfield Ceramics", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Quillmark Paper", exact: true })).toHaveCount(0);
  await ctx.close();
});

test("a researcher on no deal gets Events and Funding only, and their Pipeline once they are on one", async ({ browser }) => {
  const was = await sql<{ companyId: string; position: number }>(`delete from "CompanyPerson" where "teamMemberId" = 'e2e-rs-noor' returning "companyId", position`);
  const ctx = await as(browser, "noor");
  const page = await ctx.newPage();
  const tabs = page.getByRole("tablist", { name: "Lists" }).getByRole("tab");
  await page.goto("/");
  await expect(tabs).toHaveText(["Events", "Funding"]);
  for (const p of was) await sql(`insert into "CompanyPerson"("companyId", "teamMemberId", role, position) values ($1, 'e2e-rs-noor', 'RESEARCH', $2)`, [p.companyId, p.position]);
  await page.goto("/");
  await expect(tabs.filter({ hasText: "Pipeline" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Wrenfield Ceramics", exact: true })).toBeVisible();
  await ctx.close();
});

test("a login linked to no one has Funding and Events only, on a computer and a phone", async ({ browser }) => {
  const ctx = await as(browser, "finn");
  const page = await ctx.newPage();
  // Whatever the link, it opens on Funding
  for (const url of ["/", "/?tab=invested", "/?view=thesis", "/?view=numbers&co=e2e-rs-quill", "/?co=e2e-rs-wren&sec=read"]) {
    await page.goto(url);
    const tabs = page.getByRole("tablist", { name: "Lists" }).getByRole("tab");
    await expect(tabs).toHaveText(["Events", "Funding"]);
    await expect(tabs.filter({ hasText: "Funding" })).toHaveAttribute("aria-selected", "true");
    // No company of ours is in the page at all
    expect(await page.content()).not.toMatch(/Wrenfield|Quillmark|Voltaris|Kestrel Foods/);
  }
  for (const name of ["Export to Excel", "Add company", "Running costs", "Ask"]) await expect(page.getByRole("button", { name })).toHaveCount(0);
  await page.getByRole("tab", { name: "Events" }).click();
  await expect(page.getByRole("tab", { name: "Events" })).toHaveAttribute("aria-selected", "true");
  for (const url of ["/api/files/e2e-deck", "/api/companies/e2e-rs-wren/download-all"]) expect((await ctx.request.get(url)).status()).toBe(404);
  expect((await ctx.request.get("/api/export")).status()).toBe(403);
  await ctx.close();

  const small = await as(browser, "finn", true);
  const phone = await small.newPage();
  await phone.goto("/");
  const nav = phone.getByRole("navigation", { name: "Sections" });
  await expect(nav.getByRole("button")).toHaveText(["Funding", "Events"]);
  await expect(nav.getByRole("button", { name: "Funding" })).toHaveAttribute("aria-current", "page");
  await expect(phone.getByRole("button", { name: "Search", exact: true })).toHaveCount(0);
  await nav.getByRole("button", { name: "Events" }).click();
  await expect(nav.getByRole("button", { name: "Events" })).toHaveAttribute("aria-current", "page");
  await small.close();
});
