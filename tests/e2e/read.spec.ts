import { expect, test, type Page } from "@playwright/test";
import { madeUpRead, madeUpReadV1, madeUpReadV3, madeUpReadV4, madeUpVisuals } from "./madeUpRead";

// Analyst read and the AI view (SPEC §17.7–17.11), on the made-up reads from auth.setup.ts. No AI runs here.
const VOLTARIS = "Voltaris Grid Systems";
/** A read is a tab of the company file, which fills the window (SPEC §10). */
const READ = ".drawer.open .dbody";
const FIXED = "Suggests what to look at first, after outside research. It is not a recommendation.";
/** The words a read's copy may never use (SPEC §17). Only the fixed line may carry one ("recommendation"). */
const VERDICT = /\b(invest(?!ors?\b)\w*|pass(?:es|ed|ing)?|reject\w*|recommend\w*|buy(?:s|ing)?|bought|avoid\w*)\b/i;
/** A score in any form (SPEC §17.10: no number from a read appears anywhere). */
const SCORE = /out of 10|\bscores?\b/i;
/** The six stages on made-up companies (auth.setup.ts). */
const STAGES: [string, string][] = [
  ["Aster Ceramics", "Very high"],
  [VOLTARIS, "High"],
  ["Cobalt Couriers", "Medium"],
  ["Dune Textiles", "Low"],
  ["Ember Robotics", "On hold"],
  ["Fjord Foods", "Unsure"],
];

const rowOf = (page: Page, name: string) => page.locator("tr", { has: page.getByRole("button", { name, exact: true }) });
const tableOrder = async (page: Page) => page.locator("table.grid tbody .co-name").allTextContents();

test("AI view: the column with all six stages, set priority to see, the filter, and no sort", async ({ page }) => {
  await page.goto("/");
  const head = page.locator("table.grid thead");
  await expect(head.getByRole("columnheader", { name: "AI view" })).toHaveCount(1);
  await expect(head.getByRole("columnheader", { name: "Read", exact: true })).toHaveCount(0);
  for (const [name, label] of STAGES) {
    const cell = rowOf(page, name).locator(".av-cell");
    await expect(cell.locator(".av-chip")).toHaveText(label);
    await expect(cell.locator(".av-reason")).toBeVisible();
    expect(await cell.innerText()).not.toMatch(/\d/); // no number in the cell
    // The reason wraps inside its column: it never runs under the next ones
    const td = await rowOf(page, name).locator("td.c-read").boundingBox();
    const reason = await cell.locator(".av-reason").boundingBox();
    expect(td && reason && reason.x + reason.width <= td.x + td.width + 1).toBe(true);
  }
  await expect(rowOf(page, "Kestrel Foods").getByRole("button", { name: "AI view for Kestrel Foods: no read yet" })).toBeVisible();

  // Shown on every deal, priority or not (SPEC §17.9, 2026-12-02); setting a priority changes nothing in the cell
  const garnet = rowOf(page, "Garnet Labs");
  await expect(garnet.locator(".av-chip")).toHaveText("High");
  await expect(garnet.locator(".av-cell")).not.toContainText("Set priority to see");
  await garnet.getByRole("combobox", { name: "Priority for Garnet Labs" }).selectOption("5");
  await expect(garnet.locator(".av-chip")).toHaveText("High");
  await garnet.getByRole("combobox", { name: "Priority for Garnet Labs" }).selectOption("");
  await expect(garnet.locator(".av-chip")).toHaveText("High");

  // No sort uses the AI view
  const sorts = await page.getByRole("combobox", { name: "Sort" }).locator("option").allTextContents();
  expect(sorts.filter((s) => /AI view|read|stage, ai/i.test(s))).toEqual([]);

  // The AI view filter: six stages and "No read"; a deal with no priority is matched like any other
  await page.getByRole("button", { name: "AI view", exact: true }).click();
  await page.getByRole("checkbox", { name: "Unsure" }).check();
  await expect(page.locator("table.grid tbody tr")).toHaveCount(1);
  await expect(page.locator("table.grid tbody tr")).toContainText("Fjord Foods");
  await expect(page).toHaveURL(/view=UNSURE/);
  await page.getByRole("checkbox", { name: "Unsure" }).uncheck();
  await page.getByRole("checkbox", { name: "High", exact: true }).check();
  await expect(page.locator("table.grid tbody")).toContainText(VOLTARIS);
  await expect(page.locator("table.grid tbody")).toContainText("Garnet Labs");
  await page.getByRole("checkbox", { name: "High", exact: true }).uncheck();
  await page.getByRole("checkbox", { name: "No read" }).check();
  await expect(page.locator("table.grid tbody")).toContainText("Kestrel Foods");
  await expect(page.locator("table.grid tbody")).not.toContainText(VOLTARIS);
  await page.keyboard.press("Escape");
});

