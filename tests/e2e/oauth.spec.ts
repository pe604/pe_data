import { createHash, randomBytes } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { Client } from "pg";
import { E2E_DB_ENV } from "../../playwright.config";
import { dbConfig, pgSsl } from "../../src/lib/db-config";

// The connector's per-person sign-in (SPEC §18.4.1): discovery, DCR, the consent page behind the email-code sign-in,
// PKCE, the code exchange, calls as the person, refresh rotation and reuse, and Remove access in the PE team list.
// Made-up data only; the loopback callback is caught by the browser and never reached.

const CALLBACK = "http://localhost:45991/callback";
const MCP_HEADERS = { Accept: "application/json, text/event-stream", "Content-Type": "application/json", "MCP-Protocol-Version": "2025-06-18" };
const b64url = (b: Buffer) => b.toString("base64url");

async function withDb<T>(fn: (db: Client) => Promise<T>): Promise<T> {
  const cfg = dbConfig(E2E_DB_ENV);
  const db = new Client({ connectionString: cfg.url, ssl: pgSsl(cfg) });
  await db.connect();
  try {
    return await fn(db);
  } finally {
    await db.end();
  }
}

async function discover(request: APIRequestContext) {
  const pr = await request.get("/.well-known/oauth-protected-resource/api/mcp");
  expect(pr.status()).toBe(200);
  const prm = (await pr.json()) as { resource: string; authorization_servers: string[] };
  expect(prm.resource).toMatch(/\/api\/mcp$/);
  expect((await (await request.get("/.well-known/oauth-protected-resource")).json()).resource).toBe(prm.resource);
  const as = await request.get("/.well-known/oauth-authorization-server");
  const asm = (await as.json()) as { issuer: string; code_challenge_methods_supported: string[]; client_id_metadata_document_supported: boolean };
  expect(asm.issuer).toBe(prm.authorization_servers[0]);
  expect(asm.code_challenge_methods_supported).toEqual(["S256"]);
  expect(asm.client_id_metadata_document_supported).toBe(true);
  return { resource: prm.resource, issuer: asm.issuer };
}

