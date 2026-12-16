import { describe, expect, it } from "vitest";
import { systemPrompt } from "@/lib/ai/prompt";
import { responseJsonSchema, summarySchema } from "@/lib/ai/schema";

// SPEC §9.2–9.3 (2026-12-11): report exactly what the deck says. Made-up data only.
const prompt = systemPrompt(["Made-up sector", "Other"]);
type Props = Record<string, { description?: string; type?: unknown; properties?: Props; required?: string[] }>;
const schema = responseJsonSchema(["Made-up sector", "Other"]) as unknown as { properties: Props; required: string[] };

describe("deck summary prompt (SPEC §9.3)", () => {
  it("keeps the deck's own status words and never upgrades them", () => {
    for (const w of ["\"in talks\"", "\"advanced talks\"", "\"LoI\"", "\"pilot\"", "\"MoU\"", "\"agreement signed\"", "\"preliminary approval\""]) {
      expect(prompt, w).toContain(w);
    }
    expect(prompt).toMatch(/Never turn them into customer, client, commercial, live, signed, approved/);
    expect(prompt).toMatch(/only companies the deck calls customers or clients/);
    expect(prompt).toMatch(/in advanced talks with X/);
  });

  it("names nothing the deck doesn't name", () => {
    expect(prompt).toMatch(/Never name a customer type, customer, product or partner the deck does not name/);
  });

  it("never upgrades the round or takes it from the file name, and keeps each status with its product", () => {
    expect(prompt).toMatch(/never add a series letter or a stage the deck does not state, and never take it from the file name/);
    expect(prompt).toMatch(/Keep each status with the product or business line the deck ties it to/);
  });

  it("puts a margin in the table only where the deck prints it against a year; a worded one stays in the note", () => {
    expect(prompt).toMatch(/only for margins the deck prints against a year label: in a table, on a chart axis, or as "FY25: 24\.1%"/);
    expect(prompt).toMatch(/A margin stated only in words .* stays in financials\.note: never place it under a year by inference/);
    expect(prompt).not.toMatch(/also when the deck gives it in words/);
    expect(schema.properties.financials.properties?.rows.description).toMatch(/a margin stated only in words stays in note/);
  });

  it("sets hard word limits", () => {
    expect(prompt).toMatch(/Hard word limits/);
  });

  it("reports the deck's own reasons, attributed, and never adds one", () => {
    expect(prompt).toMatch(/The deck attributes the FY24 dip to/);
    expect(prompt).toMatch(/Only the deck's own stated reasons/);
    expect(prompt).toMatch(/never add a reason, explanation or judgement of your own/);
    // The rule against our own risks and opinions stays.
    expect(prompt).toMatch(/No ratings, recommendations, opinions, red flags, risks, concerns or headwinds/);
  });

  it("asks for the table's earliest actual year, a part-year column, 8 columns and 4 rows", () => {
    expect(prompt).toMatch(/At most 8 columns/);
    expect(prompt).toMatch(/EARLIEST actual year/);
    expect(prompt).toContain("\"H1 FY27\", \"9M FY26\", \"Q1 FY27\"");
    expect(prompt).toMatch(/At most 4 rows/);
    // The model no longer writes the growth line: code works it out from the table (SPEC §9.2, 2026-12-12).
    expect(prompt).toMatch(/Never work out a CAGR or growth rate yourself/);
    expect(prompt).not.toMatch(/financials\.growth/);
    expect(prompt).not.toMatch(/At most 6 columns|At most 3 rows/);
  });

  it("keeps the target close, runway and every market size, within about 500 words", () => {
    expect(prompt).toMatch(/target close date and the runway/);
    expect(prompt).toMatch(/Keep EVERY market size \(TAM\)/);
    expect(prompt).toMatch(/under about 500 words/);
  });

  it("uses placeholder examples (X, Y, Z), not company names", () => {
    expect(prompt).toContain("\"in advanced talks with X\", \"LoI signed with Y\", \"pilot with Z\"");
  });
});

describe("deck summary schema (SPEC §9.2)", () => {
  it("has the note under financials and capTable, both required (strict)", () => {
    const fin = schema.properties.financials;
    expect(fin.required).toContain("note");
    expect(fin.properties?.note.description).toMatch(/deck's own stated reasons/);
    expect(fin.properties?.columns.description).toMatch(/At most 8.*part-year/);
    expect(fin.properties?.rows.description).toMatch(/At most 4 rows/);
    expect(schema.required).toContain("capTable");
    expect(schema.properties.capTable.type).toEqual(["boolean", "null"]);
    expect(schema.properties.dealAsk.description).toMatch(/target close date and runway/);
    expect(schema.properties.customers.description).toMatch(/Only those the deck calls customers or clients/);
    expect(schema.properties.sectorPoints.description).toMatch(/every market size/);
  });

  it("validates an answer with the new fields, and an older one without them", () => {
    const answer = {
      company: "Made-up Filters",
      financials: { unit: "₹ Cr", columns: ["FY25", "H1 FY26"], rows: [{ label: "Revenue", values: ["12.0", "7.1"] }], note: "The deck attributes the FY25 fall to a delayed order." },
      capTable: false,
      customers: "In advanced talks with a made-up utility.",
    };
    expect(summarySchema.safeParse(answer).success).toBe(true);
    expect(summarySchema.safeParse({ company: "Old answer", financials: null }).success).toBe(true);
  });
});

describe("say what it actually is (SPEC §9.3, 2026-12-16)", () => {
  it("asks for plain words in place of marketing words, for every summary", () => {
    for (const p of [prompt, systemPrompt(["Made-up sector", "Other"], true)]) {
      expect(p).toMatch(/Say what it actually is/);
      expect(p).toMatch(/never use them as your own words/);
      expect(p).toMatch(/first business bullet starts with that plain answer/);
      expect(p).toMatch(/line that earns the most today/);
    }
  });

  it("allows the one plain 'the deck does not show' line, and keeps every other no-filler rule", () => {
    expect(prompt).toMatch(/one exception, under "Say what it actually is"/);
    expect(prompt).toMatch(/This is the one place you may say the deck does not show something/);
    expect(prompt).toMatch(/Never write phrases like "not in deck"/);
  });

  it("keeps plain words deck-only, and counts per category as printed", () => {
    expect(prompt).toMatch(/never add a product, customer or use from outside knowledge/);
    expect(prompt).toMatch(/never from a picture/);
    expect(prompt).toMatch(/Never add categories up/);
  });
});