test("read: the Read tab, in order, as text, with the team's priority beside the AI view; earlier format shown without scores", async ({ page }) => {
  await page.goto("/");
  const row = rowOf(page, VOLTARIS);
  await row.locator(".av-cell").click();
  await expect(page.getByRole("tab", { name: "Read" })).toHaveAttribute("aria-selected", "true");
  const tab = page.locator(READ);
  const block = tab.getByRole("region", { name: "AI view" });
  await expect(block.locator(".av-chip")).toHaveText("High");
  await expect(block).toContainText("One of three approved vendors, with a tender coming up.");
  await expect(block).toContainText("Team P1 · AI view High");
  await expect(block.getByRole("list", { name: "Reasons" })).toContainText("Thesis match");
  await expect(tab.getByText(FIXED)).toBeVisible();
  await expect(tab.getByText("Makes smart meter enclosures for state utilities.")).toBeVisible();
  await expect(tab.getByText("Kind of business: Industrial maker")).toBeVisible();
  await expect(tab.getByText("Medium confidence")).toBeVisible();
  const order = await tab.locator("h3.sec-title").allTextContents();
  expect(order.slice(0, 6)).toEqual(["What was found", "Who else does this", "How hard is it", "Where it ranks", "Market", "Public record"]);
  await expect(tab.getByText("What stops a well-funded rival, and what outside the deck shows it?")).toBeVisible();
  await expect(tab.getByText("From the deck").first()).toBeVisible();
  await expect(tab.getByText("Contradicted")).toBeVisible();
  await expect(tab.getByText("Test principle about proof over claims.")).toBeVisible();
  const link = tab.getByRole("link", { name: "Annual report" });
  await expect(link).toHaveAttribute("href", "https://rival.example/annual-report");
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  await expect(tab.getByRole("button", { name: /Team score/ })).toHaveCount(0); // team scores withdrawn

  // No score and no verdict word in the rendered copy, except the fixed line
  const copy = (await tab.innerText()).replace(FIXED, "");
  expect(copy).not.toMatch(SCORE);
  expect(copy).not.toMatch(VERDICT);
  expect(await block.locator(".av-head").innerText()).not.toMatch(/\d/);

  // Earlier reads: the schema 1 read is listed as earlier format and opens read-only, without any score
  const earlier = tab.getByRole("region", { name: "Earlier reads" });
  await expect(earlier).toContainText("Earlier format");
  await earlier.getByRole("button", { name: /Earlier format/ }).click();
  await expect(tab.getByText("An earlier read, from", { exact: false })).toBeVisible();
  await expect(block).toContainText("Earlier format: this read has no AI view.");
  await expect(tab.getByText("Earlier finding on position.")).toBeVisible();
  const old = await tab.innerText();
  expect(old).not.toMatch(SCORE);
  expect(old).not.toMatch(/\b(7\.5|8\.5|7\.0)\b/);
  await tab.getByRole("button", { name: "Back to the current read" }).click();

  // Small qualified vendor checked, with a note; History records it. The team's shorthand never shows.
  expect(await tab.innerText()).not.toMatch(/sweet[\s-]*spot/i);
  await tab.getByRole("button", { name: "Mark small qualified vendor as checked" }).click();
  await tab.getByRole("textbox").fill("Called both utilities' vendor cells.");
  await tab.getByRole("button", { name: "Mark as checked" }).click();
  await expect(tab.getByText("Small qualified vendor (checked)")).toBeVisible();
  await page.getByRole("tab", { name: "History" }).click();
  await expect(page.locator(".dbody")).toContainText(/small qualified vendor marked as checked/i);
  await page.keyboard.press("Escape");
  await expect(tab).toHaveCount(0);

  // A company whose priority is unset: the AI view shows, with the team's priority marked as not set
  await rowOf(page, "Garnet Labs").locator(".av-cell").click();
  const garnetView = page.locator(READ).getByRole("region", { name: "AI view" });
  await expect(garnetView.locator(".av-chip")).toHaveText("High");
  await expect(garnetView).toContainText("Team priority not set · AI view High");
  await expect(page.locator(READ).getByRole("heading", { name: "What was found" })).toBeVisible();
});

