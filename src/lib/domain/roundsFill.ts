// Fill of past rounds (SPEC §15.1, Part B): the checks scripts/rounds-sheet.mts runs on each row of
// thesis/rounds-fill.xlsx before anything is written. Pure: unit-tested in tests/unit/roundsFill.test.ts.
import { checkRound, ROUND_TYPE_LABEL, type RoundType } from "./portfolio";

export const FILL_SOURCES = ["SHA", "SSA", "SPA", "Term sheet", "Cap table", "PE workbook", "Other"] as const;
export type FillSource = (typeof FILL_SOURCES)[number];

/** The round as stored: the fill never changes date, fund, amount, pre-money or stake. */
export interface StoredRound {
  id: string;
  amount: number;
  preMoney: number | null;
  stakePct: number | null;
  type: RoundType;
}

/** One sheet row as read: cells are whatever the spreadsheet held. `note` is never read back out. */
export interface FillRow {
  roundId: unknown;
  type: unknown;
  postMoney: unknown;
  roundSize: unknown;
  valuation: unknown;
  source: unknown;
}

export interface FillUpdate {
  type?: RoundType;
  typeChecked?: true;
  postMoney?: number;
  roundSize?: number;
  valuation?: number;
}

export type FillResult =
  | { status: "empty"; roundId: string }
  | { status: "refused"; roundId: string | null; reasons: string[] }
  | { status: "ok" | "warning"; roundId: string; source: FillSource; update: FillUpdate; warnings: string[] };

const blank = (v: unknown) => v === null || v === undefined || (typeof v === "string" && v.trim() === "");
const text = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");

/** A figure cell: null when blank, a number when numeric ("1,250.5" allowed), "bad" otherwise. */
export function fillFigure(v: unknown): number | null | "bad" {
  if (blank(v)) return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : "bad";
  if (typeof v !== "string") return "bad";
  const t = v.replace(/,/g, "").trim();
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : "bad";
}

function fillType(v: unknown): RoundType | null | "bad" {
  if (blank(v)) return null;
  const t = text(v).toLowerCase();
  const hit = (Object.entries(ROUND_TYPE_LABEL) as [RoundType, string][]).find(([k, l]) => t === l.toLowerCase() || t === k.toLowerCase());
  return hit ? hit[0] : "bad";
}

function fillSource(v: unknown): FillSource | null | "bad" {
  if (blank(v)) return null;
  const t = text(v).toLowerCase();
  return FILL_SOURCES.find((s) => s.toLowerCase() === t) ?? "bad";
}

/**
 * Checks one row against the stored round with the same rules as the round form (checkRound). Matches by roundId
 * only: an unknown or missing id is refused, as is a second row for the same id (`seen` collects ids across rows).
 */
export function checkFillRow(row: FillRow, stored: ReadonlyMap<string, StoredRound>, seen: Set<string>): FillResult {
  const id = text(row.roundId);
  if (!id) return { status: "refused", roundId: null, reasons: ["No roundId: rows are matched by roundId only."] };
  const r = stored.get(id);
  if (!r) return { status: "refused", roundId: id, reasons: ["Unknown roundId."] };
  if (seen.has(id)) return { status: "refused", roundId: id, reasons: ["This roundId is on more than one row."] };
  seen.add(id);

  const filled = [row.type, row.postMoney, row.roundSize, row.valuation, row.source].some((v) => !blank(v));
  if (!filled) return { status: "empty", roundId: id };

  const reasons: string[] = [];
  const type = fillType(row.type);
  const source = fillSource(row.source);
  if (type === "bad") reasons.push("Type must be Primary or Secondary.");
  if (source === null) reasons.push("A filled row needs a Source.");
  if (source === "bad") reasons.push(`Source must be one of: ${FILL_SOURCES.join(", ")}.`);
  const figs = { postMoney: fillFigure(row.postMoney), roundSize: fillFigure(row.roundSize), valuation: fillFigure(row.valuation) };
  const labels = { postMoney: "Post-money", roundSize: "Round size", valuation: "Valuation" } as const;
  for (const k of ["postMoney", "roundSize", "valuation"] as const) {
    const v = figs[k];
    if (v === "bad") reasons.push(`${labels[k]} is not a number.`);
    else if (v !== null && v < 0) reasons.push(`${labels[k]} is negative.`);
  }
  if (reasons.length) return { status: "refused", roundId: id, reasons };

  const t: RoundType = type === null || type === "bad" ? r.type : type;
  const num = (v: number | null | "bad") => (v === "bad" ? null : v);
  if (t === "SECONDARY" && (r.preMoney !== null || num(figs.roundSize) !== null))
    return { status: "refused", roundId: id, reasons: ["A secondary has no pre-money or round size."] };
  const check = checkRound({
    type: t,
    amount: r.amount,
    preMoney: r.preMoney,
    stakePct: r.stakePct,
    postMoney: num(figs.postMoney),
    roundSize: num(figs.roundSize),
    valuation: num(figs.valuation),
  });
  if (check.problems.length) return { status: "refused", roundId: id, reasons: check.problems };

  const update: FillUpdate = {};
  if (type !== null && type !== "bad") {
    update.type = type;
    update.typeChecked = true;
  }
  if (t === "PRIMARY") {
    if (check.postMoney !== null) update.postMoney = check.postMoney;
    const rs = num(figs.roundSize);
    if (rs !== null) update.roundSize = rs;
  } else {
    const v = num(figs.valuation);
    if (v !== null) update.valuation = v;
  }
  return {
    status: check.warnings.length ? "warning" : "ok",
    roundId: id,
    // Checked above: a filled row with no or a bad source was refused.
    source: source as FillSource,
    update,
    warnings: check.warnings,
  };
}
