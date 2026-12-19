import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { E2E_DB_ENV } from "../../playwright.config";
import { dbConfig, pgSsl } from "../../src/lib/db-config";
import { MAIL_LOG } from "./mail-sink";
import { e2eSlot } from "./slot";

// Login by emailed code (SPEC §3.1), with made-up people from auth.setup.ts. Codes arrive at the local mail catcher.
test.use({ storageState: { cookies: [], origins: [] } });

const SENT = "If this address can sign in, a code is on its way. Check your inbox.";
const WRONG = "That code is not right, or it has expired. Check it, or ask for a new one.";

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

const mails = (to: string, since: number) =>
  readFileSync(MAIL_LOG, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { to: string[]; raw: string; at: number })
    .filter((m) => m.at >= since && m.to.includes(to));

/** The code from the newest email to this address sent after `since`. */
async function codeFor(to: string, since: number): Promise<string> {
  let code = "";
  await expect
    .poll(() => {
      const last = mails(to, since).at(-1);
      code = /\r?\n(\d{6})\r?\n/.exec(last?.raw ?? "")?.[1] ?? "";
      return code;
    }, { timeout: 20_000 })
    .toMatch(/^\d{6}$/);
  return code;
}

async function askCode(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Work email").fill(email);
  await page.getByRole("button", { name: "Send code" }).click();
}

test("signed out: every page goes to sign in, and routes answer 401", async ({ page }) => {
  await page.goto("/?view=thesis");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  expect((await page.request.get("/api/export")).status()).toBe(401);
  expect((await page.request.get("/api/health")).status()).toBe(200); // the health check stays public
});

test("the reply never reveals who may sign in, and no one outside the firm or taken off the list gets an email", async ({ page }) => {
  const since = Date.now();
  for (const email of ["someone+alias@niveshaay.com", "someone@gmail.com", "old.test@niveshaay.com"]) {
    await askCode(page, email);
    await expect(page.locator(".login-note")).toHaveText(SENT);
  }
  await page.waitForTimeout(2_000);
  expect(mails("someone+alias@niveshaay.com", since)).toHaveLength(0);
  expect(mails("someone@gmail.com", since)).toHaveLength(0);
  expect(mails("old.test@niveshaay.com", since)).toHaveLength(0); // on the list once, removed: no email
});

test("sign in with the emailed code, stay signed in for 10 days, sign out", async ({ page, context }) => {
  const email = "ravi.test@niveshaay.com";
  const since = Date.now();
  await askCode(page, email);
  await expect(page.locator(".login-note")).toHaveText(SENT);
  const code = await codeFor(email, since);

  // A second code within a minute is refused
  await page.getByRole("button", { name: "Send a new code" }).click();
  await expect(page.locator(".login-note.bad")).toHaveText("A code was sent less than a minute ago. Wait a moment, then try again.");

  // A wrong code, then the right one
  const wrong = code === "000000" ? "111111" : "000000";
  await page.getByLabel("6-digit code").fill(wrong);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".login-note.bad")).toHaveText(WRONG);
  await page.getByLabel("6-digit code").fill(code);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(new RegExp(`127\\.0\\.0\\.1:${e2eSlot().port}/(\\?.*)?$`));
  await expect(page.locator(".signout-name")).toHaveText("Ravi Testkar");

  // The cookie: httpOnly, Lax, kept long by the browser; the stored end (10 days after the last use) decides
  const cookie = (await context.cookies()).find((c) => c.name === "pe_session");
  expect(cookie?.httpOnly).toBe(true);
  expect(cookie?.sameSite).toBe("Lax");
  expect(((cookie?.expires ?? 0) * 1000 - Date.now()) / 86_400_000).toBeGreaterThan(399);
  const [end] = await sql<{ days: number }>(
    `select extract(epoch from ("expiresAt" - (now() at time zone 'utc'))) / 86400 as days from "Session" where "userId" = 'e2e-login'`,
  );
  expect(Number(end?.days)).toBeGreaterThan(9.9);
  expect(Number(end?.days)).toBeLessThanOrEqual(10);
  // Only the token's hash is stored, and the code is spent
  const [s] = await sql<{ n: string }>(`select count(*) n from "Session" where "userId" = 'e2e-login' and "tokenHash" = encode(sha256($1::bytea), 'hex')`, [cookie?.value ?? ""]);
  expect(Number(s?.n)).toBe(1);
  const [c] = await sql<{ used: boolean }>(`select "usedAt" is not null used from "LoginCode" where email = $1 order by "createdAt" desc limit 1`, [email]);
  expect(c?.used).toBe(true);

  // Still signed in on reload; History records changes under the person
  await page.reload();
  await expect(page.locator(".signout-name")).toHaveText("Ravi Testkar");

  // Sign out ends it at once
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  const [left] = await sql<{ n: string }>(`select count(*) n from "Session" where "userId" = 'e2e-login'`);
  expect(Number(left?.n)).toBe(0);
});