test("read: POST /api/reads refuses a read for each code check, and checks where it came from", async ({ page, baseURL }) => {
  await page.goto("/");
  const origin = new URL(baseURL ?? "http://127.0.0.1:3100").origin;
  const post = (data: unknown, headers: Record<string, string> = { Origin: origin, "Content-Type": "application/json" }) => page.request.post("/api/reads", { data: JSON.stringify(data), headers });
  type Result = { company: string | null; ok: boolean; reasons?: { code: string; message: string }[] };
  const result = async (data: unknown): Promise<Result | undefined> => {
    const res = await post(data);
    expect(res.status()).toBe(200);
    return ((await res.json()) as { results: Result[] }).results[0];
  };
  const refused = async (data: unknown): Promise<string[]> => {
    const r = await result(data);
    expect(r?.ok).toBe(false);
    return (r?.reasons ?? []).map((x) => x.code);
  };
  const base = () => madeUpRead(VOLTARIS);
  type R = ReturnType<typeof base>;
  const edit = (f: (r: R) => void) => {
    const r = base();
    f(r);
    return r;
  };
  const why = (kind: string, sources: string[] = ["s3"], deck = false) => ({ kind, text: "A made-up reason.", sources, deck });

  // Schema 1 and any score field are refused
  const v1 = await result(madeUpReadV1(VOLTARIS));
  expect(v1?.reasons).toEqual([{ code: "EARLIER_FORMAT", at: "schema", message: "Earlier format: write the read in schema 4." }]);
  expect(await refused({ ...base(), scores: [] })).toContain("SHAPE");
  expect(await refused({ ...base(), overall: { score: 7 } })).toContain("SHAPE");
  // Every code check
  expect(await refused(edit((r) => r.factors.reverse()))).toContain("FACTOR_KEYS");
  expect(await refused(edit((r) => ((r.view.stage = "VERY_HIGH"), (r.view.reasons = [why("CLOCK")]))))).toContain("STAGE_VERY_HIGH");
  expect(await refused(edit((r) => (r.view.reasons = [])))).toContain("STAGE_HIGH");
  expect(await refused(edit((r) => ((r.view.stage = "ON_HOLD"), (r.view.reasons = []))))).toContain("STAGE_ON_HOLD");
  expect(await refused(edit((r) => r.view.reasons.push(why("BLOCKER"))))).toContain("BLOCKER_STAGE");
  expect(await refused(edit((r) => ((r.view.stage = "ON_HOLD"), (r.view.reasons = [why("BLOCKER", [], false)]))))).toContain("BLOCKER_SOURCE");
  expect(await refused(edit((r) => (r.view.reasons = [why("SPIKE", ["s1"])])))).toContain("SPIKE_SOURCE");
  expect(await refused(edit((r) => (r.flags[0].sources = ["s99"])))).toContain("UNKNOWN_SOURCE");
  expect(await refused(edit((r) => r.sources.push({ ...r.sources[0] })))).toContain("DUPLICATE_SOURCE");
  expect(await refused(edit((r) => (r.sources[0].url = "javascript:alert(1)")))).toContain("BAD_URL");
  expect(await refused(edit((r) => (r.notChecked = [])))).toContain("NOT_CHECKED_EMPTY");
  expect(await refused(edit((r) => (r.view.reason = "We recommend a closer look.")))).toContain("BANNED_WORD");
  expect(await refused(edit((r) => (r.openQuestions = ["When — and how?"])))).toContain("EM_DASH");
  expect(await refused(edit((r) => (r.thesis[0].code = "PR99")))).toContain("UNKNOWN_PRINCIPLE");
  expect(await refused(edit((r) => (r.theme.code = "T03")))).toContain("UNKNOWN_THEME"); // cross-sector
  expect(await refused(edit((r) => (r.highlights[0].code = "H02")))).toContain("UNKNOWN_HIGHLIGHT");
  expect(await refused({ ...base(), extra: true })).toContain("SHAPE");
  expect(await refused({ ...base(), padding: "x".repeat(100_000) })).toContain("TOO_LARGE");
  expect(await refused(madeUpRead("No Such Company Pvt Ltd"))).toContain("NO_COMPANY");
  expect(await refused(madeUpRead("Mokobara"))).toContain("NO_COMPANY"); // Invested: reads are for Pipeline and Rejected

  // A list: one result per read, a refused one does not stop the other
  const res = await post([edit((r) => (r.notChecked = [])), madeUpRead("No Such Company Pvt Ltd")]);
  expect(((await res.json()) as { results: Result[] }).results.map((r) => r.ok)).toEqual([false, false]);

  // Same origin and JSON only
  expect((await post(base(), { "Content-Type": "application/json" })).status()).toBe(403);
  expect((await post(base(), { Origin: "https://elsewhere.example", "Content-Type": "application/json" })).status()).toBe(403);
  expect((await post(base(), { Origin: origin, "Content-Type": "text/plain" })).status()).toBe(415);

  // Nothing was loaded: the table still shows the fixture's read
  await page.reload();
  await expect(rowOf(page, VOLTARIS).locator(".av-chip")).toHaveText("High");
});

