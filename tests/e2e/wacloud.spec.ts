import { createHmac } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { Client } from "pg";
import { E2E_DB_ENV, WA_MOCK_PORT, WA_TEST } from "../../playwright.config";
import { dbConfig, pgSsl } from "../../src/lib/db-config";
import { todayISO } from "../../src/lib/domain/dates";
import { lastEndedQuarter, quarterLabel, shiftQuarter } from "../../src/lib/domain/quarters";
import { closingMonth, monthWords } from "../../src/lib/domain/waCloud";
import { openCompany, openTab, row } from "./helpers";
import { WaMock } from "./wa-mock";

// WhatsApp results number (SPEC §15.25), end to end against the local mock of the Cloud API (tests/e2e/wa-mock.ts):
// signed webhook only, unknown numbers ignored, an MIS filed from a verified number, duplicate, undo, the result sent
// for review when the month closes the quarter, Settings · WhatsApp (verify, group), approve to the group, and the
// marks on the desk. Made-up company, people and numbers only; the AI read is replaced by a finished read job.
test.describe.configure({ mode: "serial" });

const CO = "e2e-wa-co";
const NAME = "Tinmark Rivets";
const TM = "e2e-wa-tm";
const ME = "919800000101";
const STRANGER = "919800000999";
const mock = new WaMock(WA_MOCK_PORT, WA_TEST.WA_TOKEN, WA_TEST.WA_PHONE_ID);
const q = lastEndedQuarter(todayISO());
const month = closingMonth(q);
const fileName = `${NAME} MIS ${monthWords(month)}.pdf`;
const pdf = (n: number) => Buffer.from(`%PDF-1.4\n1 0 obj<<>>endobj\n% made-up ${n}\ntrailer<<>>\n%%EOF`);
let seq = 0;

async function sql(text: string, args: unknown[] = []) {
  const cfg = dbConfig(E2E_DB_ENV);
  const db = new Client({ connectionString: cfg.url, ssl: pgSsl(cfg) });
  await db.connect();
  try {
    return await db.query(text, args);
  } finally {
    await db.end();
  }
}

/** Posts a webhook call as Meta would: the raw JSON signed with the app secret. */
async function hook(request: APIRequestContext, from: string, message: Record<string, unknown>, sign = true) {
  seq += 1;
  const body = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ id: "waba", changes: [{ field: "messages", value: { messaging_product: "whatsapp", messages: [{ id: `wamid.e2e.${Date.now()}.${seq}`, from, timestamp: "1700000000", ...message }] } }] }],
  });
  const sig = "sha256=" + createHmac("sha256", WA_TEST.WA_APP_SECRET).update(body).digest("hex");
  return request.post("/api/whatsapp/webhook", { data: body, headers: { "content-type": "application/json", ...(sign ? { "x-hub-signature-256": sig } : {}) } });
}

const doc = (mediaId: string, name: string, caption?: string) => ({ type: "document", document: { id: mediaId, filename: name, mime_type: "application/pdf", ...(caption ? { caption } : {}) } });
const text = (body: string) => ({ type: "text", text: { body } });
const press = (id: string) => ({ type: "interactive", interactive: { type: "button_reply", button_reply: { id, title: "x" } } });
/** The texts the mock got for our number, waited on until one matches. */
const replied = (match: string | RegExp) =>
  expect.poll(() => mock.texts(ME).some((t) => (typeof match === "string" ? t.includes(match) : match.test(t))), { timeout: 30_000 }).toBe(true);

/** The result maker for the company, from the Invested list. */
async function openResults(page: Page) {
  await page.goto("/");
  await openTab(page, "Invested");
  await openCompany(page, NAME);
  await page.locator(".drawer.open").getByRole("tab", { name: "Numbers" }).click();
  await page.getByRole("button", { name: "Make result" }).click();
  await expect(page.getByLabel("Result quarter")).toHaveValue(q);
}

async function cleanUp() {
  await sql(`delete from "WaReview"; delete from "WaMessage"; delete from "WaUnknown"; delete from "WaGroup"; delete from "WaLog"`);
  await sql(`update "User" set "teamMemberId" = null, role = 'EDITOR' where id = 'e2e-person'`);
  await sql(`delete from "MisReadJob" where "companyId" = $1`, [CO]);
  await sql(`delete from "Company" where id = $1`, [CO]);
  await sql(`delete from "TeamMember" where id = $1`, [TM]);
}

