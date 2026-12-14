import { describe, expect, it } from "vitest";
import { labelProblems, nameBook, nameOf, namesFor, nameTitle } from "@/lib/domain/numbersLabels";

// Made-up lines only.
const lines = [
  { id: "rev", label: "Revenue from operations", std: "REV_OPS", aliases: ["Net sales", "Revenue from operations"] },
  { id: "emp", label: "Employee Benefits Expense", std: "EMPLOYEE" },
  { id: "pbt", label: "Profit before tax", std: "PBT" },
  { id: "pat", label: "Profit after tax", std: "PAT" },
  { id: "np", label: "Net profit", std: null },
  { id: "da", label: "Depreciation and amortisation", std: "DEP" },
  { id: "ch", label: "Online channel sales", std: null },
  { id: "sales", label: "Sales", std: null },
];
const book = nameBook(lines, new Set(["sales"]));

describe("numbers tab short labels", () => {
  it("shortens a stored line's name from the results list, by std code then name", () => {
    expect(nameOf("Revenue from operations", book, "short", "rev").shown).toBe("Revenue");
    expect(nameOf("Employee Benefits Expense", book, "short", "emp").shown).toBe("Employee cost");
    expect(nameOf("Depreciation and amortisation", book, "short").shown).toBe("D&A");
    expect(nameOf("Sales", book, "short", "sales").shown).toBe("Revenue");
  });

  it("shows every name as in the files when asked", () => {
    expect(nameOf("Profit before tax", book, "files", "pbt").shown).toBe("Profit before tax");
  });

  it("leaves company-specific names and labels that aren't a line's name", () => {
    expect(nameOf("Online channel sales", book, "short", "ch").shown).toBe("Online channel sales");
    expect(nameOf("Gross margin", book, "short").shown).toBe("Gross margin");
    expect(nameOf("Gross margin", book, "short").full).toBeNull();
  });

  it("gives a margin or % row its parent's shown label, suffix kept", () => {
    expect(nameOf("Profit before tax margin %", book, "short").shown).toBe("PBT margin %");
    expect(nameOf("Depreciation and amortisation as % of revenue", book, "short").shown).toBe("D&A as % of revenue");
    expect(nameOf("Profit before tax margin %", book, "files").shown).toBe("Profit before tax margin %");
  });

  it("keeps both full names where two rows of one table would show the same label", () => {
    const n = namesFor(
      [
        { key: "a", label: "Profit after tax", line: "pat" },
        { key: "b", label: "Net profit", line: "np" },
        { key: "c", label: "Profit before tax", line: "pbt" },
      ],
      book,
      "short",
    );
    expect(n.get("a")?.shown).toBe("Profit after tax");
    expect(n.get("b")?.shown).toBe("Net profit");
    expect(n.get("c")?.shown).toBe("PBT");
  });

  it("shortens one line shown twice", () => {
    const n = namesFor(
      [
        { key: 1, label: "Profit before tax", line: "pbt" },
        { key: 2, label: "Profit before tax", line: "pbt" },
      ],
      book,
      "short",
    );
    expect(n.get(2)?.shown).toBe("PBT");
  });

  it("hovers with the name as in the files and its other names", () => {
    expect(nameTitle(nameOf("Revenue from operations", book, "short", "rev"))).toBe("As in the files: Revenue from operations\nAlso: Net sales");
    expect(nameTitle(nameOf("Gross margin", book, "short"))).toBe("");
  });

  it("a name two lines would shorten differently keeps its full form", () => {
    const b = nameBook([
      { id: "x", label: "Sales", std: null },
      { id: "y", label: "Sales", std: null },
    ], new Set(["x"]));
    expect(nameOf("Sales", b, "short").shown).toBe("Sales");
    expect(nameOf("Sales", b, "short", "x").shown).toBe("Revenue");
  });

  it("keeps a %, and never takes another line's spelling or case", () => {
    const b = nameBook([
      { id: "e", label: "Employee costs %", std: null },
      { id: "g", label: "Gross Margin %", std: null },
      { id: "m", label: "Performance Marketing", std: null },
    ]);
    expect(nameOf("Employee costs %", b, "short", "e").shown).toBe("Employee cost %");
    expect(nameOf("Gross margin", b, "short").shown).toBe("Gross margin");
    expect(nameOf("Performance marketing", b, "short").shown).toBe("Performance marketing");
  });

  it("the sweep finds long labels and duplicates", () => {
    const p = labelProblems(
      [{ table: "P&L", rows: [{ label: "A made-up line with a very long name" }, { label: "Other" }, { label: "Other" }] }],
      book,
    );
    expect(p).toContain("P&L: over 28 characters: A made-up line with a very long name");
    expect(p).toContain("P&L: shown 2 times: other");
  });
});