test("thesis: how the AI view works, and the Second look list", async ({ page }) => {
  await page.goto("/?view=thesis");
  await page.getByRole("tab", { name: "How the AI view works" }).click();
  // Medium is explained as Medium high and Medium low; plain Medium is only for earlier reads (§17.7)
  const chip = (label: string) => page.locator(".ev-body .av-chip", { hasText: new RegExp(`^${label}$`) });
  for (const label of [...STAGES.map(([, l]) => l).filter((l) => l !== "Medium"), "Medium high", "Medium low"]) await expect(chip(label)).toHaveCount(1);
  await expect(chip("Medium")).toHaveCount(0);
  for (const k of ["Clock", "Thesis match", "Spike", "Outside trigger", "Blocker"]) await expect(page.locator(".ev-body").getByText(k, { exact: true })).toBeVisible();
  await expect(page.getByRole("tab", { name: "How deals are scored" })).toHaveCount(0);
  const thesisCopy = await page.locator(".ev-body").innerText();
  expect(thesisCopy).not.toMatch(SCORE);
  expect(thesisCopy).not.toMatch(VERDICT);

  // Second look: higher than the team (Aster P5, Very high), unsure (Fjord), on hold at P2 (Ember), high with no
  // priority (Garnet); by priority, a deal with none last
  await page.getByRole("tab", { name: "Second look 4" }).click();
  const list = page.getByRole("region", { name: "Second look" });
  const names = await list.locator("tbody .th-link").allTextContents();
  expect(names).toEqual(["Ember Robotics", "Fjord Foods", "Aster Ceramics", "Garnet Labs"]);
  await expect(list.locator("tr", { hasText: "Aster Ceramics" })).toContainText("AI view is higher than the team's priority");
  await expect(list.locator("tr", { hasText: "Fjord Foods" })).toContainText("The AI could not judge this");
  await expect(list.locator("tr", { hasText: "Ember Robotics" })).toContainText("A fact may block this deal");
  await expect(list.locator("tr", { hasText: "Garnet Labs" })).toContainText("AI view is high, team priority not set");
  await expect(list.locator("tr", { hasText: "Garnet Labs" })).toContainText("Not set");
  // The AI view below the team's priority is never listed (Dune P1, Low)
  await expect(list).not.toContainText("Dune Textiles");
  await expect(list).not.toContainText(VOLTARIS);
  expect(await list.innerText()).not.toMatch(VERDICT);
});

