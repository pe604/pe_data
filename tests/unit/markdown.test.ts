import { describe, expect, it } from "vitest";
import { buildMarkdown, cleanStr, wordCount } from "@/lib/summary/markdown";
import { renderMarkdown } from "@/lib/summary/render";

const full = {
  company: "Larkspur Mobility",
  sector: "Mobility & Logistics",
  subSector: "Intercity electric buses",
  round: "Series B",
  advisor: "Quillfield Capital",
  location: "Bengaluru",
  deckDate: "May 2026",
  business: ["Runs electric intercity bus routes in South India", "Sells tickets direct and via OTAs"],
  revenueMix: "Ticketing 92%, ancillary 8%.",
  financials: {
    unit: "₹ Cr",
    columns: ["FY24", "FY25", "FY26", "FY27E"],
    rows: [
      { label: "Revenue", values: ["15.9", "23.6", "49.2", "234"] },
      { label: "EBITDA %", values: ["(87%)", "(86%)", "(78%)", "(10%)"] },
    ],
  },
  dealAsk: "Raising ₹250 Cr Series B for fleet expansion.",
  founders: "Arin Velcott (ex-ride-hailing). Existing investors: Bramblewood Ventures.",
  customers: "2.1 lakh riders a month.",
  differentiation: "Claims the lowest cost per km among intercity operators.",
  sectorPoints: ["Intercity bus market of ₹60,000 Cr", "Fragmented, mostly diesel"],
  tailwinds: ["EV purchase subsidies", "Falling battery prices"],
};

