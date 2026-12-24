import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { madeUpRead } from "../e2e/madeUpRead";

// The query layer (SPEC §18.2) against made-up data: every tool through runTool with the database and loaders faked.
// Filters, paging, the 40 KB cap and its trimming order, and a walk over every result for anything §18.3 keeps in.

const f = vi.hoisted(() => {
  const today = new Date().toISOString().slice(0, 10);
  const base = {
    sectorId: null,
    subSector: null,
    stage: "CALL_PENDING",
    priority: null,
    status: "PIPELINE",
    dateReceived: "2026-10-01",
    exitAt: null,
    exitStage: null,
    directInvested: false,
    holding: null,
    rejectReason: null,
    rejectedBy: null,
    // §18.3: a OneDrive link never leaves
    oneDriveUrl: "https://example-my.sharepoint.com/personal/deck",
    pe: ["Keyur"],
    research: [],
    via: [],
    latestComment: null,
    commentCount: 0,
    latestUpdate: null,
    updateCount: 0,
    fileCount: 1,
    commentSearch: "",
    themeCode: null,
    themeEdited: false,
    read: null,
    highlights: [],
    hasDeck: false,
  };
  const row = (o: Record<string, unknown>) => ({ ...base, ...o });
  const holding = (amount: number, fund: string) => ({
    invested: amount,
    byFund: { Hedgehogs: fund === "Hedgehogs" ? amount : 0, Sambhav: fund === "Sambhav" ? amount : 0, Other: 0, unset: 0 },
    byType: { PRIMARY: amount, SECONDARY: 0 },
    typeByFund: {},
    rounds: 1,
    unconfirmed: 0,
    unconfirmedByFund: {},
    firstDate: "2024-05-01",
  });
  const read = (stage: string, reason: string) => ({ stage, reason, stale: null, hidden: false });
  const rows = [
    row({ id: "c-aster", name: "Aster Ceramics", sector: "Consumer", stage: "CALL_PENDING", priority: 5, read: read("VERY_HIGH", "A made-up very high line."), hasDeck: true, themeCode: "T01" }),
    row({ id: "c-garnet", name: "Garnet Labs", sector: "Technology & SaaS", priority: 1, read: read("VERY_HIGH", "A made-up line for the sweet spot pattern."), dateReceived: "2026-09-01" }),
    row({ id: "c-fjord", name: "Fjord Foods", sector: "Agri & Food", priority: 4, read: read("UNSURE", "A made-up unsure line."), pe: ["Arjun"] }),
    row({ id: "c-kestrel", name: "Kestrel Foods", sector: "Agri & Food", priority: 2, hasDeck: true, subSector: "Snacks" }),
    row({ id: "c-ember", name: "Ember Robotics", sector: "Defence, Aerospace & Drones", priority: null, read: read("HIGH", "A made-up high line.") }),
    row({ id: "c-rej1", name: "Ridge Batteries", sector: "Energy Transition", status: "REJECTED", exitAt: "2026-03-10", exitStage: "INTERNAL_DISCUSSION", rejectReason: "Battery materials, too early.", rejectedBy: "Test Person", themeCode: "T01" }),
    row({ id: "c-rej2", name: "Slate Cells", sector: "Energy Transition", status: "REJECTED", exitAt: "2025-11-02", exitStage: "CALL_PENDING", rejectReason: "Valuation." }),
    row({ id: "c-inv1", name: "Orrin Looms", sector: "Consumer", status: "INVESTED", holding: holding(3, "Hedgehogs"), directInvested: true, themeCode: "T01" }),
    row({ id: "c-inv2", name: "Talon Drones", sector: "Defence, Aerospace & Drones", status: "INVESTED", holding: holding(7.5, "Sambhav") }),
  ];
  // Many pipeline companies with long names, to page and to pass the cap.
  const many = Array.from({ length: 130 }, (_, i) =>
    row({ id: `c-bulk-${i}`, name: `Bulk Company ${String(i).padStart(3, "0")} ${"x".repeat(220)}`, sector: "Other", priority: 3, dateReceived: "2026-01-01" }),
  );
  const thesis = [
    { id: "t1", kind: "THEME", code: "T01", fromVersion: 1, toVersion: null, evidence: "Test note", decision: null, data: { name: "Grid equipment test", status: "CORE", priority: true, crossSector: false, latestEvidence: "Jan 2026", basis: "Test basis.", exceptions: null, sectors: [], fundingSectors: ["Energy and power"], eventSectors: ["Renewables"], keywords: [] } },
    { id: "t2", kind: "PRINCIPLE", code: "PR01", fromVersion: 1, toVersion: null, evidence: "Test note", decision: null, data: { text: "Test principle about proof over claims." } },
    { id: "t3", kind: "HIGHLIGHT", code: "H01", fromVersion: 1, toVersion: null, evidence: "Test note", decision: null, data: { name: "Sweet spot", firesWhen: "Qualified and small", shownAs: "Sweet spot (claimed)" } },
    { id: "t4", kind: "ANCHOR", code: "F1:5:1", fromVersion: 1, toVersion: null, evidence: "Test note", decision: null, data: { param: "F1", score: 5, label: "Example Co", shows: "named buyers" } },
  ];
  const deal = (o: Record<string, unknown>) => ({
    id: "d",
    company: "Zentrix Robotics",
    amountUsdM: 40,
    round: "Series B",
    stage: "GROWTH",
    kind: "EQUITY",
    sector: "Energy and power",
    subSector: "Batteries and storage",
    businessModel: "B2B",
    region: "IN",
    indiaPull: null,
    indiaNote: null,
    hq: null,
    origin: "NEWS",
    edited: false,
    suggestion: null,
    what: "Makes cells",
    lead: "Fund Alpha",
    investors: [],
    date: today,
    sources: [{ outlet: "Inc42", url: "https://example.com/a" }],
    hidden: false,
    ours: null,
    ...o,
  });
  const deals = [
    deal({ id: "d1" }),
    deal({ id: "d2", company: "Hidden Co", hidden: true }),
    deal({ id: "d3", company: "Kiran Foods", sector: "Consumer", subSector: "Food", businessModel: "D2C brand" }),
    deal({ id: "d4", company: "Brightloop Health", origin: "FORM_D", round: "Filed, not announced", region: "US", hq: "Boston, MA" }),
    deal({ id: "d5", company: "Ampvale Energy", region: "US", hq: "Austin, TX", indiaPull: "HIGH", indiaNote: "Cell plants need parts Indian suppliers make" }),
  ];
  return { rows, many, thesis, deals, today };
});