test("read: the waiting list, Load a read from a file; the priority and the default order do not move", async ({ page }) => {
  await page.goto("/");
  const before = await tableOrder(page);
  const kestrel = rowOf(page, "Kestrel Foods");
  await expect(kestrel.getByRole("combobox", { name: "Priority for Kestrel Foods" })).toHaveValue("2");

  await page.goto("/?view=thesis");
  // Other specs may add pipeline deals with decks, so the count is read, not assumed.
  const chip = page.getByRole("tab", { name: /^Waiting for a read \d+$/ });
  const waiting = Number(/(\d+)\s*$/.exec((await chip.textContent()) ?? "")?.[1]);
  expect(waiting).toBeGreaterThanOrEqual(1);
  await chip.click();
  const list = page.getByRole("region", { name: "Waiting for a read" });
  await expect(list).toContainText("Kestrel Foods");
  await expect(list).toContainText("No read yet");

  // A Very high read for a P2 deal: the team's priority and the table's order stay as they were
  const file = { name: "kestrel.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(madeUpRead("Kestrel Foods", { stage: "VERY_HIGH", theme: "T02" }))) };
  await list.locator('input[type="file"]').setInputFiles(file);
  await expect(list.getByRole("status", { name: "Load results" })).toContainText("Kestrel Foods: loaded");
  await expect(page.getByRole("tab", { name: `Waiting for a read ${waiting - 1}` })).toBeVisible();
  // The same file again is stored once and still loads
  await list.locator('input[type="file"]').setInputFiles(file);
  await expect(list.getByRole("status", { name: "Load results" })).toContainText("Kestrel Foods: loaded");

  await page.goto("/");
  expect(await tableOrder(page)).toEqual(before);
  const row = rowOf(page, "Kestrel Foods");
  await expect(row.getByRole("combobox", { name: "Priority for Kestrel Foods" })).toHaveValue("2");
  await expect(row.locator(".av-chip")).toHaveText("Very high");
  await row.locator(".av-cell").click();
  await expect(page.locator(READ).getByRole("button", { name: "Snacks test" })).toBeVisible();
  await page.getByRole("tab", { name: "History" }).click();
  await expect(page.locator(".dbody")).toContainText(/read loaded: ai view very high/i);
  await expect(page.locator(".dbody")).not.toContainText(/out of 10/i);
});

test("rendered copy: no score anywhere on Pipeline and Rejected", async ({ page }) => {
  await page.goto("/");
  const views = page.locator(".av-cell");
  for (const t of await views.allInnerTexts()) {
    expect(t).not.toMatch(/\d/);
    expect(t).not.toMatch(SCORE);
    expect(t).not.toMatch(VERDICT);
  }
  expect(await page.locator("table.grid").innerText()).not.toMatch(SCORE);
  await page.getByRole("tab", { name: /Rejected/ }).click();
  // The fixtures have no rejected deal unless another spec rejects one: the filter is there either way
  await expect(page.getByRole("button", { name: "AI view", exact: true })).toBeVisible();
  if (await page.locator("table.grid").count()) {
    await expect(page.locator("table.grid thead").getByRole("columnheader", { name: "AI view" })).toHaveCount(1);
    expect(await page.locator("table.grid").innerText()).not.toMatch(SCORE);
  }
  await page.getByRole("tab", { name: /Invested/ }).click();
  await expect(page.getByRole("button", { name: "AI view", exact: true })).toHaveCount(0);
});

test.describe("read on a phone, in dark mode, by keyboard", () => {
  test.use({ viewport: { width: 390, height: 844 }, colorScheme: "dark" });
  test("no sideways page scroll; the card shows the AI view under the priority; the Read tab works from the keyboard", async ({ page }) => {
    await page.goto("/");
    const list = page.getByRole("list", { name: "Companies" });
    const card = list.getByRole("button", { name: VOLTARIS, exact: true });
    await expect(card).toBeVisible();
    await expect(list.locator("li", { hasText: "Aster Ceramics" }).locator(".dc-view .av-chip")).toHaveText("Very high");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await card.focus();
    await page.keyboard.press("Enter");
    const readTab = page.getByRole("tab", { name: "Read" });
    await readTab.focus();
    await page.keyboard.press("Enter");
    await expect(readTab).toHaveAttribute("aria-selected", "true");
    await expect(page.getByText(FIXED)).toBeVisible();
    await page.getByRole("heading", { name: "Sources", exact: true }).scrollIntoViewIfNeeded();
    const drawerOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(drawerOverflow).toBeLessThanOrEqual(0);
    const panel = await page.locator(".dbody").evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(panel).toBeLessThanOrEqual(0);
  });
});

// Last in the file: it gives Garnet Labs a priority, which the tests above expect unset.
test("read: Very high sets P1 on an unprioritised deal, and a later lower read does not undo it (§17.9)", async ({ page, baseURL }) => {
  await page.goto("/");
  const origin = new URL(baseURL ?? "http://127.0.0.1:3100").origin;
  const load = async (stage: "VERY_HIGH" | "MEDIUM", reason: string) => {
    const res = await page.request.post("/api/reads", {
      // No theme, so the theme counts that thesis.spec checks stay as the fixtures set them.
      data: JSON.stringify(madeUpRead("Garnet Labs", { stage, reason, theme: null })),
      headers: { Origin: origin, "Content-Type": "application/json" },
    });
    expect(((await res.json()) as { results: { ok: boolean }[] }).results[0]?.ok).toBe(true);
  };
  const garnet = rowOf(page, "Garnet Labs");
  const priority = garnet.getByRole("combobox", { name: "Priority for Garnet Labs" });
  await expect(priority).toHaveValue("");

  await load("VERY_HIGH", "A made-up Very high line.");
  await page.reload();
  await expect(priority).toHaveValue("1");
  await expect(garnet.locator(".av-chip")).toHaveText("Very high");
  await garnet.locator(".av-cell").click();
  await page.getByRole("tab", { name: "History" }).click();
  await expect(page.locator(".dbody")).toContainText(/priority set to p1 by the ai view \(very high\)/i);
  await page.keyboard.press("Escape");

  // A later, lower read leaves the P1: it is now the team's
  await load("MEDIUM", "A made-up Medium line.");
  await page.goto("/"); // the read is a page of its own, so a reload would stay on it
  await expect(priority).toHaveValue("1");
  await expect(garnet.locator(".av-chip")).toHaveText("Medium");
});

test("read: a schema 3 read loads and shows in the spec's order; the schema 2 read comes back unchanged", async ({ page, baseURL }) => {
  const origin = new URL(baseURL ?? "http://localhost:3100").origin;
  const post = async (data: unknown) => {
    const res = await page.request.post("/api/reads", { data: JSON.stringify(data), headers: { Origin: origin, "Content-Type": "application/json" } });
    return ((await res.json()) as { results: { ok: boolean; reasons?: { code: string }[] }[] }).results[0];
  };
  await page.goto("/");
  expect(await post(madeUpReadV3(VOLTARIS))).toMatchObject({ ok: true });
  // A schema 3 read with one question is refused with a reason that names where
  const one = { ...madeUpReadV3(VOLTARIS), questions: madeUpReadV3(VOLTARIS).questions.slice(0, 1) };
  expect(await post(one)).toMatchObject({ ok: false, reasons: [{ code: "SHAPE", at: "questions" }] });

  await page.reload();
  await rowOf(page, VOLTARIS).locator(".av-cell").click();
  const tab = page.locator(READ);
  const block = tab.getByRole("region", { name: "AI view" });
  await expect(block.locator(".av-chip")).toHaveText("High");
  await expect(block).toContainText("One of three approved makers for the state utilities");
  await expect(block).toContainText("The catch: Filings lag the plan by a year");
  await expect(tab.getByText("Kind of business: Pre-IPO")).toBeVisible();
  const order = await tab.locator("h3.sec-title").allTextContents();
  expect(order.slice(0, 5)).toEqual(["The questions", "Also worth knowing", "What would change our view", "What we couldn't check", "The research behind this"]);
  expect(order.indexOf("Sources")).toBeGreaterThan(order.indexOf("Things to know"));
  expect(order.indexOf("Things to know")).toBeGreaterThan(order.indexOf("The research behind this"));
  const qs = tab.locator(".rd-q");
  await expect(qs).toHaveCount(2);
  await expect(qs.first().getByRole("table")).toContainText("Example Meters Ltd");
  await expect(qs.first().locator(".rd-effect")).toHaveText("Helps");
  await expect(qs.nth(1).locator(".rd-effect")).toHaveText("Hurts");
  await expect(qs.first()).toContainText("So: Hard: the list is short and slow to join.");
  const groups = tab.locator(".rd-group summary");
  await expect(groups).toHaveText([/^Company filings/, /^Concalls/, /^Deck vs public record/]);
  await groups.nth(1).click();
  await expect(tab.getByText("No listed peer discusses enclosures.").last()).toBeVisible();
  const copy = (await tab.innerText()).replace(FIXED, "");
  expect(copy).not.toMatch(SCORE);
  expect(copy).not.toMatch(VERDICT);
  await groups.nth(0).click();
  await groups.nth(2).click();
  await page.setViewportSize({ width: 1440, height: 2400 });
  await tab.locator(".rd").scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath("read-schema-3.png") });
  await page.keyboard.press("Escape");

  // Back to the schema 2 read, as it was
  expect(await post(madeUpRead(VOLTARIS, { stage: "HIGH" }))).toMatchObject({ ok: true });
});

