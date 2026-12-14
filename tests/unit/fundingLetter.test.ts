import { describe, expect, it } from "vitest";
import { pickLines, rupeeFigures, uncheckedFigures, type FundingDealItem } from "@/lib/domain/funding";
import type { FundingBrief } from "@/lib/domain/fundingBrief";
import { briefCoverage, checkPicks, checkThemes, fundUses, investorLines, pickCandidates, secondariesOut, themeFigures, tractionRows } from "@/lib/domain/fundingLetter";

// Made-up companies and figures only.
const deal = (p: Partial<FundingDealItem>): FundingDealItem => ({
  id: p.company ?? "x",
  company: "Acme",
  amountUsdM: 10,
  round: "Series A",
  stage: "EARLY",
  kind: "EQUITY",
  sector: "AI and software",
  subSector: null,
  businessModel: null,
  region: "IN",
  indiaPull: null,
  indiaNote: null,
  hq: null,
  origin: "NEWS",
  edited: false,
  suggestion: null,
  what: null,
  lead: null,
  investors: [],
  date: "2026-12-15",
  sources: [{ outlet: "Inc42", url: "https://example.com/a" }],
  hidden: false,
  ours: null,
  ...p,
});
const brief = (p: Partial<FundingBrief>): FundingBrief => ({ money: "new", sources: [{ outlet: "Entrackr", url: "https://example.com/b" }], ...p });

const zorbex = deal({ company: "Zorbex", amountUsdM: 45, round: "Series C", stage: "GROWTH", brief: brief({ traction: "Revenue up 145% to Rs 70 crore in FY26", valuation: "Valued at $300 million", useOfFunds: "New plant and hiring", investorView: "The lead said the unit economics stand out" }) });
const quillo = deal({ company: "Quillo", amountUsdM: 8, brief: brief({ useOfFunds: "Expand to the Middle East and build its AI platform" }) });
const movo = deal({ company: "Movo Labs", amountUsdM: 3 });
const secondary = deal({ company: "Pellucid Care", amountUsdM: 30, hidden: true, brief: brief({ money: "secondary" }) });
const deals = [zorbex, quillo, movo, secondary];

describe("letter highlights", () => {
  it("keeps a pick's fact only when its numbers are in that round's brief or row", () => {
    const { picks, dropped } = checkPicks(
      [
        {
          company: "[[zorbex]]",
          why: "  The biggest growth round of the week ",
          facts: [
            { label: "Revenue", value: "Rs 70 crore, up 145%" },
            { label: "Valuation", value: "$300M" },
            { label: "Raised", value: "$45M" },
            { label: "Margin", value: "18%" }, // in no brief: made up
          ],
        },
        { company: "Zorbex", why: "again", facts: [] }, // the same round twice
        { company: "Nobody Inc", why: "not in the data", facts: [] },
        { company: "Pellucid Care", why: "a secondary, left out", facts: [] },
      ],
      deals,
      3,
    );
    expect(picks).toHaveLength(1);
    expect(picks[0].company).toBe("Zorbex");
    expect(picks[0].why).toBe("The biggest growth round of the week");
    expect(picks[0].facts.map((f) => f.label)).toEqual(["Revenue", "Valuation", "Raised"]);
    expect(dropped).toBe(4);
  });

  it("caps the picks and accepts an amount written in billions", () => {
    const big = deal({ company: "Bigco", amountUsdM: 1200, brief: brief({}) });
    const { picks } = checkPicks(
      [
        { company: "Bigco", why: "w", facts: [{ label: "Raised", value: "$1.2bn" }] },
        { company: "Quillo", why: "w", facts: [] },
      ],
      [big, quillo],
      1,
    );
    expect(picks).toHaveLength(1);
    expect(picks[0].facts).toHaveLength(1);
  });

  it("keeps only real visible rounds in a theme and counts its money in code", () => {
    const themes = checkThemes(
      [
        { name: "Factories at home", text: "Two rounds back new plants.", companies: ["Zorbex", "quillo", "Ghost"] },
        { name: "Empty", text: "No real rounds.", companies: ["Ghost", "Pellucid Care"] },
      ],
      deals,
      4,
    );
    expect(themes).toHaveLength(1);
    expect(themes[0].companies).toEqual(["Zorbex", "Quillo"]);
    expect(themeFigures(themes[0], deals)).toEqual({ count: 2, total: 53 });
  });

  it("ranks candidates on size and facts, and our deal list only in the team version", () => {
    const ours = deal({ company: "Ourco", amountUsdM: 40, ours: "Pipeline" });
    expect(pickCandidates([...deals, ours], 2).map((d) => d.company)).toEqual(["Zorbex", "Ourco"]);
    expect(pickCandidates([quillo, movo, secondary], 5).map((d) => d.company)).toEqual(["Quillo", "Movo Labs"]);
    const shared = pickCandidates([deal({ company: "A", amountUsdM: 12 }), deal({ company: "B", amountUsdM: 10, ours: "Rejected" })], 1, true);
    expect(shared[0].company).toBe("A");
  });

  it("builds the sections from the briefs", () => {
    expect(tractionRows(deals).map((d) => d.company)).toEqual(["Zorbex"]);
    const uses = fundUses(deals);
    expect(uses.find((u) => u.name === "Capacity and plants")?.companies).toEqual(["Zorbex"]);
    expect(uses.find((u) => u.name === "Going abroad")?.companies).toEqual(["Quillo"]);
    expect(uses.find((u) => u.name === "Technology and AI")?.companies).toEqual(["Quillo"]);
    expect(investorLines(deals, [], 2)).toEqual([{ company: "Zorbex", text: "The lead said the unit economics stand out", outlet: "Entrackr", url: "https://example.com/b" }]);
    expect(secondariesOut(deals)).toEqual({ count: 1, total: 30 });
    expect(briefCoverage(deals)).toEqual({ read: 2, of: 3 });
  });

  it("checks rupee figures against the articles", () => {
    expect(rupeeFigures("Revenue of Rs 1,259 crore, ₹70 cr profit and INR 50 lakh")).toEqual([1259, 70, 0.5]);
    const allowed = { dollars: [45], percents: [145], rupees: [70] };
    expect(uncheckedFigures(["Revenue rose 145% to Rs 70 crore on a $45M round"], allowed)).toEqual([]);
    expect(uncheckedFigures(["Revenue hit Rs 90 crore"], allowed)).toEqual(["Rs 90 crore"]);
    // Without rupees given, as before: not checked.
    expect(uncheckedFigures(["Revenue hit Rs 90 crore"], { dollars: [], percents: [] })).toEqual([]);
  });

  it("writes the rounds to know for WhatsApp", () => {
    const lines = pickLines([{ company: "Zorbex", why: "Backs [[Zorbex]]'s plants.", facts: [{ label: "Valuation", value: "$300M" }] }], 1);
    expect(lines).toEqual(["", "*Round to know*", "🔎 *Zorbex* (Valuation: $300M): Backs Zorbex's plants."]);
    expect(pickLines(undefined, 2)).toEqual([]);
  });
});
