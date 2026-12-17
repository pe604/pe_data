import { createHash, randomBytes } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { Client } from "pg";
import { E2E_DB_ENV } from "../../playwright.config";
import { dbConfig, pgSsl } from "../../src/lib/db-config";

// The connector's owner-only write tools (SPEC §18.4.2), through JSON-RPC as Claude sends it, with made-up people,
// deals and tokens on the test database only. The owner is the made-up MCP_WRITE_OWNERS address in playwright.config.ts.

const HEADERS = { Accept: "application/json, text/event-stream", "Content-Type": "application/json", "MCP-Protocol-Version": "2025-06-18" };
const SHARED = "e2e-made-up-connector-token-0000000000";
const READ_ONLY = "Read only: only the dashboard owner can make changes from Claude.";
const WRITES = ["set_priority", "assign", "set_stage", "set_sector_theme", "add_update"];
const READS = ["compare_metrics", "events", "funding", "get_company", "get_file", "get_page_images", "get_theme", "get_thesis", "list_companies", "list_rejections", "load_read", "load_summary", "numbers", "overview", "portfolio", "recent_activity", "search", "second_look", "waiting_for_read", "waiting_for_summary"];
/** Open to everyone on the connector, and they change data (SPEC §18.2) */
const LOADS = ["load_read", "load_summary"];

const token = () => "pea_" + randomBytes(32).toString("base64url").slice(0, 43);
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const TOK = { owner: token(), reader: token(), expired: token(), revoked: token() };

const PIPE = "e2e-w-pipe";
const INV = "e2e-w-inv";
const REJ = "e2e-w-rej";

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

type Rpc = { result?: { content?: { text: string }[]; isError?: boolean; tools?: { name: string; description: string; annotations?: Record<string, boolean> }[] } };