test("read: a schema 4 read shows the business before what decides the deal", async ({ page, baseURL }) => {
  const origin = new URL(baseURL ?? "http://localhost:3100").origin;
  const post = async (data: unknown) => {
    const res = await page.request.post("/api/reads", { data: JSON.stringify(data), headers: { Origin: origin, "Content-Type": "application/json" } });
    return ((await res.json()) as { results: { ok: boolean; reasons?: { code: string }[] }[] }).results[0];
  };
  await page.goto("/");
  const read = madeUpReadV4(VOLTARIS);
  const label = "The numbers that decide it";
  read.business.find((b) => b.part === "QUALITY")!.items = [
    { text: "Margins held at 12% for three years.", sources: ["s4"], deck: false, label, figure: "12%" },
    { text: "Order cover is not given.", sources: [], deck: true, label },
    { text: "Costs take the rest.", sources: [], deck: true, label: "Where the money goes" },
    { text: "Stock is paid for in advance.", sources: [], deck: true, label: "Does profit turn into cash" },
  ];
  expect(await post({ ...read, business: read.business.slice(0, 8) })).toMatchObject({ ok: false, reasons: [{ code: "SHAPE", at: "business" }] });
  expect(await post(read)).toMatchObject({ ok: true });

  await page.reload();
  await rowOf(page, VOLTARIS).locator(".av-cell").click();
  const tab = page.locator(READ);
  await expect(tab.getByRole("region", { name: "AI view" })).toContainText("The catch Filings lag the plan by a year");
  const order = (await tab.locator("h3").allTextContents()).map((t) => t.trim());
  expect(order.slice(0, 6)).toEqual(["The business", "What decides this deal", "Also worth knowing", "What would change our view", "What we couldn't check", "The research behind this"]);

  const parts = tab.locator(".ck-part");
  await expect(parts.locator("h4")).toHaveText([
    "What it does and how it makes money",
    "The market",
    "What the industry's calls say",
    "Where it stands",
    "The moat",
    "The people",
    "The numbers",
    "The deal, the price and the exit",
    "Where the deck and the record differ",
  ]);
  // Every part is open: nothing to click, and each part's status is written out
  await expect(parts.locator("details")).toHaveCount(0);
  await expect(parts.nth(0).locator(".ck-status")).toContainText("Covered");
  await expect(parts.nth(1).locator(".ck-status")).toContainText("Gap in research");
  await expect(parts.nth(8).locator(".ck-status")).toContainText("Deck disagrees");
  await expect(parts.nth(0).locator(".rd-deck")).toHaveText(["deck"]);
  await expect(parts.nth(5).locator("a").first()).toBeVisible();
  await expect(parts.nth(1)).toContainText("Demand follows tenders.");
  await expect(parts.nth(1).locator(".ck-gap")).toHaveText("Not found: No independent market size was found.");
  await expect(parts.nth(3).getByRole("table")).toContainText("Example Meters Ltd");
  await expect(parts.nth(2).locator(".ck-gap")).toHaveText("Not found: No listed rival discusses enclosures.");
  await expect(parts.nth(8).locator(".ck-mark")).toHaveText(["✓", "✗", "?"]);
  await expect(parts.nth(8).getByRole("img", { name: "not in deck" })).toBeVisible();
  // The numbers: the deciding ones as cards, the scorecard after the money flow, then the other sub-heads
  const numbers = parts.nth(6);
  await expect(numbers.locator(".ck-nums > li")).toHaveCount(2);
  await expect(numbers.locator(".ck-nums strong")).toHaveText(["12%"]);
  await expect(numbers.locator("h5, table")).toHaveText(["The numbers that decide it", "Where the money goes", /Gross margin/, "Does profit turn into cash"]);
  await expect(tab.locator(".ck-q")).toHaveCount(2);

  // A tile and the bar that stays on screen both jump to a part
  await expect(tab.locator(".ck-tile")).toHaveCount(9);
  await tab.locator(".ck-tile", { hasText: "The moat" }).click();
  await expect(parts.nth(4).locator("h4")).toBeInViewport();
  await expect(page).toHaveURL(/sec=read/);
  const bar = tab.getByRole("navigation", { name: "Jump to a part" });
  await expect(bar).toBeInViewport();
  await bar.getByRole("link", { name: "What decides this deal" }).click();
  await expect(tab.getByRole("heading", { name: "What decides this deal" })).toBeInViewport();
  await expect(bar).toBeInViewport();
  // It sticks right under the header, with no gap for the text to show through
  const top = async (sel: string) => (await page.locator(sel).boundingBox())?.y ?? -1;
  await expect.poll(async () => Math.abs((await top(".drawer.open .ck-bar")) - (await top(READ)))).toBeLessThan(1);

  // Its own colours follow the dashboard's light and dark
  const paper = () => page.locator(".drawer.open .dbody").evaluate((e) => getComputedStyle(e).backgroundColor);
  await page.emulateMedia({ colorScheme: "light" });
  const light = await paper();
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await paper()).not.toBe(light);
  await page.emulateMedia({ colorScheme: "light" });
  const copy = (await tab.innerText()).replace(FIXED, "");
  expect(copy).not.toMatch(SCORE);
  expect(copy).not.toMatch(VERDICT);
  await page.setViewportSize({ width: 1440, height: 3000 });
  await page.screenshot({ path: test.info().outputPath("read-schema-4.png") });
  await page.setViewportSize({ width: 390, height: 2400 });
  await page.screenshot({ path: test.info().outputPath("read-schema-4-phone.png") });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.keyboard.press("Escape");

  // Back to the schema 2 read, as it was
  expect(await post(madeUpRead(VOLTARIS, { stage: "HIGH" }))).toMatchObject({ ok: true });
});

