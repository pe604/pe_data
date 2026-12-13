// The Excel model as text for the deck summary (SPEC §9.7). Pure: unit-tested in tests/unit/modelText.test.ts.
// Each row as "R12: A=Revenue | C=123.5" (values as the sheet shows them, no formulas), under a "[Sheet <name>]" line.

export const MODEL_TEXT_MAX = 120_000;

/** Sheets whose names look like the financials go first when the model is over the cap. */
const FINANCIAL_SHEET = /summary|p\s*&\s*l|\bpnl\b|profit|income|financial|statement|projection|forecast|\bis\b/i;

export interface ModelSheet {
  name: string;
  rows: readonly { r: number; cells: readonly { col: string; text: string }[] }[];
}

/** The workbook as text within `max` characters, financial-looking sheets first; `cut` when something was left out. */
export function modelText(sheets: readonly ModelSheet[], max = MODEL_TEXT_MAX): { text: string; cut: boolean } {
  const ordered = [...sheets.filter((s) => FINANCIAL_SHEET.test(s.name)), ...sheets.filter((s) => !FINANCIAL_SHEET.test(s.name))];
  const out: string[] = [];
  let size = 0;
  const add = (line: string) => {
    if (size + line.length + 1 > max) return false;
    out.push(line);
    size += line.length + 1;
    return true;
  };
  for (const s of ordered) {
    const lines = s.rows
      .map((row) => {
        const cells = row.cells.map((c) => ({ col: c.col, text: c.text.trim().slice(0, 80) })).filter((c) => c.text);
        return cells.length ? `R${row.r}: ${cells.map((c) => `${c.col}=${c.text}`).join(" | ")}` : null;
      })
      .filter((l): l is string => l !== null);
    if (!lines.length) continue;
    if (!add(`[Sheet ${s.name}]`)) return { text: out.join("\n"), cut: true };
    for (const l of lines) if (!add(l)) return { text: out.join("\n"), cut: true };
  }
  return { text: out.join("\n"), cut: false };
}

/** An Excel workbook a summary can read (SPEC §9.7). */
export const isModelFile = (name: string) => /\.(xlsx|xlsm|xls)$/i.test(name);

/**
 * Factors by which a model's figures may be rescaled into ₹ Cr. Models often state the unit loosely ("Amount in
 * Lakhs", "INR Mn") or not at all (whole rupees), so any unit word the model prints is allowed, and whole rupees when
 * it names none. A model already in Cr gets factor 1 only, so a misread "2,080 → 208.0" is still caught.
 */
export function modelScales(text: string): number[] {
  const scales = [1];
  const cr = /\b(?:crores?|cr)\b/i.test(text);
  const lakh = /\b(?:lakhs?|lacs?|lkh)\b/i.test(text);
  const mn = /\b(?:mn|million|mio)\b/i.test(text);
  const bn = /\b(?:bn|billion)\b/i.test(text);
  if (lakh) scales.push(0.01);
  if (mn) scales.push(0.1);
  if (bn) scales.push(100);
  if (!cr && !lakh && !mn && !bn) scales.push(1e-7);
  return scales;
}