let rid = 0;
async function rpc(request: APIRequestContext, method: string, params: unknown, tok: string | null) {
  const res = await request.post("/api/mcp", { headers: { ...HEADERS, ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, data: JSON.stringify({ jsonrpc: "2.0", id: ++rid, method, params }) });
  const text = await res.text();
  // Never an email address in a reply
  expect(text).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  let body: Rpc | null = null;
  if (res.ok()) {
    const ct = res.headers()["content-type"] ?? "";
    const raw = ct.includes("text/event-stream") ? (text.split("\n").filter((l) => l.startsWith("data:")).pop() ?? "").slice(5) : text;
    body = JSON.parse(raw) as Rpc;
  }
  return { status: res.status(), body };
}

async function listed(request: APIRequestContext, tok: string) {
  const r = await rpc(request, "tools/list", {}, tok);
  expect(r.status).toBe(200);
  return r.body?.result?.tools ?? [];
}

type Out = { deal: string; changed: boolean; changes: { field: string; from: string | null; to: string | null }[]; message: string };
async function call(request: APIRequestContext, name: string, args: Record<string, unknown>, tok: string = TOK.owner) {
  const r = await rpc(request, "tools/call", { name, arguments: args }, tok);
  expect(r.status).toBe(200);
  const text = r.body?.result?.content?.[0]?.text ?? "";
  if (r.body?.result?.isError) return { error: text, data: null as unknown as Out };
  return { error: null, data: (JSON.parse(text) as { data: Out }).data };
}

/** Everything a write could touch on the made-up deals: compared before and after a refused call. */
const snapshot = () =>
  withDb(async (db) => {
    const ids = [PIPE, INV, REJ];
    const q = async (sql: string) => (await db.query(sql, [ids])).rows;
    return JSON.stringify({
      companies: await q(`select id, priority, stage, "sectorId", "subSector", "themeCode" from "Company" where id = any($1) order by id`),
      people: await q(`select "companyId", role, "teamMemberId" from "CompanyPerson" where "companyId" = any($1) order by 1, 2, 3`),
      history: await q(`select count(*)::int n from "AuditLog" where "companyId" = any($1)`),
      comments: await q(`select count(*)::int n from "Comment" where "companyId" = any($1)`),
      updates: await q(`select count(*)::int n from "CompanyUpdate" where "companyId" = any($1)`),
    });
  });

const history = (id: string) =>
  withDb(async (db) => (await db.query(`select a.field, a."fromValue", a."toValue", a.note, u.name actor from "AuditLog" a join "User" u on u.id = a."actorId" where a."companyId" = $1 order by a.at, a.id`, [id])).rows as { field: string | null; fromValue: string | null; toValue: string | null; note: string | null; actor: string }[]);

/** The made-up owner, reader, their sign-ins and deals: set up once, before the first test (on the test DB only). */
let ready: Promise<void> | null = null;
const setUp = (request: APIRequestContext) => (ready ??= seed(request));

async function seed(request: APIRequestContext) {
  const pr = (await (await request.get("/.well-known/oauth-protected-resource/api/mcp")).json()) as { resource: string };
  // Times in UTC: the columns hold UTC without a zone, and the test Postgres may run in local time.
  const utc = `(now() at time zone 'utc')`;
  await withDb(async (db) => {
    await db.query(`insert into "User"(id, name, email, role, "canLogin") values ('e2e-w-owner', 'Owen Testowner', 'e2e.owner@niveshaay.com', 'EDITOR', true), ('e2e-w-reader', 'Rhea Testreader', 'e2e.reader@niveshaay.com', 'EDITOR', true) on conflict (id) do nothing`);
    await db.query(`insert into "OAuthClient"(id, kind, name, "redirectUris") values ('e2e-w-client', 'DCR', 'Claude', '{}') on conflict (id) do nothing`);
    const grant = async (id: string, user: string, revoked: boolean) =>
      db.query(`insert into "OAuthGrant"(id, "userId", "clientId", scope, resource, "refreshExpiresAt", "revokedAt") values ($1, $2, 'e2e-w-client', 'pe', $3, ${utc} + interval '30 days', case when $4 then ${utc} end) on conflict (id) do nothing`, [id, user, pr.resource, revoked]);
    await grant("e2e-w-g-owner", "e2e-w-owner", false);
    await grant("e2e-w-g-reader", "e2e-w-reader", false);
    await grant("e2e-w-g-revoked", "e2e-w-owner", true);
    const tok = (t: string, g: string, expires: string) => db.query(`insert into "OAuthToken"(hash, "grantId", kind, "expiresAt") values ($1, $2, 'ACCESS', ${utc} + $3::interval)`, [sha(t), g, expires]);
    await tok(TOK.owner, "e2e-w-g-owner", "1 hour");
    await tok(TOK.reader, "e2e-w-g-reader", "1 hour");
    await tok(TOK.expired, "e2e-w-g-owner", "-1 minute");
    await tok(TOK.revoked, "e2e-w-g-revoked", "1 hour");

    const consumer = (await db.query(`select id from "Sector" where name = 'Consumer'`)).rows[0].id as string;
    await db.query(`delete from "Company" where id like 'e2e-w-%'`);
    await db.query(
      `insert into "Company"(id, name, "sectorId", "subSector", stage, status, "dateReceived", "createdById", "updatedAt") values
        ($1, 'Made-up Writes Pipeline', null, null, 'NOT_ASSIGNED', 'PIPELINE', current_date - 5, 'e2e-seed', now()),
        ('e2e-w-sub', 'Made-up Writes Neighbour', $4, 'Made-up snacks', 'CALL_PENDING', 'PIPELINE', current_date - 5, 'e2e-seed', now()),
        ($2, 'Made-up Writes Invested', null, null, 'NOT_ASSIGNED', 'INVESTED', null, 'e2e-seed', now()),
        ($3, 'Made-up Writes Rejected', null, null, 'CALL_PENDING', 'REJECTED', null, 'e2e-seed', now())`,
      [PIPE, INV, REJ, consumer],
    );
  });
}

// Leaves nothing behind for the other specs: the made-up people's sign-ins and calls, and the made-up deals.
test.afterAll(async () => {
  await withDb(async (db) => {
    await db.query(`delete from "ConnectorCall" where "userId" in ('e2e-w-owner', 'e2e-w-reader') or "errorCode" = 'read_only'`);
    await db.query(`delete from "Company" where id like 'e2e-w-%'`);
    await db.query(`delete from "OAuthClient" where id = 'e2e-w-client'`);
    await db.query(`delete from "User" where id in ('e2e-w-owner', 'e2e-w-reader')`);
  });
});

test("write tools: listed only for the owner, with the write hints; the read tools are unchanged", async ({ request }) => {
  await setUp(request);
  const owner = await listed(request, TOK.owner);
  expect(owner.map((t) => t.name).sort()).toEqual([...READS, ...WRITES].sort());
  for (const t of owner) {
    if (WRITES.includes(t.name)) {
      expect(t.annotations).toEqual({ readOnlyHint: false, destructiveHint: false, idempotentHint: true });
      expect(t.description).toMatch(/^Changes data on the dashboard \(owner only\)\./);
    } else if (!LOADS.includes(t.name)) expect(t.annotations).toEqual({ readOnlyHint: true });
  }
  // A non-owner and the shared token: exactly the read tools as before
  for (const tok of [TOK.reader, SHARED]) {
    const tools = await listed(request, tok);
    expect(tools.map((t) => t.name).sort()).toEqual(READS);
    for (const n of LOADS) expect(tools.find((t) => t.name === n)?.annotations).toEqual({ readOnlyHint: false, destructiveHint: false, idempotentHint: true });
    expect(tools.filter((t) => !LOADS.includes(t.name)).every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
  }
  // A read gives the owner and a non-owner the same answer
  const a = await call(request, "get_company", { id: PIPE }, TOK.owner);
  const b = await call(request, "get_company", { id: PIPE }, TOK.reader);
  expect(a.error).toBeNull();
  expect(a.data).toEqual(b.data);
});

test("write tools: a non-owner, the shared token, signed-out and expired sessions are refused and nothing changes", async ({ request }) => {
  await setUp(request);
  const before = await snapshot();
  const args: Record<string, Record<string, unknown>> = {
    set_priority: { deal: PIPE, priority: 1 },
    assign: { deal: PIPE, pe: "Arjun" },
    set_stage: { deal: PIPE, stage: "ALLOCATION" },
    set_sector_theme: { deal: PIPE, sector: "Consumer" },
    add_update: { deal: PIPE, text: "A made-up update that must not land." },
  };
  for (const tok of [TOK.reader, SHARED]) {
    for (const name of WRITES) {
      const r = await call(request, name, args[name] ?? {}, tok);
      expect(r.error).toBe(READ_ONLY);
    }
  }
  // Signed out, a bad token, an expired one and a revoked one: 401 before any tool runs
  const refusedAs = { "signed out": null, "a bad token": "pea_" + "x".repeat(43), expired: TOK.expired, revoked: TOK.revoked };
  for (const [what, tok] of Object.entries(refusedAs)) {
    const r = await rpc(request, "tools/call", { name: "set_priority", arguments: args.set_priority }, tok);
    expect(r.status, what).toBe(401);
  }
  expect(await snapshot()).toBe(before);
  // Each refused call is recorded, with no company and no input
  const rows = await withDb(async (db) => (await db.query(`select tool, "companyId", ok, "errorCode", "userId" from "ConnectorCall" where "errorCode" = 'read_only' order by "createdAt"`)).rows);
  expect(rows.length).toBe(10);
  expect(rows.every((r) => r.companyId === null && r.ok === false)).toBe(true);
  expect(rows.slice(0, 5).every((r) => r.userId === "e2e-w-reader")).toBe(true);
});

test("write tools: invalid values are refused with the valid ones listed and nothing changes", async ({ request }) => {
  await setUp(request);
  const before = await snapshot();
  const bad: [string, Record<string, unknown>, RegExp][] = [
    ["set_priority", { deal: PIPE, priority: 9 }, /^Invalid input: priority/],
    ["set_priority", { deal: PIPE, priority: 0 }, /^Invalid input: priority/],
    ["set_priority", { deal: "No Such Deal Pvt Ltd", priority: 2 }, /^No deal has that id or exact name/],
    ["assign", { deal: PIPE }, /Give pe, research or both/],
    ["assign", { deal: PIPE, pe: "Nobody Madeup" }, /^Unknown team member in PE: Nobody Madeup\. Choose from: .*Arjun/],
    // A Research name is not a PE name; one bad name stops the other too
    ["assign", { deal: PIPE, pe: "Arjun", research: "Keyur" }, /^Unknown team member in Research: Keyur\. Choose from: .*Riya/],
    ["set_stage", { deal: PIPE, stage: "WON" }, /^Invalid input: stage/],
    ["set_stage", { deal: REJ, stage: "ALLOCATION" }, /^Restore the company to the pipeline to change its stage\.$/],
    ["set_sector_theme", { deal: PIPE }, /Give sector, sub_sector, theme or any of them/],
    ["set_sector_theme", { deal: PIPE, sector: "Spaceships" }, /^Unknown sector: Spaceships\. Choose from: .*Consumer.*\.$/],
    ["set_sector_theme", { deal: PIPE, sub_sector: "Made-up snacks" }, /^This deal has no sector yet: give the sector too\.$/],
    ["set_sector_theme", { deal: PIPE, sector: "Consumer", sub_sector: "Rocket fuel" }, /^Unknown sub-sector in Consumer: Rocket fuel\. Choose from: .*Made-up snacks/],
    ["set_sector_theme", { deal: PIPE, sector: "Consumer", theme: "T99" }, /^Unknown theme: T99\. Choose from: T01 Grid equipment test, T02 Snacks test\.$/],
    // A cross-sector theme is a tag only, never a company's theme
    ["set_sector_theme", { deal: PIPE, theme: "T03" }, /^Unknown theme: T03\./],
    ["add_update", { deal: PIPE, text: "   " }, /^Invalid input: text/],
    ["add_update", { deal: PIPE, text: "x".repeat(1001) }, /^Invalid input: text/],
  ];
  for (const [name, args, msg] of bad) {
    const r = await call(request, name, args);
    expect(r.error, `${name} ${JSON.stringify(args).slice(0, 80)}`).toMatch(msg);
  }
  expect(await snapshot()).toBe(before);
});

test("write tools: the owner makes each change, its history line appears, and the same value twice is a no-op", async ({ page }) => {
  const request = page.request;
  await setUp(request);
  const lines = async () => (await history(PIPE)).length;

  // set_priority
  const p = await call(request, "set_priority", { deal: "made-up writes pipeline", priority: 3 });
  expect(p.data).toMatchObject({ deal: "Made-up Writes Pipeline", changed: true, changes: [{ field: "Priority", from: null, to: "P3" }], message: "Priority changed from empty to P3, via Claude." });
  let n = await lines();
  const p2 = await call(request, "set_priority", { deal: PIPE, priority: 3 });
  expect(p2.data).toMatchObject({ changed: false, changes: [], message: "No change: Priority is already P3." });
  expect(await lines()).toBe(n);

  // assign: adds, never removes; Research alone leaves Not Assigned, the first PE assignee moves it to Call Pending
  const ar = await call(request, "assign", { deal: PIPE, research: "Riya" });
  expect(ar.data.changes).toEqual([{ field: "Assigned Research", from: null, to: "Riya" }]);
  const a = await call(request, "assign", { deal: PIPE, pe: "arjun" });
  expect(a.data.changes).toEqual([
    { field: "Assigned PE", from: null, to: "Arjun" },
    { field: "Stage", from: "Not Assigned", to: "Call Pending" },
  ]);
  const a2 = await call(request, "assign", { deal: PIPE, pe: "Keyur" });
  expect(a2.data.changes).toEqual([{ field: "Assigned PE", from: "Arjun", to: "Arjun, Keyur" }]);
  n = await lines();
  const a3 = await call(request, "assign", { deal: PIPE, pe: "Arjun", research: "Riya" });
  expect(a3.data).toMatchObject({ changed: false, message: "No change: Arjun is already in Assigned PE. No change: Riya is already in Assigned Research." });
  expect(await lines()).toBe(n);

  // set_stage
  const s = await call(request, "set_stage", { deal: PIPE, stage: "INTERNAL_DISCUSSION" });
  expect(s.data.changes).toEqual([{ field: "Stage", from: "Call Pending", to: "Internal Discussion" }]);
  n = await lines();
  expect((await call(request, "set_stage", { deal: PIPE, stage: "INTERNAL_DISCUSSION" })).data).toMatchObject({ changed: false, message: "No change: Stage is already Internal Discussion." });
  expect(await lines()).toBe(n);

  // set_sector_theme
  const st = await call(request, "set_sector_theme", { deal: PIPE, sector: "consumer", sub_sector: "made-up SNACKS", theme: "t02" });
  expect(st.data.changes).toEqual([
    { field: "Sector", from: null, to: "Consumer" },
    { field: "Sub-sector", from: null, to: "Made-up snacks" },
    { field: "Theme", from: null, to: "T02 Snacks test" },
  ]);
  const st2 = await call(request, "set_sector_theme", { deal: PIPE, theme: "Grid equipment test" });
  expect(st2.data.changes).toEqual([{ field: "Theme", from: "T02 Snacks test", to: "T01 Grid equipment test" }]);
  n = await lines();
  expect((await call(request, "set_sector_theme", { deal: PIPE, sector: "Consumer", sub_sector: "Made-up snacks", theme: "T01" })).data).toMatchObject({
    changed: false,
    message: "No change: Sector is already Consumer. No change: Sub-sector is already Made-up snacks. No change: Theme is already T01 Grid equipment test.",
  });
  expect(await lines()).toBe(n);

  // add_update: a comment on a Pipeline deal, a company update on an Invested one
  const u = await call(request, "add_update", { deal: PIPE, text: "Made-up update: call moved to next week." });
  expect(u.data).toMatchObject({ changed: true, message: "Comment added to Made-up Writes Pipeline, via Claude." });
  n = await lines();
  expect((await call(request, "add_update", { deal: PIPE, text: "Made-up update: call moved to next week." })).data).toMatchObject({ changed: false });
  expect(await lines()).toBe(n);
  const ui = await call(request, "add_update", { deal: INV, text: "Made-up portfolio update." });
  expect(ui.data).toMatchObject({ changed: true, message: "Company update added to Made-up Writes Invested, via Claude." });

  const stored = await withDb(async (db) => ({
    company: (await db.query(`select c.priority, c.stage, s.name sector, c."subSector", c."themeCode", c."sectorEdited", c."themeEdited" from "Company" c left join "Sector" s on s.id = c."sectorId" where c.id = $1`, [PIPE])).rows[0],
    comments: (await db.query(`select text, "authorId" from "Comment" where "companyId" = $1`, [PIPE])).rows,
    updates: (await db.query(`select text, source, "createdById" from "CompanyUpdate" where "companyId" = $1`, [INV])).rows,
  }));
  expect(stored.company).toEqual({ priority: 3, stage: "INTERNAL_DISCUSSION", sector: "Consumer", subSector: "Made-up snacks", themeCode: "T01", sectorEdited: true, themeEdited: true });
  expect(stored.comments).toEqual([{ text: "Made-up update: call moved to next week.", authorId: "e2e-w-owner" }]);
  expect(stored.updates).toEqual([{ text: "Made-up portfolio update.", source: "MANUAL", createdById: "e2e-w-owner" }]);

  // Every history line: by the owner, via Claude
  const h = await history(PIPE);
  expect(h.every((x) => x.actor === "Owen Testowner")).toBe(true);
  expect(h.filter((x) => x.field).every((x) => x.note === "via Claude")).toBe(true);
  expect(h.map((x) => x.field ?? x.note)).toEqual(["priority", "research", "pe", "stage", "pe", "stage", "sector", "subSector", "theme", "theme", "Added a comment via Claude: Made-up update: call moved to next week."]);

  // The same lines through recent_activity, for any reader
  const recent = (await call(request, "recent_activity", { days: 1 }, TOK.reader)).data as unknown as { items: { company: { id: string } | null; by: string; field?: string; from?: string | null; to?: string | null; note?: string }[] };
  expect(recent.items.find((i) => i.company?.id === PIPE && i.field === "Priority")).toMatchObject({ by: "Owen Testowner", from: null, to: "P3", note: "via Claude" });

  // The History tab shows "<who> changed <field> from X to Y, via Claude" with the time
  await page.goto("/");
  await page.getByRole("button", { name: "Made-up Writes Pipeline", exact: true }).click();
  await page.getByRole("tab", { name: "History" }).click();
  const item = page.locator(".hist li").filter({ hasText: "changed Priority from empty to P3, via Claude" });
  await expect(item).toContainText("Owen Testowner");
  await expect(item.locator("time")).not.toBeEmpty();
});