test("read: a schema 4 read's visuals sit under their part, with labels, colours and a tooltip", async ({ page, baseURL }) => {
  const origin = new URL(baseURL ?? "http://localhost:3100").origin;
  const post = async (data: unknown) => {
    const res = await page.request.post("/api/reads", { data: JSON.stringify(data), headers: { Origin: origin, "Content-Type": "application/json" } });
    return ((await res.json()) as { results: { ok: boolean; reasons?: { code: string }[] }[] }).results[0];
  };
  await page.goto("/");
  expect(await post({ ...madeUpReadV4(VOLTARIS), visuals: madeUpVisuals() })).toMatchObject({ ok: true });
  await page.reload();
  await rowOf(page, VOLTARIS).locator(".av-cell").click();
  const parts = page.locator(".drawer.open .dbody .ck-part");
  await expect(page.locator(".drawer.open .dbody .viz")).toHaveCount(4);

  // Last in their part, after what it says and rests on, in the order given
  expect(await parts.nth(0).evaluate((e) => [...e.children].map((x) => x.className).slice(-2))).toEqual(["viz", "viz"]);
  const flow = parts.nth(0).locator(".viz").nth(0);
  await expect(flow.locator(".viz-title")).toHaveText("It makes the box; the utility's contractor fits it");
  await expect(flow.locator(".viz-source")).toHaveText("Source: Deck page 4.");
  await expect(flow.locator(".viz-node")).toHaveCount(6);
  await expect(flow.locator(".viz-arrow")).toHaveCount(4);
  await expect(flow.locator(".viz-node.on")).toContainText("The company");
  await expect(flow.locator(".viz-note")).toContainText("Most of the value sits in the approval");

  // Stacked bars: a legend, totals on top, and a tooltip on each part
  const stack = parts.nth(0).locator(".viz").nth(1);
  await expect(stack.locator(".viz-legend li")).toHaveText(["Enclosures", "Spares"]);
  await expect(stack.locator(".viz-val")).toHaveText(["6", "8", "10"]);
  await stack.locator(".viz-mark").nth(4).hover();
  await expect(stack.locator(".viz-tip")).toContainText("₹8 Cr");
  await expect(stack.locator(".viz-tip")).toContainText("Enclosures, FY26");
  await expect(stack.locator(".viz-tip")).toContainText("Total ₹10 Cr");

  // Scatter: every point labelled, no label over another
  const dots = parts.nth(3).locator(".viz");
  await expect(dots.locator(".viz-pt")).toHaveText(["Example Meters", "Sample Boxes", "The company"]);
  const boxes = await dots.locator(".viz-pt").evaluateAll((els) => els.map((e) => { const b = e.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top + 2, b: b.bottom - 2 }; }));
  for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) expect(a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b).toBe(false);

  // Bars: the negative one is red and below the baseline; a keyboard reaches it
  const bars = parts.nth(6).locator(".viz");
  await expect(bars.locator(".viz-val")).toHaveText(["3", "−1"]);
  await expect(bars.locator(".viz-bar.viz-neg")).toHaveCount(1);
  const baseline = (await bars.locator(".viz-base").boundingBox())?.y ?? 0;
  expect((await bars.locator(".viz-neg").boundingBox())?.y ?? 0).toBeGreaterThanOrEqual(baseline - 1);
  await bars.locator(".viz-mark").nth(1).focus();
  await expect(bars.locator(".viz-tip")).toContainText("−₹1 Cr");

  // On a phone nothing runs past its card
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".drawer.open .dbody .viz")).toHaveCount(4);
  // (the charts redraw at the new width a moment after the resize)
  await expect.poll(() => page.locator(".drawer.open .dbody .viz").evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).length)).toBe(0);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.keyboard.press("Escape");
  expect(await post(madeUpRead(VOLTARIS, { stage: "HIGH" }))).toMatchObject({ ok: true });
});