test.beforeAll(async () => {
  await mock.start();
  await cleanUp();
  await sql(`insert into "Company"(id, name, status, stage, "createdById", "updatedAt") values ($1, $2, 'INVESTED', 'NOT_ASSIGNED', 'e2e-seed', now())`, [CO, NAME]);
  await sql(`insert into "TeamMember"(id, name, "nameKey", "inPe", "whatsappNumber", "whatsappVerifiedAt") values ($1, 'Asha Testwala', 'asha testwala wa', true, $2, now())`, [TM, ME]);
  await sql(`update "User" set "teamMemberId" = $1 where id = 'e2e-person'`, [TM]);
});

test.afterAll(async () => {
  await cleanUp();
  await mock.stop();
});

test("webhook: only signed calls, the handshake needs our token, unknown numbers are not downloaded or answered", async ({ request }) => {
  expect((await hook(request, ME, text("status"), false)).status()).toBe(401);
  const ok = await request.get(`/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=${WA_TEST.WA_VERIFY_TOKEN}&hub.challenge=4242`);
  expect(ok.status()).toBe(200);
  expect(await ok.text()).toBe("4242");
  expect((await request.get(`/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=4242`)).status()).toBe(403);

  mock.media("media-stranger", pdf(0));
  expect((await hook(request, STRANGER, doc("media-stranger", "someone.pdf"))).status()).toBe(200);
  await expect.poll(async () => (await sql(`select count(*)::int as n from "WaUnknown" where "fromNumber" = $1`, [STRANGER])).rows[0].n, { timeout: 30_000 }).toBe(1);
  expect(mock.downloads).not.toContain("media-stranger");
  expect(mock.texts(STRANGER)).toEqual([]);
});

test("an MIS from a verified number: filed, a duplicate refused, undo, filed again", async ({ request }) => {
  // Not a file: a photo gets a hint, nothing is filed.
  await hook(request, ME, { type: "image", image: { id: "img-1" } });
  await replied("Send the MIS as a file");

  mock.media("media-1", pdf(1));
  await hook(request, ME, doc("media-1", fileName, `${NAME.toLowerCase()} ${monthWords(month)}`));
  await replied(`Got it: ${NAME} · MIS · ${monthWords(month)} · filed.`);
  const files = async () => (await sql(`select via, quarter from "File" where "companyId" = $1 and kind = 'MIS'`, [CO])).rows;
  expect(await files()).toEqual([{ via: "WHATSAPP", quarter: q }]);

  // The same bytes again: refused, nothing new filed.
  mock.media("media-2", pdf(1));
  await hook(request, ME, doc("media-2", fileName, NAME));
  await replied("Already have this file");
  expect(await files()).toHaveLength(1);

  await hook(request, ME, text("undo"));
  await replied("Undone: the file is removed.");
  await expect.poll(files).toEqual([]);

  // No company in the caption or name: asked which, with buttons; the answer files it.
  mock.media("media-3", pdf(3));
  const before = mock.sent.length;
  await hook(request, ME, doc("media-3", `MIS ${monthWords(month)}.pdf`, "tinmark rivet"));
  await replied("Which company is this MIS for?");
  const ask = mock.sent.slice(before).find((m) => m.body === "Which company is this MIS for?");
  const pick = ask?.ids.find((i) => i.startsWith(`co:${CO}:`));
  expect(pick).toBeTruthy();
  expect(ask?.ids.some((i) => i.startsWith("co-other:"))).toBe(true);
  await hook(request, ME, press(pick ?? ""));
  await expect.poll(files).toHaveLength(1);
});