async function register(request: APIRequestContext) {
  const r = await request.post("/api/oauth/register", { data: { client_name: "Claude", redirect_uris: [CALLBACK], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"] } });
  expect(r.status()).toBe(201);
  return ((await r.json()) as { client_id: string }).client_id;
}

/** Runs the browser part: authorize, consent (Allow), and returns the code the callback would get. */
async function signIn(page: Page, clientId: string, resource: string, challenge: string, state: string) {
  const q = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: CALLBACK, code_challenge: challenge, code_challenge_method: "S256", state, scope: "pe", resource });
  let caught = "";
  await page.route("http://localhost:45991/**", (route) => {
    caught = route.request().url();
    return route.fulfill({ status: 200, contentType: "text/plain", body: "ok" });
  });
  await page.goto(`/api/oauth/authorize?${q}`);
  await expect(page.getByRole("heading", { name: "Allow Claude" })).toBeVisible();
  await expect(page.locator(".login-card")).toContainText("Asha Testwala");
  await expect(page.locator(".login-card")).toContainText("localhost:45991");
  await page.getByRole("button", { name: "Allow", exact: true }).click();
  await expect.poll(() => caught).toContain("code=");
  await page.unroute("http://localhost:45991/**");
  const u = new URL(caught);
  expect(u.searchParams.get("state")).toBe(state);
  return { code: u.searchParams.get("code") ?? "", iss: u.searchParams.get("iss") };
}

const form = (request: APIRequestContext, data: Record<string, string>) => request.post("/api/oauth/token", { form: data });

async function mcpList(request: APIRequestContext, token: string) {
  return request.post("/api/mcp", {
    headers: { ...MCP_HEADERS, Authorization: `Bearer ${token}` },
    data: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_companies", arguments: {} } }),
  });
}

test("connector sign-in: discovery, DCR, consent, PKCE, calls as the person, refresh rotation and reuse", async ({ page }) => {
  const request = page.request;
  const { resource, issuer } = await discover(request);

  // Registration: only Claude's callback or a loopback /callback
  expect((await request.post("/api/oauth/register", { data: { redirect_uris: ["https://evil.example/cb"] } })).status()).toBe(400);
  const clientId = await register(request);

  // A bad redirect URI is never redirected to
  const bad = await request.get(`/api/oauth/authorize?${new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: "https://claude.ai/api/mcp/auth_callback", code_challenge: "x".repeat(43), code_challenge_method: "S256" })}`, { maxRedirects: 0 });
  expect(bad.status()).toBe(400);
  // No PKCE: back to the client with invalid_request
  const noPkce = await request.get(`/api/oauth/authorize?${new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: CALLBACK, code_challenge: "", code_challenge_method: "plain" })}`, { maxRedirects: 0 });
  expect(noPkce.status()).toBe(302);
  expect(noPkce.headers().location).toContain("error=invalid_request");

  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash("sha256").update(verifier).digest());
  const { code, iss } = await signIn(page, clientId, resource, challenge, "st-1");
  expect(iss).toBe(issuer);

  // A wrong verifier is refused; then the right one works once
  const wrong = await form(request, { grant_type: "authorization_code", code, redirect_uri: CALLBACK, client_id: clientId, code_verifier: b64url(randomBytes(32)), resource });
  expect(wrong.status()).toBe(400);
  expect((await wrong.json()).error).toBe("invalid_grant");
  const ok = await form(request, { grant_type: "authorization_code", code, redirect_uri: CALLBACK, client_id: clientId, code_verifier: verifier, resource });
  expect(ok.status()).toBe(200);
  const t0 = (await ok.json()) as { access_token: string; refresh_token: string; expires_in: number; token_type: string };
  expect(t0.token_type).toBe("Bearer");
  expect(t0.expires_in).toBe(3600);
  expect((await mcpList(request, t0.access_token)).status()).toBe(200);
  // The code presented again: refused, and the sign-in it made ends (RFC 6749 §4.1.2)
  const again = await form(request, { grant_type: "authorization_code", code, redirect_uri: CALLBACK, client_id: clientId, code_verifier: verifier, resource });
  expect((await again.json()).error).toBe("invalid_grant");
  expect((await mcpList(request, t0.access_token)).status()).toBe(401);

  // A fresh sign-in for the rest
  const v1 = b64url(randomBytes(32));
  const s1 = await signIn(page, clientId, resource, b64url(createHash("sha256").update(v1).digest()), "st-1b");
  const t1 = (await (await form(request, { grant_type: "authorization_code", code: s1.code, redirect_uri: CALLBACK, client_id: clientId, code_verifier: v1, resource })).json()) as { access_token: string; refresh_token: string };

  // Calls run as the person: ConnectorCall names them; tokens are stored hashed only
  const before = await withDb(async (db) => Number((await db.query(`select count(*) n from "ConnectorCall"`)).rows[0].n));
  expect((await mcpList(request, t1.access_token)).status()).toBe(200);
  const row = await withDb(async (db) => (await db.query(`select u.name from "ConnectorCall" c join "User" u on u.id = c."userId" order by c."createdAt" desc limit 1`)).rows[0] as { name: string });
  expect(row.name).toBe("Asha Testwala");
  expect(await withDb(async (db) => Number((await db.query(`select count(*) n from "ConnectorCall"`)).rows[0].n))).toBe(before + 1);
  const leaked = await withDb(async (db) => Number((await db.query(`select count(*) n from "OAuthToken" where hash in ($1, $2)`, [t1.access_token, t1.refresh_token])).rows[0].n));
  expect(leaked).toBe(0);
  // The token is never taken from the URL
  expect((await request.post(`/api/mcp?access_token=${t1.access_token}`, { headers: MCP_HEADERS, data: "{}" })).status()).toBe(401);

  // Refresh rotates: a new pair, and the 30-day end moves
  const r2 = await form(request, { grant_type: "refresh_token", refresh_token: t1.refresh_token, client_id: clientId, resource });
  expect(r2.status()).toBe(200);
  const t2 = (await r2.json()) as { access_token: string; refresh_token: string };
  expect(t2.refresh_token).not.toBe(t1.refresh_token);
  expect((await mcpList(request, t2.access_token)).status()).toBe(200);

  // The old refresh token used again after the grace minute = stolen: the whole sign-in ends
  await withDb((db) => db.query(`update "OAuthToken" set "usedAt" = (now() at time zone 'utc') - interval '5 minutes' where "usedAt" is not null and kind = 'REFRESH'`));
  const reuse = await form(request, { grant_type: "refresh_token", refresh_token: t1.refresh_token, client_id: clientId, resource });
  expect((await reuse.json()).error).toBe("invalid_grant");
  const dead = await mcpList(request, t2.access_token);
  expect(dead.status()).toBe(401);
  expect(dead.headers()["www-authenticate"]).toContain('error="invalid_token"');
  expect((await (await form(request, { grant_type: "refresh_token", refresh_token: t2.refresh_token, client_id: clientId, resource })).json()).error).toBe("invalid_grant");
});

