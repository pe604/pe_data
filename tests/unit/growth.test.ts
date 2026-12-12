import { describe, expect, it } from "vitest";
import { cagr, fullYear, growthLine, signedFigure } from "@/lib/summary/growth";
import { buildMarkdown } from "@/lib/summary/markdown";
import { statedInDeck } from "@/lib/summary/verify";

// Made-up figures only (SPEC §9.2 growth line, 2026-12-12).
const table = (columns: string[], revenue: (string | null)[], label = "Revenue") => ({
  columns,
  rows: [
    { label, values: revenue },
    { label: "EBITDA", values: columns.map(() => "(1.0)") },
  ],
});

describe("growth line worked out in code (SPEC §9.2)", () => {
  it("gives actual and projected CAGRs from the Revenue row", () => {
    // 10 → 22.5 over two years is 50%; 22.5 → 40.5 over two years is 34%.
    expect(growthLine(table(["FY22", "FY23", "FY24", "FY25E", "FY26E"], ["10.0", "15.0", "22.5", "30.0", "40.5"]))).toBe(
      "50% CAGR actual (FY22–FY24) vs 34% projected (FY24–FY26E)",
    );
  });

  it("never uses a part-year column", () => {
    const t = table(["FY23", "FY24", "H1 FY25", "FY25E"], ["10.0", "20.0", "3.0", "30.0"]);
    expect(growthLine(t)).toBe("100% CAGR actual (FY23–FY24) vs 50% projected (FY24–FY25E)");
    // A part-year as the latest column is not an end year either.
    expect(growthLine(table(["FY22", "FY24", "9M FY25"], ["10.0", "40.0", "1.0"]))).toBe("100% CAGR actual (FY22–FY24)");
  });

  it("skips a part whose start year is zero or negative, keeping the other", () => {
    expect(growthLine(table(["FY22", "FY23", "FY24", "FY26E"], ["0", "5.0", "10.0", "40.0"]))).toBe("100% CAGR projected (FY24–FY26E)");
    expect(growthLine(table(["FY22", "FY24", "FY26E"], ["(2.0)", "10.0", "40.0"]))).toBe("100% CAGR projected (FY24–FY26E)");
    expect(growthLine(table(["FY22", "FY24", "FY26E"], ["10.0", "(3.0)", "40.0"]))).toBeNull();
  });

  it("skips a part with a missing end", () => {
    expect(growthLine(table(["FY22", "FY24", "FY26E"], ["10.0", "40.0", null]))).toBe("100% CAGR actual (FY22–FY24)");
  });

  it("gives the actual part only when there are no projections", () => {
    expect(growthLine(table(["FY21", "FY22", "FY24"], ["8.0", "11.0", "27.0"]))).toBe("50% CAGR actual (FY21–FY24)");
  });

  it("gives the projected part only when there are no actual years", () => {
    expect(growthLine(table(["FY26E", "FY27E", "FY28E"], ["10.0", "15.0", "22.5"]))).toBe("50% CAGR projected (FY26E–FY28E)");
  });

  it("leaves the line out when the span is under a year or nothing can be worked out", () => {
    expect(growthLine(table(["FY24"], ["10.0"]))).toBeNull();
    expect(growthLine(table(["FY24", "H1 FY25"], ["10.0", "6.0"]))).toBeNull();
    expect(growthLine({ columns: ["FY23", "FY24"], rows: [{ label: "EBITDA", values: ["1.0", "2.0"] }] })).toBeNull();
    expect(growthLine(table(["FY23", "FY24"], ["10.0", "20.0"], "Revenue growth %"))).toBeNull();
    expect(growthLine(null)).toBeNull();
  });

  it("writes a falling CAGR in brackets and rounds to whole percentages", () => {
    expect(growthLine(table(["FY23", "FY24"], ["20.0", "15.0"]))).toBe("(25%) CAGR actual (FY23–FY24)");
    expect(growthLine(table(["FY23", "FY24"], ["10.0", "11.26"]))).toBe("13% CAGR actual (FY23–FY24)");
  });

  it("keeps a CAGR the deck states, and says so", () => {
    const t = table(["FY22", "FY23", "FY24", "FY26E"], ["10.0", "15.0", "22.5", "40.5"]);
    // The deck's own 48% (its years) replaces the computed 50%; the projected part is still computed.
    expect(growthLine(t, [{ percent: "48%", from: "FY21", to: "FY24" }])).toBe(
      "48% CAGR actual (FY21–FY24, deck states) vs 34% projected (FY24–FY26E)",
    );
    // A stated projected CAGR replaces the projected part.
    expect(growthLine(t, [{ percent: "35%", from: "FY24", to: "FY26E" }])).toBe(
      "50% CAGR actual (FY22–FY24) vs 35% projected (FY24–FY26E, deck states)",
    );
    // With no table to compute from, the deck's figure alone.
    expect(growthLine(null, [{ percent: "60%", from: "FY22", to: "FY25" }])).toBe("60% CAGR actual (FY22–FY25, deck states)");
    // Unusable stated entries are ignored.
    expect(growthLine(t, [{ percent: "high", from: "FY21", to: "FY24" }, { percent: "40%", from: "FY24", to: "H1 FY25" }])).toBe(
      "50% CAGR actual (FY22–FY24) vs 34% projected (FY24–FY26E)",
    );
  });

  it("shows the line under the table, and drops a stated CAGR the deck's text doesn't print", () => {
    const j = {
      financials: {
        unit: "₹ Cr",
        ...table(["FY22", "FY23", "FY24"], ["10.0", "15.0", "22.5"]),
        statedCagrs: [{ percent: "48%", from: "FY21", to: "FY24" }],
      },
    };
    expect(buildMarkdown(j)).toContain("Growth: 48% CAGR actual (FY21–FY24, deck states)");
    const deck = "[Page 4]\nRevenue grew at a 48% CAGR from FY21 to FY24. " + "Made-up filler text for the text layer. ".repeat(10);
    expect(buildMarkdown(statedInDeck(j, deck))).toContain("Growth: 48% CAGR actual (FY21–FY24, deck states)");
    const other = "[Page 4]\nRevenue grew strongly. " + "Made-up filler text for the text layer. ".repeat(10);
    expect(buildMarkdown(statedInDeck(j, other))).toContain("Growth: 50% CAGR actual (FY22–FY24)");
  });
});

describe("growth helpers", () => {
  it("reads full-year labels only", () => {
    expect(fullYear("FY25")).toBe(2025);
    expect(fullYear("FY 25")).toBe(2025);
    expect(fullYear("FY'25")).toBe(2025);
    expect(fullYear("FY2025")).toBe(2025);
    expect(fullYear("FY27E")).toBe(2027);
    expect(fullYear("H1 FY27")).toBeNull();
    expect(fullYear("CY26")).toBeNull();
  });

  it("reads signed figures", () => {
    expect(signedFigure("2,080")).toBe(2080);
    expect(signedFigure("(198.2)")).toBe(-198.2);
    expect(signedFigure("12.8%")).toBeNull();
    expect(signedFigure(null)).toBeNull();
    expect(signedFigure(59.7)).toBe(59.7);
  });

  it("needs two positive ends and at least a year", () => {
    expect(cagr(10, 40, 2)).toBeCloseTo(100, 6);
    expect(cagr(0, 40, 2)).toBeNull();
    expect(cagr(10, -4, 2)).toBeNull();
    expect(cagr(10, 40, 0)).toBeNull();
  });
});
