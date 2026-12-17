import { beforeEach, describe, expect, it, vi } from "vitest";
import { failedSince, summaryWait, type WaitInput } from "@/lib/domain/summaryWait";

// A summary written by Claude (SPEC §9.8): which decks wait for one, and the checks before one is saved. Made-up data only.

const m = vi.hoisted(() => ({
  deckText: "",
  model: null as { fileName: string; text: string; cut: boolean } | null,
  job: null as unknown,
  last: null as unknown,
  save: vi.fn(async () => ({ id: "s-new", version: 4, showing: true })),
  cancel: vi.fn(async () => ({ count: 0 })),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/storage", () => ({ storage: () => ({ read: async () => Buffer.from("x") }) }));
vi.mock("@/lib/ai/deck", () => ({
  isDeckFile: (n: string) => /\.(pdf|pptx)$/i.test(n),
  prepareDeck: async () => ({ kind: "pdf", data: Buffer.from("x"), fileName: "d.pdf", text: m.deckText }),
}));
vi.mock("@/lib/ai/model", () => ({ loadModel: async () => m.model }));
vi.mock("@/lib/ai/provider", () => ({ aiProvider: () => { throw new Error("no AI call is made here"); } }));
vi.mock("@/lib/env", () => ({ env: {}, aiModel: "test/model" }));
vi.mock("@/lib/ai/jobs", () => ({ saveSummaryVersion: m.save }));
vi.mock("@/lib/db", () => {
  const deck = (id: string, day: string) => ({ id, originalName: `${id}.pdf`, mime: "application/pdf", storageKey: "k", uploadedAt: new Date(day) });
  const tx = {
    $executeRaw: async () => 0,
    summaryJob: { findFirst: async () => m.job, updateMany: m.cancel },
    summary: { findFirst: async () => m.last },
  };
  return {
    db: {
      company: { findUnique: async ({ where }: { where: { id: string } }) => (where.id === "c1" ? { id: "c1", name: "Aster Ceramics" } : null) },
      file: { findMany: async () => [deck("old", "2026-10-01"), deck("new", "2026-11-01")] },
      sector: { findFirst: async ({ where }: { where: { name: string } }) => (where.name === "Consumer" ? { id: "sec" } : null) },
      $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
    },
  };
});

const { loadSummary } = await import("@/lib/server/summary");

const FILL = "The company makes ceramic tiles for homes and sells them through dealers in many towns. ".repeat(5);
const summary = (fy26 = "73.9") => ({
  company: "Aster Ceramics",
  sector: "Consumer",
  business: ["Makes ceramic tiles for homes."],
  financials: { unit: "₹ Cr", columns: ["FY25", "FY26"], rows: [{ label: "Revenue", values: ["58.2", fy26] }], source: "Made up by the writer" },
});
const load = (o: Partial<Parameters<typeof loadSummary>[0]> = {}) => loadSummary({ companyId: "c1", summary: summary(), ownFigures: true, keepUnverified: false, ...o }, "u1");
const saved = () => (m.save.mock.calls as unknown as [unknown, { fileId: string; json: { financials?: { source?: string | null } | null }; markdown: string; actorId: string; modelName: string | null }][])[0]?.[1];

beforeEach(() => {
  m.deckText = `[Page 1]\n${FILL}\n\n[Page 2]\nRevenue in ₹ Cr: FY25 58.2, FY26 73.9`;
  m.model = null;
  m.job = null;
  m.last = null;
  m.save.mockClear();
  m.cancel.mockClear();
});

describe("loadSummary", () => {
  it("saves a checked summary from the newest deck as the caller; the source line is never the writer's", async () => {
    expect(await load()).toMatchObject({ ok: true, version: 4, showing: true, changed: true, unverified: [], checked: true });
    expect(saved()).toMatchObject({ fileId: "new", actorId: "u1", modelName: null });
    expect(saved()?.json.financials?.source).toBeNull();
  });

  it("refuses a figure that is not in the deck and names it; keepUnverified saves it, listed to check", async () => {
    expect(await load({ summary: summary("99.4") })).toMatchObject({ ok: false, unverified: ["FY26 Revenue 99.4"] });
    expect(m.save).not.toHaveBeenCalled();
    expect(await load({ summary: summary("99.4"), keepUnverified: true })).toMatchObject({ ok: true, unverified: ["FY26 Revenue 99.4"] });
    expect(saved()?.markdown).toMatch(/Check against the deck .*FY26 Revenue 99\.4/);
  });

  it("needs the writer's word that the table is the company's own, unless the model shows it", async () => {
    const r = await load({ ownFigures: false });
    expect(r.ok === false && r.reasons[0]).toMatch(/ownFigures/);
    m.model = { fileName: "model.xlsx", text: "Sheet P&L\nR1: A=INR Cr | B=FY25 | C=FY26\nR2: A=Revenue | B=58.2 | C=73.9", cut: false };
    expect(await load({ ownFigures: false })).toMatchObject({ ok: true });
    expect(saved()?.json.financials?.source).toBe("Figures from the model (model.xlsx).");
    expect(saved()?.modelName).toBe("model.xlsx");
  });

  it("says when a scanned deck gave nothing to check against", async () => {
    m.deckText = "";
    expect(await load()).toMatchObject({ ok: true, checked: false });
  });

  it("refuses a wrong shape, an unknown sector, no business text, another company's deck and an unknown company", async () => {
    expect(await load({ summary: { ...summary(), verdict: "good" } })).toMatchObject({ ok: false });
    expect(await load({ summary: { ...summary(), sector: "Tiles" } })).toMatchObject({ ok: false });
    expect(await load({ summary: { ...summary(), business: [] } })).toMatchObject({ ok: false });
    await expect(load({ fileId: "elsewhere" })).rejects.toThrow(/no PDF or PowerPoint deck with that id/);
    await expect(load({ companyId: "nope" })).rejects.toThrow(/No company has that id/);
    expect(m.save).not.toHaveBeenCalled();
  });

  it("waits while the dashboard is writing one, and cancels this deck's own queued job", async () => {
    m.job = { status: "RUNNING", createdAt: new Date(), heartbeatAt: new Date(), error: null };
    await expect(load()).rejects.toThrow(/writing a summary for this company now/);
    m.job = { status: "QUEUED", createdAt: new Date(), heartbeatAt: null, error: null };
    expect(await load()).toMatchObject({ ok: true });
    expect(m.cancel).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: "c1", sourceFileId: "new", status: "QUEUED" } }));
  });

  it("stores the same summary once", async () => {
    await load();
    m.last = { id: "s4", version: 4, markdown: saved()?.markdown, sourceFileId: "new", company: { activeSummaryId: "s4" } };
    m.save.mockClear();
    expect(await load()).toMatchObject({ ok: true, version: 4, showing: true, changed: false });
    expect(m.save).not.toHaveBeenCalled();
  });
});

