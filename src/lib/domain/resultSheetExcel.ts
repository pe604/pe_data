// The v2 result as the Excel download's rows (SPEC §15.24: "Excel download keeps its current look (§15.12 phase C)
// with the v2 rows and compare columns"). Pure: a built Sheet in, the workbook builder's BuiltResult out.
import type { BuiltCell, BuiltResult, BuiltRow, RowStyle } from "./resultFormat";
import type { Sheet, SheetCell, SheetRow } from "./resultSheet";

const styleOf = (r: SheetRow): RowStyle => (r.look === "key" || r.look === "heading" ? "key" : r.look === "sub" || r.look === "part" ? "sub" : "normal");

function figure(c: SheetCell, r: SheetRow): BuiltCell {
  // Money and percentages go in as numbers (the workbook formats them); counts keep their words ("36.1 lakh").
  if (c.value == null) return { text: "–", missing: true };
  if (r.kind === "count") return { text: c.text };
  return { text: c.text, value: Math.round(c.value * 100) / 100 };
}

export function sheetToBuilt(s: Sheet): BuiltResult {
  // The current figure always leads (in change-only mode too, as on the image).
  const headers: string[] = [s.current];
  const change: boolean[] = [false];
  for (const c of s.columns) {
    if (!s.changeOnly) {
      headers.push(c.figure);
      change.push(false);
    }
    headers.push(c.change);
    change.push(true);
  }
  let missing = 0;
  const rows: BuiltRow[] = s.rows.map((r) => {
    if (r.look === "heading") return { id: r.id, label: r.label, style: "key", pct: false, heading: true, cells: headers.map(() => ({ text: "" })) };
    const cells: BuiltCell[] = [];
    const cur = figure(r.cur, r);
    if (cur.missing) missing++;
    cells.push(cur);
    for (const c of r.compares) {
      if (!s.changeOnly) cells.push(figure(c.figure, r));
      cells.push({ text: c.change.text });
    }
    return { id: r.id, label: r.label, style: styleOf(r), pct: r.kind === "pct", heading: false, cells };
  });
  const notes = [s.footnote, ...s.notes].filter(Boolean);
  return {
    title: `${s.company} · ${s.kindLabel.toLowerCase()} · ${s.periodLabel}`,
    headers,
    change,
    tables: [{ id: "pl", caption: "₹ Cr", rows }],
    notes,
    missing,
  };
}