test("the read closes the quarter: a result to review, Settings · WhatsApp, approve to the group, marks on the desk", async ({ page, request }) => {
  test.setTimeout(240_000);
  // Made-up figures, pasted on the desk for the quarter and the one before (the read itself is an AI call: not in tests).
  await page.goto("/");
  await openTab(page, "Invested");
  await row(page, NAME).locator("td.c-amt").first().click();
  const drawer = page.locator(".drawer.open");
  await drawer.getByRole("tab", { name: "Numbers" }).click();
  const np = page.locator(".np");
  await np.locator("summary", { hasText: "Edit figures" }).click();
  await np.getByRole("button", { name: "Paste from Excel" }).click();
  const paste = page.getByRole("dialog", { name: "Paste from Excel" });
  await paste.getByLabel("Table").fill([`Rs Cr\t${quarterLabel(shiftQuarter(q, -1))}\t${quarterLabel(q)}`, "Revenue\t40\t50", "EBITDA\t4\t6"].join("\n"));
  await paste.getByRole("button", { name: "Review figures" }).click();
  await page.getByRole("dialog", { name: /Review figures/ }).getByRole("button", { name: "Save 2 lines" }).click();
  await expect(page.locator(".toast")).toContainText("Saved 4 figures");

  // The MIS read finishes (as the worker would), and the month closes the quarter: the result goes to review.
  const msg = (await sql(`select id, "fileId" from "WaMessage" where "companyId" = $1 and status = 'FILED' order by "receivedAt" desc limit 1`, [CO])).rows[0];
  expect(msg).toBeTruthy();
  await sql(
    `insert into "MisReadJob"(id, "companyId", "fileId", status, result, "createdById", "finishedAt") values ('e2e-wa-read', $1, $2, 'DONE', $3, 'e2e-person', now())`,
    [CO, msg.fileId, JSON.stringify({ fileName, saved: { figures: 4, lines: 2, newLines: 0, issues: 0 } })],
  );
  await sql(`update "WaMessage" set status = 'READING', "readJobId" = 'e2e-wa-read' where id = $1`, [msg.id]);
  await hook(request, ME, text("status")); // any webhook call wakes the worker at once
  await replied(`${NAME} · ${quarterLabel(q)} result for review.`);
  const review = mock.sent.find((m) => m.to === ME && m.ids.some((i) => i.startsWith("rv:approve:")));
  expect(review?.ids).toEqual([expect.stringMatching(/^rv:approve:/), "open", expect.stringMatching(/^rv:hold:/)]);
  expect(mock.sent.some((m) => m.to === ME && m.type === "image")).toBe(true);
  expect(await mock.texts(ME).some((t) => /\d+(\.\d+)?\s?(Cr|%)/.test(t))).toBe(false); // no figure in any text

  // Results on the desk: waiting for review.
  await openResults(page);
  await expect(page.getByLabel("WhatsApp review")).toContainText("From WhatsApp (Asha Testwala): waiting for review");

  // Settings · WhatsApp (admins): the verified number, and the results group made from here.
  await sql(`update "User" set role = 'ADMIN' where id = 'e2e-person'`);
  await page.goto("/");
  await page.getByRole("button", { name: "Settings · WhatsApp" }).click();
  const st = page.getByRole("dialog", { name: "Settings · WhatsApp" });
  await expect(st).toContainText("Connected.");
  await expect(st.locator(".wa-row", { hasText: "Asha Testwala" }).first()).toContainText("Verified");
  await expect(st).toContainText("No group yet");
  await st.getByRole("button", { name: "Create the group" }).click();
  await expect(st).toContainText("1 of 8 members");
  await expect(st).toContainText("sent for review");
  await expect(st).toContainText("From an unknown number");
  await expect(st.locator("td", { hasText: "someone.pdf" })).toBeVisible();
  await page.keyboard.press("Escape");

  // Approve and send, from WhatsApp: the images go to the group with the caption; the result note is saved.
  await hook(request, ME, press(review?.ids[0] ?? ""));
  await replied("Sent to the results group.");
  const toGroup = mock.sent.filter((m) => m.recipientType === "group");
  expect(toGroup[0]?.type).toBe("image");
  expect(toGroup[0]?.body).toBe(`${NAME} · ${quarterLabel(q)} result · from the ${monthWords(month)} MIS · approved by Asha Testwala`);
  const notes = (await sql(`select "originalName", via from "File" where "companyId" = $1 and kind = 'RESULT_NOTE' and quarter = $2`, [CO, q])).rows;
  expect(notes.some((n) => n.originalName.endsWith(".xlsx"))).toBe(true);
  expect(notes.every((n) => n.via === "WHATSAPP")).toBe(true);

  await openResults(page);
  await expect(page.getByLabel("WhatsApp review")).toContainText("approved by Asha Testwala, sent");
  // At 390 px the review line and the header fit: nothing scrolls sideways.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByLabel("WhatsApp review")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1440, height: 900 });

  // The quarterly tracker marks the file "via WhatsApp · Asha Testwala".
  await page.goto("/");
  await openTab(page, "Invested");
  await page.getByRole("tab", { name: "Quarterly tracker" }).click();
  await page.getByRole("button", { name: `MIS received for ${NAME}` }).click();
  await expect(page.locator(".pop")).toContainText("via WhatsApp · Asha Testwala");
});