describe("summaryWait", () => {
  const now = new Date("2026-12-17T12:00:00Z");
  const deck = { id: "d2", uploadedAt: new Date("2026-12-10T00:00:00Z") };
  const sum = (o: Partial<WaitInput["summaries"][number]> = {}) => ({ sourceFileId: "d2", edited: false, editedAt: null, createdAt: new Date("2026-12-10T00:01:00Z"), byHand: false, ...o });
  const job = (status: "RUNNING" | "FAILED" | "QUEUED", at: string, heartbeatAt: Date | null = null) => ({ status, createdAt: new Date(at), heartbeatAt, error: "Out of credit." });

  it("lists a deck with no summary, a newer deck, and a failed one with its error", () => {
    expect(summaryWait({ deck, summaries: [], job: null }, now)?.why).toBe("NONE");
    expect(summaryWait({ deck, summaries: [sum({ sourceFileId: "d1" })], job: null }, now)?.why).toBe("NEW_DECK");
    expect(summaryWait({ deck, summaries: [sum()], job: job("FAILED", "2026-12-12T00:00:00Z") }, now)).toEqual({ why: "FAILED", error: "Out of credit." });
  });

  it("leaves out a company with no deck, a summary of this deck, a person's later words, and one being written", () => {
    expect(summaryWait({ deck: null, summaries: [], job: null }, now)).toBeNull();
    expect(summaryWait({ deck, summaries: [sum()], job: null }, now)).toBeNull();
    expect(summaryWait({ deck, summaries: [sum({ sourceFileId: null, byHand: true, createdAt: new Date("2026-12-11T00:00:00Z") })], job: null }, now)).toBeNull();
    expect(summaryWait({ deck, summaries: [], job: job("RUNNING", "2026-12-17T11:59:00Z", new Date("2026-12-17T11:59:50Z")) }, now)).toBeNull();
    // A worker that died, or a queue nobody works on, still waits
    expect(summaryWait({ deck, summaries: [], job: job("RUNNING", "2026-12-17T10:00:00Z", new Date("2026-12-17T10:01:00Z")) }, now)?.why).toBe("NONE");
    expect(summaryWait({ deck, summaries: [], job: job("QUEUED", "2026-12-17T10:00:00Z") }, now)?.why).toBe("NONE");
  });

  it("a failure is over once a summary is written or edited after it", () => {
    const f = job("FAILED", "2026-12-12T00:00:00Z");
    expect(failedSince(f, [sum()])).toBe(true);
    expect(failedSince(f, [sum({ createdAt: new Date("2026-12-12T00:05:00Z") })])).toBe(false);
    expect(failedSince(f, [sum({ editedAt: new Date("2026-12-13T00:00:00Z") })])).toBe(false);
  });
});