test("someone at the firm who was never added signs in to Events and Funding only", async ({ page }) => {
  const email = "nina.newtest@niveshaay.com";
  const row = () => sql<{ name: string; role: string; canLogin: boolean; teamMemberId: string | null }>(`select name, role, "canLogin", "teamMemberId" from "User" where email = $1`, [email]);
  const since = Date.now();
  await askCode(page, email);
  await expect(page.locator(".login-note")).toHaveText(SENT);
  const code = await codeFor(email, since);
  // Asking for a code, or a wrong one, adds nobody
  await page.getByLabel("6-digit code").fill(code === "000000" ? "111111" : "000000");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".login-note.bad")).toHaveText(WRONG);
  expect(await row()).toHaveLength(0);
  await page.getByLabel("6-digit code").fill(code);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".signout-name")).toHaveText("Nina Newtest");
  await expect(page.getByRole("tablist", { name: "Lists" }).getByRole("tab")).toHaveText(["Events", "Funding"]);
  expect(await page.content()).not.toMatch(/Voltaris|Kestrel Foods|Mokobara/);
  expect((await page.request.get("/api/files/e2e-deck")).status()).toBe(404);
  expect((await page.request.get("/api/export")).status()).toBe(403);
  expect(await row()).toEqual([{ name: "Nina Newtest", role: "RESEARCH", canLogin: true, teamMemberId: null }]);
  // Taken off the list: out at once
  await sql(`update "User" set "canLogin" = false where email = $1`, [email]);
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  await sql(`delete from "User" where email = $1`, [email]);
});

test("a session ends after 10 days without use (each use restarts them), when the person is removed from the list, and a code dies after five wrong tries", async ({ page }) => {
  const email = "mira.test@niveshaay.com";
  const since = Date.now();
  await askCode(page, email);
  const code = await codeFor(email, since);

  // Five wrong tries end the code: the right one no longer works
  await sql(`update "LoginCode" set attempts = 5 where email = $1 and "usedAt" is null`, [email]);
  await page.getByLabel("6-digit code").fill(code);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".login-note.bad")).toHaveText(WRONG);

  // Signed in (a session made directly) after 9 quiet days: one day left. A use moves the end back to 10 days out.
  const session = (id: string) =>
    sql(`insert into "Session"(id, "tokenHash", "userId", "expiresAt") values ($1, encode(sha256('mira-token'::bytea), 'hex'), 'e2e-login2', (now() at time zone 'utc') + interval '1 day')`, [id]);
  await session("e2e-mira");
  await page.context().addCookies([{ name: "pe_session", value: "mira-token", domain: "127.0.0.1", path: "/", httpOnly: true, sameSite: "Lax" }]);
  await page.goto("/");
  await expect(page.locator(".signout-name")).toHaveText("Mira Testdas");
  const [moved] = await sql<{ days: number }>(`select extract(epoch from ("expiresAt" - (now() at time zone 'utc'))) / 86400 as days from "Session" where id = 'e2e-mira'`);
  expect(Number(moved?.days)).toBeGreaterThan(9.9);

  // 10 days without use: the next visit asks to sign in, and the session is gone
  await sql(`update "Session" set "expiresAt" = (now() at time zone 'utc') - interval '1 minute' where id = 'e2e-mira'`);
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  const [gone] = await sql<{ n: string }>(`select count(*) n from "Session" where id = 'e2e-mira'`);
  expect(Number(gone?.n)).toBe(0);

  // Removed from the list: signed out at once, even with a live session
  await session("e2e-mira-2");
  await page.goto("/");
  await expect(page.locator(".signout-name")).toHaveText("Mira Testdas");
  await sql(`update "User" set "canLogin" = false where id = 'e2e-login2'`);
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  await sql(`update "User" set "canLogin" = true where id = 'e2e-login2'`);
});

test.describe("sign in on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, colorScheme: "dark" });
  test("no sideways scroll", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });
});
