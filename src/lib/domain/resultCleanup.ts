// "Clean up format" in the result maker (SPEC §15.24, 2026-12-14): a saved format that grew duplicate rows (EBITDA under
// three spellings, profit after tax twice) or the tax line's sub-lines. Keeps the first row of each duplicate, folds tax
// sub-lines into one Tax row. Changes the draft only, when the person presses it. Pure: unit-tested in
// tests/unit/resultMaker2.test.ts.
import type { ResultFormatV2, RowV2 } from "./resultFormat";
import type { StatementLine } from "./statements";

/** What a row is, for finding duplicates: a standard code, or one of the spellings of the same figure. Null: unique. */
function rowClass(r: RowV2, byId: ReadonlyMap<string, StatementLine>): string | null {
  if (r.kind === "heading" || r.kind === "ratio") return null;
  const n = r.label.toLowerCase().replace(/[^a-z%]/g, "");
  if (/^eb(itd|dit|idt)a$/.test(n)) return "EBITDA";
  if (/^eb(itd|dit|idt)a%$/.test(n)) return "EBITDA%";
  if (/^(pat|profitaftertax|profitfortheyear|profitfortheyearaftertax|profitfortheperiod|netprofit)$/.test(n)) return "PAT";
  if (/^(pbt|profitbeforetax)$/.test(n)) return "PBT";
  if (r.kind === "line") {
    const std = byId.get(r.lineId)?.std;
    if (std && !/_PCT$/.test(std)) return std;
  }
  return null;
}

const TAX_PART = /^(tax expense\s*[-–:]\s*|current tax|deferred tax|tax (?:adjustment|for|of|relating to) (?:earlier|prior)|mat credit)/i;

/** The format with duplicates and tax sub-lines cleaned up, and what changed in words; null when there is nothing to do. */
export function cleanUpFormat(f: ResultFormatV2, lines: readonly StatementLine[]): { format: ResultFormatV2; changes: string[] } | null {
  const byId = new Map(lines.map((l) => [l.id, l]));
  const changes: string[] = [];
  const seen = new Map<string, string>();
  const dropped = new Set<string>();
  for (const r of f.rows) {
    const c = rowClass(r, byId);
    if (!c) continue;
    const first = seen.get(c);
    if (first === undefined) seen.set(c, r.label);
    else {
      dropped.add(r.id);
      changes.push(`removes ${r.label} (the same as ${first})`);
    }
  }
  let rows = f.rows.filter((r) => !dropped.has(r.id) && !(r.kind === "ratio" && (dropped.has(r.num) || dropped.has(r.den))));
  // Tax sub-lines (current, deferred, earlier years) fold into one Tax row where the format has no Tax row of its own.
  const taxParts = rows.filter((r): r is Extract<RowV2, { kind: "line" }> => r.kind === "line" && TAX_PART.test(r.label) && byId.get(r.lineId)?.std !== "TAX");
  const hasTax = rows.some((r) => r.kind === "line" && byId.get(r.lineId)?.std === "TAX");
  if (taxParts.length >= 2) {
    const at = rows.indexOf(taxParts[0] as RowV2);
    const parts = new Set(taxParts.map((r) => r.id));
    rows = rows.filter((r) => !parts.has(r.id));
    if (!hasTax)
      rows.splice(at, 0, { id: "tax-sum", kind: "formula", label: "Tax", terms: taxParts.slice(0, 12).map((r) => ({ lineId: r.lineId, sign: 1 as const, opt: true })), style: "normal", showMargin: false, open: null, hidden: false, part: null, gap: null });
    changes.push(hasTax ? `removes ${taxParts.length} tax sub-lines (Tax is shown)` : `folds ${taxParts.length} tax sub-lines into one Tax row`);
  }
  if (!changes.length) return null;
  const marginBase = f.marginBase && rows.some((r) => r.id === f.marginBase) ? f.marginBase : null;
  return { format: { ...f, rows, marginBase }, changes };
}