test("company file: fills the window; summary and read switch in place; Back returns to the list as it was", async ({ page }) => {
  await page.goto("/?sort=name-az");
  await page.locator(".table-wrap").evaluate((el) => (el.scrollTop = 60));
  await rowOf(page, VOLTARIS).locator(".av-cell").click();
  const file = page.locator(".drawer.open");
  const ai = page.locator(READ).getByRole("region", { name: "AI view" });
  await expect(ai).toBeVisible();
  // (the click itself may scroll the row into view, so the place is taken once the file is open)
  const at = await page.locator(".table-wrap").evaluate((el) => el.scrollTop);
  expect(at).toBeGreaterThan(0);
  await expect(page).toHaveURL(/sort=name-az&co=[^&]+&sec=read/);
  await expect.poll(async () => (await file.boundingBox())?.width).toBe(await page.evaluate(() => document.documentElement.clientWidth));
  const link = page.url();

  // Read, summary, read: the second time at once, where it was left
  await page.locator(READ).evaluate((el) => (el.scrollTop = 200));
  await file.getByRole("tab", { name: "Summary" }).click();
  await expect(page).toHaveURL(/sec=summary/);
  await expect(page.locator(READ)).toHaveJSProperty("scrollTop", 0);
  await file.getByRole("tab", { name: "Read" }).click();
  await expect(ai).toBeVisible();
  await expect(page.locator(READ)).toHaveJSProperty("scrollTop", 200);
  // Scrolled down, the header folds to one row and the tabs stay; back at the top it opens again (2026-12-21)
  await expect(file.locator(".dh.folded")).toBeVisible();
  await expect(file.locator(".dh-name")).toBeHidden();
  await expect(file.locator(".dh-mini")).toHaveText(VOLTARIS);
  await expect(file.getByRole("tab", { name: "Summary" })).toBeVisible();
  expect((await file.locator(".dh").boundingBox())?.height ?? 999).toBeLessThan(130);
  await page.screenshot({ path: "test-results/folded-head.png" });
  await page.locator(READ).evaluate((el) => (el.scrollTop = 0));
  await expect(file.locator(".dh-name")).toBeVisible();
  await page.locator(READ).evaluate((el) => (el.scrollTop = 200));
  await expect(file.locator(".dh.folded")).toBeVisible();

  // One Back, whatever was looked at inside: the same sort and place in the list
  await page.goBack();
  await expect(file).toHaveCount(0);
  await expect(page).toHaveURL(/\?sort=name-az$/);
  expect(await page.locator(".table-wrap").evaluate((el) => el.scrollTop)).toBe(at);
  await page.goForward();
  await expect(ai).toBeVisible();
  await file.getByRole("button", { name: "Back to Pipeline" }).click();
  await expect(file).toHaveCount(0);
  await expect(page).toHaveURL(/\?sort=name-az$/);

  // A link opens it, over the same list; the browser's Back still closes it after a reload
  await page.goto(link);
  await expect(ai).toBeVisible();
  await page.reload();
  await expect(ai).toBeVisible();
  await page.goBack();
  await expect(file).toHaveCount(0);
  await expect(page.locator("table.grid")).toBeVisible();

  // The older address of a read, and a company that isn't there
  await page.goto(`/?view=read&co=${new URL(link).searchParams.get("co")}`);
  await expect(ai).toBeVisible();
  await page.goto("/?view=read&co=nobody");
  await expect(page.getByText("This company is not in your lists.")).toBeVisible();
  await expect(page.locator("table.grid")).toBeVisible();
});