describe("buildMarkdown (SPEC §9.4)", () => {
  it("renders every section in order", () => {
    const md = buildMarkdown(full);
    const order = ["## Snapshot", "## Business", "## Revenue mix", "## Financials (₹ Cr)", "## Deal ask", "## Founders and investors", "## Customers", "## Differentiation (claimed)", "## Sector", "## Tailwinds"];
    let last = -1;
    for (const h of order) {
      const i = md.indexOf(h);
      expect(i, h).toBeGreaterThan(last);
      last = i;
    }
    expect(md).toContain("Round: Series B");
    expect(md).toContain("| Revenue | 15.9 | 23.6 | 49.2 | 234 |");
    expect(md).toContain("Growth: 76% CAGR actual (FY24–FY26) vs 376% projected (FY26–FY27E)");
    expect(md).toContain("FY27E");
  });

  it("omits empty sections entirely", () => {
    const md = buildMarkdown({ business: ["Makes widgets"], round: null, financials: null, tailwinds: [] });
    expect(md).toBe("## Business\n- Makes widgets");
  });

  it("writes Business as bullets, one sentence each", () => {
    const md = buildMarkdown({ business: ["Runs 22 menswear stores.", "Sells online via its app and a fashion marketplace."] });
    expect(md).toBe("## Business\n- Runs 22 menswear stores.\n- Sells online via its app and a fashion marketplace.");
  });

  it("drops placeholder text like 'not in deck'", () => {
    const md = buildMarkdown({ round: "Not disclosed", advisor: "N/A", location: "not in deck", deckDate: "Mar 2026" });
    expect(md).toBe("## Snapshot\nDeck date: Mar 2026");
  });

  it("skips financials without rows or columns and pads short rows", () => {
    expect(buildMarkdown({ financials: { unit: "₹ Cr", columns: [], rows: [] } })).toBe("");
    const md = buildMarkdown({ financials: { columns: ["FY24", "FY25"], rows: [{ label: "Revenue", values: ["10"] }] } });
    expect(md).toContain("| Revenue | 10 | – |");
  });

  it("limits to 8 columns and 4 rows and escapes pipes", () => {
    const md = buildMarkdown({
      financials: {
        unit: "₹ Cr",
        columns: ["A", "B", "C", "D", "E", "F", "G", "H", "I"],
        rows: [1, 2, 3, 4, 5].map((n) => ({ label: "R" + n, values: ["1|2", "2", "3", "4", "5", "6", "7", "8", "9"] })),
      },
    });
    expect(md).toContain("| H |");
    expect(md).not.toContain("| I");
    expect(md).toContain("| R4 |");
    expect(md).not.toContain("R5");
    expect(md).toContain("| R1 | 1/2 |");
  });

  it("shows a part-year actual column and a margin row with gaps (SPEC §9.2)", () => {
    const md = buildMarkdown({
      financials: {
        unit: "₹ Cr",
        columns: ["FY21", "FY22", "FY23", "FY24", "FY25", "FY26", "H1 FY27", "FY27E"],
        rows: [
          { label: "Revenue", values: ["1.4", "6.2", "9.9", "40.1", "44.0", "18.3", "11.6", "35.0"] },
          { label: "EBITDA", values: [null, null, null, "4.0", "4.8", "(2.1)", null, "3.5"] },
          { label: "Gross margin %", values: [null, null, null, null, "31.0%", "12.0%", null, null] },
        ],
      },
    });
    expect(md).toContain("| | FY21 | FY22 | FY23 | FY24 | FY25 | FY26 | H1 FY27 | FY27E |");
    expect(md).toContain("| Gross margin % | – | – | – | – | 31.0% | 12.0% | – | – |");
    // Worked out from the full years only, never the H1 column (SPEC §9.2).
    expect(md).toContain("Growth: 67% CAGR actual (FY21–FY26) vs 91% projected (FY26–FY27E)");
  });

  it("writes the deck's own reasons for a change under the table, attributed to the deck", () => {
    const note = "The deck attributes the FY26 dip to delayed tenders and a plant shutdown; gross margin fell from 31.0% to 12.0%.";
    const md = buildMarkdown({ ...full, financials: { ...full.financials, note } });
    const table = md.indexOf("## Financials");
    const growth = md.indexOf("Growth: ");
    expect(md.indexOf(note)).toBeGreaterThan(growth);
    expect(growth).toBeGreaterThan(table);
    expect(md.indexOf(note)).toBeLessThan(md.indexOf("## Deal ask"));
    expect(buildMarkdown({ ...full, financials: { ...full.financials, note: "Not in deck" } })).not.toContain("Not in deck");
  });

  it("says cap table only when the deck has one", () => {
    expect(buildMarkdown({ founders: "Two founders." })).toBe("## Founders and investors\nTwo founders.");
    expect(buildMarkdown({ founders: "Two founders.", capTable: false })).toBe("## Founders and investors\nTwo founders.");
    expect(buildMarkdown({ founders: "Two founders; founders hold 70%.", capTable: true })).toBe(
      "## Founders, investors and cap table\nTwo founders; founders hold 70%.",
    );
    expect(buildMarkdown({ capTable: true })).toBe("");
    expect(buildMarkdown(full)).not.toMatch(/cap table|&/i);
  });

  it("stays within the word budget for a full summary", () => {
    expect(wordCount(buildMarkdown(full))).toBeLessThan(500);
  });
});

describe("cleanStr", () => {
  it("nulls blanks and placeholders", () => {
    expect(cleanStr("  ")).toBeNull();
    expect(cleanStr("None")).toBeNull();
    expect(cleanStr("Not mentioned.")).toBeNull();
    expect(cleanStr(" Series A ")).toBe("Series A");
    expect(cleanStr(12)).toBeNull();
  });
});

describe("renderMarkdown", () => {
  it("escapes HTML in edited summaries", () => {
    const html = renderMarkdown('## Business\n- <img src=x onerror="alert(1)">');
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
  });
  it("renders the snapshot grid and tables", () => {
    const html = renderMarkdown(buildMarkdown(full));
    expect(html).toContain('<dl class="snap">');
    expect(html).toContain("<table>");
    expect(html).toContain('<td class="num">15.9</td>');
  });
});
