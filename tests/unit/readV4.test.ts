import { describe, expect, it } from "vitest";
import { BUSINESS_PARTS, parseRead, readV3Z, readV4Z, rowReadBodyZ, shownRead, storedAnyZ, type ReadContext, type ReadV4 } from "@/lib/domain/read";
import { madeUpRead, madeUpReadV3, madeUpReadV4 } from "../e2e/madeUpRead";

// Schema 4 (2026-12-16): schema 3 plus the nine parts of the business. Made-up company and figures only.
const good = (): ReadV4 => readV4Z.parse(madeUpReadV4("Saucewell Foods"));
const ctx: ReadContext = { principleCodes: good().thesis.map((t) => t.code), themeCodes: ["T01", good().theme.code ?? "T01"] };
type Part = ReadV4["business"][number];
const part = (r: ReadV4, p: Part["part"]): Part => {
  const b = r.business.find((x) => x.part === p);
  if (!b) throw new Error(`no ${p}`);
  return b;
};
const reasons = (f: (r: ReadV4) => void) => {
  const r = good();
  f(r);
  const p = parseRead(r, ctx);
  return p.ok ? [] : p.reasons;
};
const codes = (f: (r: ReadV4) => void) => reasons(f).map((x) => x.code);

describe("schema 4 reads (2026-12-16)", () => {
  it("loads a good read; schemas 2 and 3 still load as themselves", () => {
    expect(parseRead(madeUpReadV4("Saucewell Foods"), ctx)).toMatchObject({ ok: true, read: { schema: 4 } });
    expect(parseRead(madeUpReadV3("Saucewell Foods"), ctx)).toMatchObject({ ok: true, read: { schema: 3 } });
    expect(parseRead(madeUpRead("Saucewell Foods"), ctx)).toMatchObject({ ok: true, read: { schema: 2 } });
  });
  it("needs the business, and schema 3 may not carry it", () => {
    expect(parseRead({ ...madeUpReadV3("Saucewell Foods"), schema: 4 }, ctx)).toMatchObject({ ok: false, reasons: [{ code: "SHAPE", at: "business" }] });
    expect(readV3Z.safeParse({ ...good(), schema: 3 }).success).toBe(false);
  });
  it("has exactly the nine parts, in order", () => {
    expect(good().business.map((b) => b.part)).toEqual([...BUSINESS_PARTS]);
    expect(codes((r) => r.business.reverse())).toContain("PART_ORDER");
    expect(reasons((r) => r.business.pop())[0]).toMatchObject({ code: "SHAPE", at: "business" });
    expect(codes((r) => (r.business[1] = { ...part(r, "PEOPLE"), part: "WHAT_IT_DOES" }))).toContain("PART_ORDER");
  });
  it("takes 2 to 4 questions and at most 4 also worth knowing", () => {
    const times = <T,>(x: T | undefined, n: number) => Array.from({ length: n }, () => x as T);
    expect(codes((r) => (r.questions = times(r.questions[0], 4)))).toEqual([]);
    expect(reasons((r) => (r.questions = times(r.questions[0], 5)))[0]).toMatchObject({ code: "SHAPE", at: "questions" });
    expect(reasons((r) => (r.questions = times(r.questions[0], 1)))[0]).toMatchObject({ code: "SHAPE", at: "questions" });
    expect(reasons((r) => (r.alsoWorth = times(r.alsoWorth[0], 5)))[0]).toMatchObject({ code: "SHAPE", at: "alsoWorth" });
    expect(codes((r) => (r.alsoWorth = []))).toEqual([]);
  });
  it("an empty part needs a gap, and every part a read or a gap", () => {
    expect(codes((r) => (part(r, "PEOPLE").items = []))).toContain("PART_EMPTY");
    expect(codes((r) => { part(r, "PEOPLE").items = []; part(r, "PEOPLE").gap = "Nothing found."; })).toEqual([]);
    expect(codes((r) => delete part(r, "PEOPLE").read)).toContain("PART_READ");
  });
  it("where it stands and is it a good business need a table or a gap", () => {
    for (const p of ["POSITION", "QUALITY"] as const) {
      expect(codes((r) => delete part(r, p).table)).toContain("PART_TABLE");
      expect(codes((r) => { delete part(r, p).table; part(r, p).gap = "No peer figures."; })).toEqual([]);
    }
  });
  it("a figure sits only under the deciding numbers, written as in the text", () => {
    const put = (p: "QUALITY" | "PEOPLE", label: string, figure: string) => codes((r) => (part(r, p).items = [{ text: "Margin was 12% last year.", sources: [], deck: true, label, figure }] as Part["items"]));
    expect(put("QUALITY", "The numbers that decide it", "12%")).toEqual([]);
    expect(put("QUALITY", "The numbers that decide it", "13%")).toEqual(["PART_FIGURE"]);
    expect(put("QUALITY", "Is the plan on track", "12%")).toEqual(["PART_FIGURE"]);
    expect(put("PEOPLE", "The numbers that decide it", "12%")).toEqual(["PART_FIGURE"]);
  });
  it("a mark sits on every deck check and nowhere else", () => {
    expect(codes((r) => delete part(r, "DECK_VS_PUBLIC").items[0]?.mark)).toContain("PART_MARK");
    expect(codes((r) => ((part(r, "PEOPLE").items[0] as Part["items"][number]).mark = "OK"))).toContain("PART_MARK");
    expect(reasons((r) => ((part(r, "DECK_VS_PUBLIC").items[0] as { mark: string }).mark = "FINE"))[0]).toMatchObject({ code: "SHAPE", at: "business.8.items.0.mark" });
  });
  it("business text: limits, banned words, thesis codes, dashes, sources and square tables", () => {
    expect(reasons((r) => (part(r, "MARKET").read = "x".repeat(301)))[0]).toMatchObject({ code: "SHAPE", at: "business.2.read" });
    expect(reasons((r) => (part(r, "MARKET").gap = "x".repeat(201)))[0]).toMatchObject({ code: "SHAPE", at: "business.2.gap" });
    expect(reasons((r) => (part(r, "MARKET").read = "We would avoid it."))).toMatchObject([{ code: "BANNED_WORD", at: "business.2.read" }]);
    expect(reasons((r) => (part(r, "MARKET").gap = "Recommended sources were shut."))).toMatchObject([{ code: "BANNED_WORD", at: "business.2.gap" }]);
    expect(reasons((r) => ((part(r, "PEOPLE").items[0] as Part["items"][number]).text = "A fund invested early."))).toMatchObject([{ code: "BANNED_WORD", at: "business.1.items.0.text" }]);
    expect(reasons((r) => (part(r, "DEAL_EXIT").read = "Fits PR10."))).toMatchObject([{ code: "CODE_IN_TEXT", at: "business.7.read" }]);
    expect(codes((r) => (r.verdict.headline = "A T06 company."))).toEqual(["CODE_IN_TEXT"]);
    expect(codes((r) => (part(r, "MARKET").read = "Large — and growing."))).toEqual(["EM_DASH"]);
    expect(codes((r) => ((part(r, "PEOPLE").items[0] as Part["items"][number]).sources = ["s99"]))).toEqual(["UNKNOWN_SOURCE"]);
    expect(codes((r) => (part(r, "POSITION").table = { columns: ["a", "b"], rows: [["x"]] }))).toEqual(["TABLE_SHAPE"]);
  });
  it("schema 3's checks still apply", () => {
    expect(codes((r) => (r.view.stage = "ON_HOLD"))).toContain("STAGE_ON_HOLD");
    expect(codes((r) => (r.researchGroups = [...r.researchGroups].reverse()))).toContain("GROUP_ORDER");
    expect(codes((r) => (r.notChecked = []))).toContain("NOT_CHECKED_EMPTY");
  });
  it("is stored and shown as itself", () => {
    const shown = shownRead(storedAnyZ.parse({ ...good(), sweetCheck: null }));
    expect(shown.schema === 4 ? shown.business.length : 0).toBe(9);
    expect(rowReadBodyZ.parse({ ...good(), sweetCheck: null }).highlights).toEqual([]);
  });
});