const state = vi.hoisted(() => ({ rows: [] as unknown[] }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({
  env: { OPENROUTER_API_KEY: "", MAX_UPLOAD_MB: 50, NODE_ENV: "test" },
  aiConfigured: false,
  fundingOnly: false,
  askModel: "test/model",
  askMonthlyCapUsd: 25,
  mcpToken: "",
  sharedTokenOn: false,
  aiModel: "test/model",
}));
vi.mock("@/lib/server/company", () => ({ loadAllRows: async () => state.rows, getRow: async () => state.rows[0] }));
vi.mock("@/lib/server/thesis", () => ({ currentThesis: async () => f.thesis }));
vi.mock("@/lib/funding/data", () => ({
  dealsBetween: async (_from: string, _to: string, o: { region?: string } = {}) => f.deals.filter((d) => d.region === (o.region ?? "IN")),
}));
vi.mock("@/lib/numbers/bsMap", () => ({ loadBsSetting: async () => null }));
vi.mock("@/lib/numbers/misLayout", () => ({ loadMisLayout: async () => null }));
vi.mock("@/lib/numbers/readingProfile", () => ({ loadReadingProfile: async () => null }));
vi.mock("@/lib/server/read", () => ({
  loadReads: async (list: { company?: string }[], actorId: string) =>
    list.map((r) => (r.company === "Ember Robotics" ? { company: r.company, ok: true, id: "read-new", companyId: "c-ember", actor: actorId } : { company: r.company ?? null, ok: false, reasons: [{ code: "NO_COMPANY", at: "company", message: "No pipeline or rejected company has that name." }] })),
}));
vi.mock("@/lib/server/summary", () => ({
  waitingForSummary: async (ids: string[]) => ids.filter((i) => i === "c-kestrel").map((companyId) => ({ companyId, deck: { id: "file1", name: "made-up-deck.pdf", uploadedOn: "2026-10-01" }, hasModel: false, why: "No summary yet", error: null })),
  summaryRules: async () => ({ rules: "Use only what the deck states.", format: { type: "object" } }),
  loadSummary: async (i: { companyId: string }, actorId: string) => ({ ok: true, company: { id: i.companyId, name: "Kestrel Foods" }, version: 1, showing: true, changed: true, unverified: [], checked: true, by: actorId }),
}));
const longText = (n: number) => "A long made-up paragraph about the business. ".repeat(n);
vi.mock("@/lib/server/detail", () => ({
  loadCompanyDetail: async (id: string) => ({
    row: state.rows.find((r) => (r as { id: string }).id === id),
    files: [{ id: "file1", originalName: "made-up-deck.pdf", kind: "DECK", mime: "application/pdf", sizeBytes: 10, uploadedBy: "Seed", uploadedAt: "2026-10-01T00:00:00.000Z", quarter: null }],
    summaries: [{ id: "s1", version: 1, sourceFileName: "made-up-deck.pdf", markdown: `## Summary\n${longText(400)}`, edited: false, editedBy: null, editedAt: null, createdAt: "2026-10-01T00:00:00.000Z" }],
    activeSummaryId: "s1",
    comments: Array.from({ length: 60 }, (_, i) => ({ id: `cm${i}`, text: `Comment ${i}: call the founder on +91 98765 43210 or mail founder@example.com. ${longText(12)}`, author: "Keyur", authorId: "u1", createdAt: "2026-10-02T00:00:00.000Z", editedAt: null })),
    activeJob: null,
    rounds: [{ id: "r1", date: "2024-05-01", round: "Seed", instrument: "CCPS", amount: 3, preMoney: 27, stakePct: 10, fund: "Hedgehogs", type: "PRIMARY", typeChecked: true, postMoney: 30, roundSize: 3, valuation: null }],
    contacts: [{ id: "k1", name: "Made Up Person", designation: "CFO", email: "cfo@example.com", phone: "+91 99999 11111", isPrimary: true }],
  }),
  loadHistory: async () => ({
    items: [
      { id: "h1", actor: "Keyur", field: "oneDriveUrl", fromValue: null, toValue: "https://example-my.sharepoint.com/x", note: null, at: "2026-10-03T00:00:00.000Z" },
      ...Array.from({ length: 49 }, (_, i) => ({ id: `h${i + 2}`, actor: "Keyur", field: "stage", fromValue: "Call Pending", toValue: "Internal Discussion", note: longText(3), at: "2026-10-03T00:00:00.000Z" })),
    ],
    more: false,
  }),
}));

const db = vi.hoisted(() => ({
  auditLog: { findMany: vi.fn() },
  thesisVersion: { findFirst: vi.fn(async () => ({ version: 3, label: "1.2" })) },
  fundingNote: { findFirst: vi.fn() },
  company: { findUnique: vi.fn(), findMany: vi.fn(async () => []) },
  comment: { findMany: vi.fn(async () => []) },
  summary: { findMany: vi.fn(async () => []) },
  rejection: { findMany: vi.fn(async () => []) },
  event: { findMany: vi.fn(async () => []) },
  quarterCheck: { findMany: vi.fn(async () => []) },
  meeting: { findMany: vi.fn(async () => []) },
  companyUpdate: { findMany: vi.fn(async () => []) },
  misLine: { findMany: vi.fn(async () => []) },
  lineLink: { findMany: vi.fn(async () => []) },
  appSetting: { findUnique: vi.fn(async () => null) },
  misIssue: { count: vi.fn(async () => 2), findMany: vi.fn(async () => []) },
  businessUnitMap: { findUnique: vi.fn(async () => null) },
  dashPlan: { findUnique: vi.fn(async () => null) },
  misReading: { findMany: vi.fn(async () => []) },
  file: { findMany: vi.fn(async (): Promise<unknown[]> => []) },
  $queryRaw: vi.fn(async () => []),
}));
vi.mock("@/lib/db", () => ({ db }));
// get_file reads the non-confidential sample deck, or a made-up text file with contact details in it.
const files = vi.hoisted(() => ({ bytes: new Map<string, Buffer>() }));
vi.mock("@/lib/storage", () => ({
  storage: () => ({ read: async (key: string) => files.bytes.get(key) ?? Buffer.from("") }),
  withTempDir: async () => {
    throw new Error("no temp dir in unit tests");
  },
}));
// The drawing itself is tested in pageImages.test.ts.
const pages = vi.hoisted(() => ({ draw: vi.fn(async (): Promise<unknown> => ({ totalPages: 1, images: [] })) }));
vi.mock("@/lib/ask/pageImages", () => ({ MAX_PAGES_PER_CALL: 4, DEFAULT_DPI: 100, MAX_DPI: 150, pageImages: pages.draw }));

import { readFileSync } from "node:fs";
import path from "node:path";
import { capData, jsonBytes, MAX_RESULT_BYTES, pageOf, RESULT_NOTE, scrubText, trimToFit } from "@/lib/ask/result";
import { askTools, inputJsonSchema, runTool, toolByName, ToolInputError, TOOLS, type Caller } from "@/lib/ask/tools";
import { filterCompanies, prioritySetBy } from "@/lib/ask/shape";
import type { CompanyRow } from "@/lib/domain/types";
import { AUTO_PRIORITY_NOTE } from "@/lib/domain/read";

const caller: Caller = { userId: "u-test", via: "connector" };
const call = async (name: string, input: unknown = {}) => {
  const t = toolByName(name);
  if (!t) throw new Error(`no tool ${name}`);
  return runTool(t, input, caller);
};
type Data = Record<string, unknown>;
const dataOf = async (name: string, input: unknown = {}) => (await call(name, input)).result.data as Data;

// ─── §18.3: what never leaves ───────────────────────────────────────────────

const FORBIDDEN_KEYS = new Set(["email", "phone", "whatsappNumber", "storageKey", "oneDriveUrl", "tokenHash", "codeHash", "textLayer", "overall", "score", "scores", "sessions", "costUsd", "question", "answer"]);
const FORBIDDEN_VALUES: [string, RegExp][] = [
  ["email address", /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/],
  ["phone number", /\+91 9\d{4} \d{5}/],
  ["OneDrive link", /sharepoint\.com|onedrive\.live\.com|1drv\.ms/i],
  ["the team's shorthand", /sweet[\s-]*spot/i],
  ["a score", /out of 10/i],
];
function walk(v: unknown, path: string, out: string[]) {
  if (typeof v === "string") {
    for (const [what, re] of FORBIDDEN_VALUES) if (re.test(v)) out.push(`${path}: ${what}`);
  } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`, out));
  else if (v && typeof v === "object")
    for (const [k, x] of Object.entries(v)) {
      if (FORBIDDEN_KEYS.has(k)) out.push(`${path}.${k}: forbidden field`);
      walk(x, `${path}.${k}`, out);
    }
}

beforeEach(() => {
  state.rows = f.rows;
  db.auditLog.findMany.mockReset();
  db.auditLog.findMany.mockImplementation(async (q: { where?: { field?: string; note?: unknown; at?: unknown } }) => {
    const at = new Date("2026-11-01T10:00:00Z");
    if (q.where?.field === "priority") return [{ companyId: "c-garnet", at }, { companyId: "c-fjord", at }];
    if (q.where?.note) return [{ companyId: "c-garnet", at: new Date(at.getTime() - 1000) }];
    // recent_activity
    return [
      { companyId: "c-aster", actorId: "u1", field: "oneDriveUrl", fromValue: null, toValue: "https://example-my.sharepoint.com/y", note: null, at, actor: { name: "Keyur" }, company: { id: "c-aster", name: "Aster Ceramics" } },
      { companyId: null, actorId: "u2", field: null, fromValue: null, toValue: null, note: "Added contact Made Up (mail made@example.com)", at, actor: { name: "Claude (connector)" }, company: null },
    ];
  });
  db.fundingNote.findFirst.mockImplementation(async (q: { where?: { kind?: string } }) =>
    q?.where?.kind === "WEEK"
      ? { period: "2026-W48", kind: "WEEK", data: { headline: "A quiet week", body: ["[[Zentrix Robotics]] raised."], highlights: ["Robots."] }, createdAt: new Date("2026-11-30T00:00:00Z") }
      : { period: "2026-11", kind: "MONTH", data: { headline: "Robots lead", standfirst: "Fewer rounds.", body: ["One."], takeaways: [], watch: [], sectors: [] }, createdAt: new Date("2026-12-01T00:00:00Z") },
  );
});

describe("the registry", () => {
  it("defines every tool of §18.2 once, with a title, description and zod input; only load_read and load_summary write", () => {
    const names = TOOLS.map((t) => t.name);
    expect(names).toEqual([
      "overview", "list_companies", "get_company", "search", "get_thesis", "get_theme", "list_rejections", "portfolio",
      "numbers", "compare_metrics", "funding", "events", "waiting_for_read", "second_look", "recent_activity", "get_file",
      "get_page_images", "load_read", "waiting_for_summary", "load_summary",
    ]);
    expect(new Set(names).size).toBe(names.length);
    for (const t of TOOLS) {
      expect(t.title.length).toBeGreaterThan(2);
      expect(t.description.length).toBeGreaterThan(20);
      expect(t.input).toBeInstanceOf(z.ZodType);
    }
    expect(TOOLS.filter((t) => !t.readOnly).map((t) => t.name)).toEqual(["load_read", "load_summary"]);
    for (const n of ["load_read", "load_summary", "waiting_for_summary"]) expect(askTools().map((t) => t.name)).not.toContain(n);
    // §18.3: file text goes to Claude through the connector, never to Ask's model
    expect(askTools().map((t) => t.name)).not.toContain("get_file");
    expect(askTools().map((t) => t.name)).not.toContain("get_page_images");
    expect(toolByName("load_read")?.description).toMatch(/sets P1/);
  });

  it("turns every input into JSON Schema for the model, defaults optional and no $schema", () => {
    for (const t of askTools()) {
      const s = inputJsonSchema(t);
      expect(s.$schema).toBeUndefined();
      expect(s.type).toBe("object");
    }
    expect((inputJsonSchema(toolByName("list_companies") ?? TOOLS[0]).required as string[] | undefined) ?? []).not.toContain("tab");
  });

  it("returns a bad input as an error for the model, never a crash", async () => {
    await expect(call("list_companies", { priority: 9 })).rejects.toBeInstanceOf(ToolInputError);
    await expect(call("search", { text: "a" })).rejects.toBeInstanceOf(ToolInputError);
    await expect(call("get_company", {})).rejects.toThrow(/id or its exact name/);
  });
});

describe("the AI view filter", () => {
  it("MEDIUM finds every Medium; Medium high and Medium low find only themselves", () => {
    const rows = ["HIGH", "MEDIUM_HIGH", "MEDIUM", "MEDIUM_LOW", "LOW"].map((stage) => ({ name: stage, status: "PIPELINE", priority: null, read: { stage, reason: null, stale: null, hidden: false } })) as unknown as CompanyRow[];
    const names = (aiView: "MEDIUM" | "MEDIUM_HIGH" | "MEDIUM_LOW") => filterCompanies(rows, { tab: "Pipeline", aiView }).map((r) => r.name);
    expect(names("MEDIUM")).toEqual(["MEDIUM_HIGH", "MEDIUM", "MEDIUM_LOW"]);
    expect(names("MEDIUM_HIGH")).toEqual(["MEDIUM_HIGH"]);
    expect(names("MEDIUM_LOW")).toEqual(["MEDIUM_LOW"]);
  });
});

describe("prioritySetBy", () => {
  it("is ai_view only when the latest priority change is the AI view's auto-P1", () => {
    const at = new Date("2026-11-01T10:00:00Z");
    expect(prioritySetBy(null, null, null)).toBeNull();
    expect(prioritySetBy(1, at, new Date(at.getTime() - 500))).toBe("ai_view");
    expect(prioritySetBy(1, new Date(at.getTime() + 86_400_000), at)).toBe("team");
    expect(prioritySetBy(2, at, at)).toBe("team");
    expect(prioritySetBy(3, null, null)).toBe("team");
    expect(AUTO_PRIORITY_NOTE).toMatch(/P1 by the AI view/);
  });
});

describe("every tool on made-up data", () => {
  it("overview counts tabs, stages, AI views, Second look and the waiting list", async () => {
    const d = await dataOf("overview");
    expect(d.byTab).toEqual({ Pipeline: 5, Rejected: 2, Invested: 2, IPO: 0 });
    expect((d.pipelineAiView as Data)["Very high"]).toBe(2);
    expect((d.pipelineAiView as Data)["No read"]).toBe(1);
    expect(d.secondLook).toBe(3); // Aster (higher than P5), Fjord (unsure), Ember (high, no priority)
    expect(d.waitingForRead).toBe(1); // Kestrel: a deck and no read
    expect(d.thesisVersion).toBe(3);
  });

  it("list_companies filters by tab, sector, priority, person, AI view and text, with prioritySetBy", async () => {
    const all = await dataOf("list_companies");
    expect((all.items as Data[]).map((r) => r.name)).toEqual(["Garnet Labs", "Kestrel Foods", "Fjord Foods", "Aster Ceramics", "Ember Robotics"]);
    const garnet = (all.items as Data[])[0];
    expect(garnet.prioritySetBy).toBe("ai_view");
    expect((all.items as Data[]).find((r) => r.name === "Fjord Foods")?.prioritySetBy).toBe("team");
    expect((all.items as Data[]).find((r) => r.name === "Ember Robotics")?.prioritySetBy).toBeNull();
    expect(((garnet.aiView as Data).reason as string)).toMatch(/small qualified vendor/);
    const names = async (i: unknown) => ((await dataOf("list_companies", i)).items as Data[]).map((r) => r.name);
    expect(await names({ sector: "agri" })).toEqual(["Kestrel Foods", "Fjord Foods"]);
    expect(await names({ priority: "none" })).toEqual(["Ember Robotics"]);
    expect(await names({ person: "arjun" })).toEqual(["Fjord Foods"]);
    expect(await names({ aiView: "UNSURE" })).toEqual(["Fjord Foods"]);
    expect(await names({ hasRead: false })).toEqual(["Kestrel Foods"]);
    expect(await names({ text: "snack" })).toEqual(["Kestrel Foods"]);
    expect(await names({ theme: "t01" })).toEqual(["Aster Ceramics"]);
    expect(await names({ tab: "Rejected" })).toEqual(["Ridge Batteries", "Slate Cells"]);
    expect((await names({ tab: "Invested" })).sort()).toEqual(["Orrin Looms", "Talon Drones"]);
  });

  it("list_companies pages 50 at a time and stays under 40 KB", async () => {
    state.rows = [...f.rows, ...f.many];
    const p1 = await call("list_companies", { priority: 3 });
    const d1 = p1.result.data as Data;
    expect(jsonBytes(p1.result)).toBeLessThanOrEqual(MAX_RESULT_BYTES);
    expect((d1.items as unknown[]).length).toBeLessThanOrEqual(50);
    expect(d1.total).toBe(130);
    expect(d1.nextCursor).not.toBeNull();
    const seen = new Set((d1.items as Data[]).map((r) => r.id));
    let cursor = d1.nextCursor as string | null;
    while (cursor) {
      const p = (await dataOf("list_companies", { priority: 3, cursor })) as Data;
      for (const r of p.items as Data[]) seen.add(r.id);
      cursor = p.nextCursor as string | null;
    }
    expect(seen.size).toBe(130);
  });

  it("get_company trims history, then comments, then updates, then the summary, and says so", async () => {
    db.company.findUnique.mockResolvedValue({ id: "c-inv1", activeRead: null } as never);
    const r = await call("get_company", { id: "c-inv1" });
    const d = r.result.data as Data;
    expect(jsonBytes(r.result)).toBeLessThanOrEqual(MAX_RESULT_BYTES);
    const trimmed = d.trimmed as string[];
    expect(trimmed[0]).toMatch(/^History/);
    expect(trimmed.join(" ")).toMatch(/Comments/);
    expect(d.rounds).toEqual([
      { date: "2024-05-01", round: "Seed", type: "Primary", typeConfirmed: true, instrument: "CCPS", fund: "Hedgehogs", amountCr: 3, preMoneyCr: 27, postMoneyCr: 30, roundSizeCr: 3, valuationCr: null, stakePct: 10 },
    ]);
    expect(d.contacts).toEqual([{ name: "Made Up Person", designation: "CFO", primary: true }]);
    expect(r.companies).toEqual([{ id: "c-inv1", name: "Orrin Looms" }]);
  });

  it("get_company with only files returns the list alone, never trimmed", async () => {
    const d = await dataOf("get_company", { id: "c-inv1", only: "files" });
    expect(Object.keys(d).sort()).toEqual(["files", "id", "name"]);
    expect(d.files).toEqual([{ id: "file1", name: "made-up-deck.pdf", kind: expect.any(String), uploadedOn: "2026-10-01", quarter: null }]);
  });

  it("get_company by name lists several matches and guesses none", async () => {
    db.company.findMany.mockResolvedValueOnce([
      { id: "a", name: "Twin Co", status: "PIPELINE" },
      { id: "b", name: "twin co", status: "REJECTED" },
    ] as never);
    const d = await dataOf("get_company", { name: "TWIN CO" });
    expect(d.matches).toEqual([{ id: "a", name: "Twin Co" }, { id: "b", name: "twin co" }]);
  });

  it("second_look and waiting_for_read follow the Thesis tab", async () => {
    const s = (await dataOf("second_look")).items as Data[];
    expect(s.map((x) => [x.name, x.why])).toEqual([
      ["Fjord Foods", "The AI could not judge this"],
      ["Aster Ceramics", "AI view is higher than the team's priority"],
      ["Ember Robotics", "AI view is high, team priority not set"],
    ]);
    const w = (await dataOf("waiting_for_read")).items as Data[];
    expect(w.map((x) => [x.name, x.why])).toEqual([["Kestrel Foods", "No read yet"]]);
  });

  it("list_rejections filters by date, theme and text, newest first", async () => {
    const names = async (i: unknown) => ((await dataOf("list_rejections", i)).items as Data[]).map((r) => r.name);
    expect(await names({})).toEqual(["Ridge Batteries", "Slate Cells"]);
    expect(await names({ from: "2026-01-01" })).toEqual(["Ridge Batteries"]);
    expect(await names({ text: "battery" })).toEqual(["Ridge Batteries"]);
    expect(await names({ theme: "T01" })).toEqual(["Ridge Batteries"]);
    const first = ((await dataOf("list_rejections", {})).items as Data[])[0];
    expect(first.stageAtExit).toBe("Internal Discussion");
    const by = ((await dataOf("list_rejections", {})).items as Data[]).map((r) => r.rejectedBy);
    expect(by).toEqual(["Test Person", null]);
  });

  it("portfolio totals by fund in INR crore", async () => {
    const d = await dataOf("portfolio");
    expect(d.totalsByFund).toEqual({ Hedgehogs: 3, Sambhav: 7.5 });
    expect(d.totalCr).toBe(10.5);
    expect((d.companies as Data[]).map((c) => c.name)).toEqual(["Talon Drones", "Orrin Looms"]);
  });

  it("get_thesis gives principles, themes, flags and highlights in plain words, never the fit anchors", async () => {
    const d = await dataOf("get_thesis");
    const rows = d.rows as Data[];
    expect(rows.map((r) => r.code).sort()).toEqual(["H01", "PR01", "T01"]);
    expect(rows.find((r) => r.code === "H01")?.name).toBe("Small qualified vendor");
    expect((await dataOf("get_thesis", { kind: "PRINCIPLE" })).rows).toHaveLength(1);
  });

  it("get_theme joins holdings, pipeline, rejections, funding and events", async () => {
    const d = await dataOf("get_theme", { code: "t01" });
    expect((d.holdings as Data[]).map((r) => r.name)).toEqual(["Orrin Looms"]);
    expect((d.pipeline as Data[]).map((r) => r.name)).toEqual(["Aster Ceramics"]);
    expect((d.rejected as Data[]).map((r) => r.name)).toEqual(["Ridge Batteries"]);
    expect((d.fundingLast90Days as Data[]).map((r) => r.company)).toEqual(["Zentrix Robotics"]);
    await expect(call("get_theme", { code: "T99" })).rejects.toThrow(/not in the current thesis/);
  });

  it("funding: India by default, hidden left out, Form D only when asked, US rows carry hq and India pull", async () => {
    const india = await dataOf("funding");
    expect((india.items as Data[]).map((r) => r.company)).toEqual(["Zentrix Robotics", "Kiran Foods"]);
    expect((india.latestWeeklyNote as Data).body).toEqual(["Zentrix Robotics raised."]);
    expect(((await dataOf("funding", { businessModel: "D2C brand" })).items as Data[]).map((r) => r.company)).toEqual(["Kiran Foods"]);
    expect(((await dataOf("funding", { subSector: "batteries" })).items as Data[]).map((r) => r.company)).toEqual(["Zentrix Robotics"]);
    const us = (await dataOf("funding", { region: "US" })).items as Data[];
    expect(us.map((r) => r.company)).toEqual(["Ampvale Energy"]);
    expect(us[0]).toMatchObject({ hq: "Austin, TX", indiaPull: "HIGH" });
    expect(((await dataOf("funding", { region: "US", includeFiled: true })).items as Data[]).map((r) => r.company)).toEqual(["Brightloop Health", "Ampvale Energy"]);
    expect((india.items as Data[])[0]).not.toHaveProperty("hq");
  });

  it("events leaves out skipped and ended ones (in the query) and filters by sector", async () => {
    db.event.findMany.mockResolvedValueOnce([
      { id: "e1", name: "Grid Expo", kind: "SECTOR_EXPO", sector: "Renewables", organiser: null, city: "Pune", venue: null, description: null, startDate: new Date("2027-01-10T00:00:00Z"), endDate: null, dateNote: null, datesConfirmed: true, tier: "TOP", why: null, status: "NEW", assignee: null, attendees: [], url: "javascript:alert(1)", notes: "call +91 98765 43210" },
      { id: "e2", name: "Food Meet", kind: "NETWORKING", sector: "Food", organiser: null, city: null, venue: null, description: null, startDate: null, endDate: null, dateNote: "TBC", datesConfirmed: false, tier: "WORTH_A_LOOK", why: null, status: "INTERESTED", assignee: "Keyur", attendees: [], url: null, notes: null },
    ] as never);
    const d = await dataOf("events", { sector: "renew" });
    expect((d.events as Data[]).map((e) => e.name)).toEqual(["Grid Expo"]);
    expect((d.events as Data[])[0]?.url).toBeNull();
    const where = (db.event.findMany.mock.calls.at(-1) as unknown as [{ where: { status: unknown } }])[0].where;
    expect(where.status).toEqual({ not: "SKIPPED" });
  });

  it("numbers gives lines with their business map links and the stored figures, in pages of 200", async () => {
    db.company.findUnique.mockResolvedValue({ id: "c-inv1", name: "Orrin Looms", status: "INVESTED" } as never);
    const months = Array.from({ length: 30 }, (_, i) => `20${24 + Math.floor((i + 3) / 12)}-${String(((i + 3) % 12) + 1).padStart(2, "0")}`);
    const line = (id: string, label: string, std: string | null, v: number) => ({ id, companyId: "c-inv1", label, key: label, section: "P&L", unit: "INR_CR", unitLabel: null, kind: "FLOW", sortOrder: 0, aliases: [], std, entity: "", values: months.map((p) => ({ period: p, value: v, source: "MIS", sourceFileId: null })) });
    db.misLine.findMany.mockResolvedValue([line("l-rev", "Revenue from operations", "REV_OPS", 10), line("l-a", "Sale of goods", null, 7), line("l-b", "Sale of services", null, 3), ...Array.from({ length: 8 }, (_, i) => line(`l-x${i}`, `Other line ${i}`, null, 1))] as never);
    db.lineLink.findMany.mockResolvedValue([
      { groupId: "g1", parentId: "l-rev", childId: "l-a", op: "SUM", sign: 1, source: "FORMULA", driverKind: null, verifiedPeriods: 30 },
      { groupId: "g1", parentId: "l-rev", childId: "l-b", op: "SUM", sign: 1, source: "FORMULA", driverKind: null, verifiedPeriods: 30 },
    ] as never);
    const d = await dataOf("numbers", { companyId: "c-inv1" });
    expect(d.openDataIssues).toBe(2);
    expect((d.figures as unknown[]).length).toBe(200);
    expect(d.totalFigures).toBe(330);
    const rev = (d.lines as Data[]).find((l) => l.id === "l-rev") as Data;
    expect((rev.madeOf as Data[]).map((m) => [m.child, m.op])).toEqual([["Sale of goods", "SUM"], ["Sale of services", "SUM"]]);
    const only = await dataOf("numbers", { companyId: "c-inv1", text: "goods", from: "2026-01", to: "2026-03" });
    expect((only.figures as Data[]).map((x) => [x.lineId, x.period, x.value])).toEqual([["l-a", "2026-01", 7], ["l-a", "2026-02", 7], ["l-a", "2026-03", 7]]);
    db.company.findUnique.mockResolvedValue({ id: "c-1", name: "Aster Ceramics", status: "PIPELINE" } as never);
    await expect(call("numbers", { companyId: "c-1" })).rejects.toThrow(/Invested companies only/);
  });

  it("compare_metrics uses the Compare view's own code: a ratio of two lines as % of", async () => {
    db.company.findUnique.mockResolvedValue({ id: "c-inv1", name: "Orrin Looms", status: "INVESTED" } as never);
    const d = await dataOf("compare_metrics", { companyId: "c-inv1", metrics: [{ line: "l-rev" }, { numerator: "l-a", denominator: "l-rev" }], grain: "Y" });
    const series = d.series as Data[];
    expect(series[1]?.label).toBe("Sale of goods as % of Revenue from operations");
    expect((series[1]?.values as (number | null)[]).filter((v) => v !== null).every((v) => Math.abs((v as number) - 70) < 1e-9)).toBe(true);
    expect(d.indexed).toBe(true);
  });

  it("numbers keeps the standard P&L whole and pages through every figure, even where a page has to give some up", async () => {
    db.company.findUnique.mockResolvedValue({ id: "c-inv1", name: "Orrin Looms", status: "INVESTED" } as never);
    const months = Array.from({ length: 30 }, (_, i) => `20${24 + Math.floor((i + 3) / 12)}-${String(((i + 3) % 12) + 1).padStart(2, "0")}`);
    const line = (id: string, label: string, std: string | null, v: number) => ({ id, companyId: "c-inv1", label, key: label, section: "P&L", unit: "INR_CR", unitLabel: null, kind: "FLOW", sortOrder: 0, aliases: [], std, entity: "", values: months.map((p) => ({ period: p, value: v, source: "MIS", sourceFileId: null })) });
    const long = (i: number) => `l-${"x".repeat(60)}-${i}`;
    db.misLine.findMany.mockResolvedValue([line("l-rev", "Revenue from operations", "REV_OPS", 10), line("l-pbt", "Profit before tax", "PBT", 2), ...Array.from({ length: 30 }, (_, i) => line(long(i), `Other line ${i} ${"with a long name ".repeat(4)}`, null, 1))] as never);
    db.lineLink.findMany.mockResolvedValue([] as never);
    const seen = new Set<string>();
    let cursor: string | undefined;
    let first: Data | null = null;
    let total = 0;
    for (let n = 0; n < 40; n++) {
      const d = await dataOf("numbers", { companyId: "c-inv1", section: "P&L", ...(cursor ? { cursor } : {}) });
      first ??= d;
      total = d.totalFigures as number;
      for (const f of d.figures as Data[]) seen.add(`${f.lineId}|${f.period}`);
      cursor = (d.nextCursor as string | null) ?? undefined;
      if (!cursor) break;
    }
    expect(seen.size).toBe(total);
    expect((first?.standardPnl as Data[]).map((g) => g.grain)).toEqual(["quarterly", "annual"]);
    // Compact: labels once per grain, the common blank reason once, no empty "other source" rows
    const q = (first?.standardPnl as Data[])[0] as Data;
    expect((q.rowLabels as Data).sales).toBe("Sales");
    expect(q.blankReason).toBe("No line in the files for this period");
    for (const p of q.periods as Data[]) for (const r of p.rows as Data[]) {
      expect(r.label).toBeUndefined();
      if ((r.key as string).endsWith(":note")) expect(r.value).not.toBeNull();
    }
  });

  it("search finds names, reasons, comments and reads (as the Read tab shows them), 200 characters at most", async () => {
    db.comment.findMany.mockResolvedValueOnce([{ text: `${"lead-in ".repeat(60)}battery tender next month ${"tail ".repeat(60)}`, company: { id: "c-aster", name: "Aster Ceramics" } }] as never);
    db.$queryRaw.mockResolvedValueOnce([{ companyId: "c-garnet", name: "Garnet Labs", body: { ...madeUpRead("Garnet Labs", { reason: "A battery maker that fits the sweet spot pattern." }), sweetCheck: null } }] as never);
    const d = await dataOf("search", { text: "batter" });
    const m = d.matches as Data[];
    expect(m.map((x) => [x.company, x.where])).toEqual([
      ["Ridge Batteries", "Company name"],
      ["Ridge Batteries", "Rejection reason"],
      ["Aster Ceramics", "Comment"],
      ["Garnet Labs", "Analyst read"],
    ]);
    for (const x of m) expect((x.text as string).length).toBeLessThanOrEqual(200);
  });

  it("recent_activity hides OneDrive links and contact details in History", async () => {
    const d = await dataOf("recent_activity", { days: 3 });
    const items = d.items as Data[];
    expect(items[0]).toMatchObject({ field: "OneDrive link", to: "changed" });
    expect(items[1]?.note).toBe("Added contact Made Up (mail [email not shared])");
  });

  it("get_file gives a file's text in parts, only for a file on that company, never its bytes or storage key", async () => {
    const deck = "00000000-0000-4000-8000-000000000001";
    const notes = "00000000-0000-4000-8000-000000000002";
    files.bytes.set(deck, readFileSync(path.join(__dirname, "../fixtures/sample-deck.pdf")));
    files.bytes.set(notes, Buffer.from(Array.from({ length: 900 }, (_, i) => `Line ${i}: call +91 98765 43210 or mail founder@example.com. ${"x".repeat(80)}`).join("\n")));
    const at = new Date("2026-10-01T00:00:00Z");
    const rows = [
      { id: "file1", originalName: "made-up-deck.pdf", kind: "DECK", sizeBytes: 2048, storageKey: deck, uploadedAt: at, quarter: null },
      { id: "file2", originalName: "call notes.txt", kind: "OTHER", sizeBytes: 90_000, storageKey: notes, uploadedAt: at, quarter: null },
    ];
    type Where = { where: { companyId: string; OR: [{ id: string }, { originalName: { equals: string } }] } };
    db.company.findUnique.mockResolvedValue({ id: "c-aster", name: "Aster Ceramics" } as never);
    db.file.findMany.mockImplementation(async (...args: unknown[]) => {
      const q = args[0] as Where;
      return rows.filter((r) => q.where.companyId === "c-aster" && (r.id === q.where.OR[0].id || r.originalName.toLowerCase() === q.where.OR[1].originalName.equals.toLowerCase()));
    });

    const pdf = await call("get_file", { companyId: "c-aster", file: "MADE-UP-DECK.pdf" });
    expect(pdf.result.data).toMatchObject({ company: { id: "c-aster", name: "Aster Ceramics" }, file: { id: "file1", kind: "Deck" }, unit: "page", totalParts: 1, nextFrom: null });
    expect((pdf.result.data as { parts: { text: string }[] }).parts[0]?.text).toContain("Sample Co pitch deck");
    expect(pdf.companies).toEqual([{ id: "c-aster", name: "Aster Ceramics" }]);
    expect(JSON.stringify(pdf.result)).not.toContain(deck);

    // A long file pages under the cap, and contact details are scrubbed as everywhere else
    const first = (await call("get_file", { companyId: "c-aster", file: "file2" })).result;
    const d = first.data as { parts: { n: number }[]; nextFrom: number | null; totalParts: number };
    expect(jsonBytes(first)).toBeLessThanOrEqual(MAX_RESULT_BYTES);
    expect(d.nextFrom).toBe((d.parts.at(-1)?.n ?? 0) + 1);
    const found: string[] = [];
    walk(first, "get_file", found);
    expect(found).toEqual([]);
    const next = (await call("get_file", { companyId: "c-aster", file: "file2", from: d.nextFrom })).result.data as { parts: { n: number }[] };
    expect(next.parts[0]?.n).toBe(d.nextFrom);
    await expect(call("get_file", { companyId: "c-aster", file: "file2", from: d.totalParts + 1 })).rejects.toThrow(/has \d+ parts/);

    // Not on this company (or staged, with no company yet): not found
    await expect(call("get_file", { companyId: "c-aster", file: "someone-elses.pdf" })).rejects.toThrow(/no file with that id or name/);
    db.company.findUnique.mockResolvedValue(null as never);
    await expect(call("get_file", { companyId: "c-nobody", file: "file1" })).rejects.toThrow(/No company/);
  });

  it("get_page_images takes 1 to 4 real page numbers and a dpi up to 150, for a file on that company", async () => {
    const ask = (o: object) => call("get_page_images", { companyId: "c-aster", file: "file1", pages: [1], ...o });
    for (const bad of [{ pages: [] }, { pages: [1, 2, 3, 4, 5] }, { pages: [0] }, { pages: [1.5] }, { dpi: 200 }]) await expect(ask(bad)).rejects.toThrow(/Invalid input/);
    db.company.findUnique.mockResolvedValue({ id: "c-aster", name: "Aster Ceramics" } as never);
    db.file.findMany.mockResolvedValue([]);
    await expect(ask({})).rejects.toThrow(/no file with that id or name/);
    pages.draw.mockResolvedValueOnce({ totalPages: 9, images: [{ page: 2, data: Buffer.from("jpeg!") }] });
    db.file.findMany.mockResolvedValue([{ id: "file1", originalName: "made-up-deck.pdf", kind: "DECK", sizeBytes: 2048, storageKey: "secret-key", uploadedAt: new Date("2026-10-01T00:00:00Z"), quarter: null }]);
    const r = await ask({ pages: [2] });
    expect(pages.draw).toHaveBeenCalledWith(expect.objectContaining({ id: "file1" }), [2], 100);
    expect(r.result.data).toMatchObject({ company: { id: "c-aster" }, file: { id: "file1", name: "made-up-deck.pdf" }, totalPages: 9, pages: [2] });
    expect(r.images).toEqual([{ data: "anBlZyE=", mimeType: "image/jpeg" }]);
    expect(JSON.stringify(r)).not.toContain("secret-key");
  });

  it("load_read is connector-only, runs loadReads as the caller and never echoes the read", async () => {
    const ok = await call("load_read", { read: madeUpRead("Ember Robotics") });
    expect(ok.result.data).toEqual({ ok: true, company: "Ember Robotics", companyId: "c-ember", readId: "read-new" });
    const no = await call("load_read", { read: madeUpRead("Nobody Co") });
    expect((no.result.data as Data).ok).toBe(false);
    expect(JSON.stringify(no.result)).not.toMatch(/smart meter/);
  });

  it("waiting_for_summary lists Pipeline decks, with the rules only when asked; load_summary runs as the caller", async () => {
    const w = await dataOf("waiting_for_summary");
    expect((w.items as Data[]).map((x) => [x.name, x.why])).toEqual([["Kestrel Foods", "No summary yet"]]);
    expect(w).not.toHaveProperty("rules");
    expect(await dataOf("waiting_for_summary", { rules: true })).toMatchObject({ rules: "Use only what the deck states.", format: { type: "object" } });
    const r = await call("load_summary", { companyId: "c-kestrel", summary: { business: ["Makes snacks."] } });
    expect(r.result.data).toMatchObject({ ok: true, version: 1, by: "u-test" });
    expect(r.companies).toEqual([{ id: "c-kestrel", name: "Kestrel Foods" }]);
    expect(JSON.stringify(r.result)).not.toContain("Makes snacks");
  });

  it("wraps every result as { note, data } and nothing §18.3 names ever leaves", async () => {
    db.company.findUnique.mockResolvedValue({ id: "c-inv1", name: "Orrin Looms", status: "INVESTED" } as never);
    const inputs: Record<string, unknown> = {
      get_company: { id: "c-inv1" },
      search: { text: "battery" },
      get_theme: { code: "T01" },
      numbers: { companyId: "c-inv1" },
      compare_metrics: { companyId: "c-inv1", metrics: [{ line: "l-rev" }] },
      load_read: { read: madeUpRead("Ember Robotics") },
      load_summary: { companyId: "c-kestrel", summary: { business: ["Makes snacks."] } },
      get_file: { companyId: "c-inv1", file: "file1" },
      get_page_images: { companyId: "c-inv1", file: "file1", pages: [1] },
    };
    db.file.findMany.mockResolvedValue([{ id: "file1", originalName: "made-up-deck.pdf", kind: "DECK", sizeBytes: 2048, storageKey: "00000000-0000-4000-8000-000000000001", uploadedAt: new Date("2026-10-01T00:00:00Z"), quarter: null }]);
    for (const t of TOOLS) {
      const r = await runTool(t, inputs[t.name] ?? {}, caller);
      expect(r.result.note).toBe(RESULT_NOTE);
      expect(jsonBytes(r.result)).toBeLessThanOrEqual(MAX_RESULT_BYTES);
      const found: string[] = [];
      walk(r.result, t.name, found);
      expect(found).toEqual([]);
    }
  });
});

describe("result helpers", () => {
  it("pages by count and by size", () => {
    const list = Array.from({ length: 120 }, (_, i) => ({ i }));
    const p = pageOf(list, null, 50);
    expect(p.items).toHaveLength(50);
    expect(p.nextCursor).toBe("50");
    expect(pageOf(list, "100", 50).nextCursor).toBeNull();
    const big = Array.from({ length: 50 }, (_, i) => ({ i, s: "y".repeat(2000) }));
    const q = pageOf(big, null, 50);
    expect(q.items.length).toBeLessThan(50);
    expect(jsonBytes(q)).toBeLessThanOrEqual(MAX_RESULT_BYTES);
  });

  it("trims in the order given and cuts text last", () => {
    const v = { history: Array.from({ length: 50 }, () => "h".repeat(500)), comments: Array.from({ length: 50 }, () => "c".repeat(500)), summary: "s".repeat(30_000) };
    const { value, trimmed } = trimToFit(v, [
      { key: "history", label: "History" },
      { key: "comments", label: "Comments" },
      { key: "summary", label: "Summary" },
    ]);
    expect(jsonBytes(value)).toBeLessThanOrEqual(MAX_RESULT_BYTES);
    expect(value.history).toHaveLength(0);
    expect(trimmed[0]).toBe("History: 50 of 50 left out");
    expect(capData({ items: Array.from({ length: 400 }, () => "z".repeat(200)) })).toHaveProperty("trimmed");
  });

  it("scrubs contact details and OneDrive links but keeps figures", () => {
    expect(scrubText("Mail a@b.co or call +91 98765 43210 or 9876543210")).toBe("Mail [email not shared] or call [phone not shared] or [phone not shared]");
    expect(scrubText("Revenue ₹1,234.56 Cr in FY26; 12345 units; 2026-11-01")).toBe("Revenue ₹1,234.56 Cr in FY26; 12345 units; 2026-11-01");
    expect(scrubText("see https://firm-my.sharepoint.com/x/y")).toBe("see [link not shared]");
  });
});