test("connector sign-in: signed out goes to the email-code sign-in first; Remove access in the PE team list ends it", async ({ page, browser }) => {
  const request = page.request;
  const { resource } = await discover(request);
  const clientId = await register(request);
  const q = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: CALLBACK, code_challenge: "A".repeat(43), code_challenge_method: "S256", state: "s", resource });

  const anon = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const p2 = await anon.newPage();
  await p2.goto(`/api/oauth/authorize?${q}`);
  await expect(p2).toHaveURL(/\/login\?next=%2Foauth%2Fconsent%2F[A-Za-z0-9_-]{32}|\/login\?next=\/oauth\/consent\/[A-Za-z0-9_-]{32}/);
  await expect(p2.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await anon.close();

  // A consent link opened in another browser (signed in, but without the request's cookie) is refused
  const r0 = await request.get(`/api/oauth/authorize?${q}`, { maxRedirects: 0 });
  const consentPath = r0.headers().location ?? "";
  expect(consentPath).toMatch(/^\/oauth\/consent\/[A-Za-z0-9_-]{32}$/);
  const other = await browser.newContext({ storageState: "tests/e2e/.auth.json" });
  const p3 = await other.newPage();
  await p3.goto(consentPath);
  await expect(p3.getByRole("heading", { name: "Request expired" })).toBeVisible();
  await expect(p3.getByRole("button", { name: "Allow", exact: true })).toHaveCount(0);
  await other.close();

  const verifier = b64url(randomBytes(32));
  const { code } = await signIn(page, clientId, resource, b64url(createHash("sha256").update(verifier).digest()), "st-2");
  const t = (await (await form(request, { grant_type: "authorization_code", code, redirect_uri: CALLBACK, client_id: clientId, code_verifier: verifier, resource })).json()) as { access_token: string; refresh_token: string };
  expect((await mcpList(request, t.access_token)).status()).toBe(200);

  await page.goto("/");
  await page.locator(".pe-acts").getByRole("button").first().click();
  const access = page.getByRole("region", { name: "Claude connector access" });
  await expect(access).toContainText("Asha Testwala");
  await access.getByRole("button", { name: "Remove access" }).click();
  await expect(page.getByRole("status")).toContainText("Claude connector access removed for Asha Testwala.");
  await expect(access).toContainText("Nobody is signed in to the Claude connector.");
  expect((await mcpList(request, t.access_token)).status()).toBe(401);
  expect((await (await form(request, { grant_type: "refresh_token", refresh_token: t.refresh_token, client_id: clientId, resource })).json()).error).toBe("invalid_grant");
});
