// Targeted fill (2026-12-02): which quarters of a company are empty though its files should cover them, and the few
// files to read again to fill them, so a fix to the reader does not mean re-reading every file a company has.
// Pure and client-safe; unit-tested in tests/unit/fill.test.ts. Used by scripts/figures-fill.mts.
import { sourceOfFile } from "./figures";
import { endMonth, figure, quarterOfMonth, type StatementLine } from "./statements";

/** A quarter that looks empty, and why. */
export interface Gap {
  quarter: string;
  /** Revenue is missing for the quarter (the company reports revenue in other quarters) */
  noRevenue: boolean;
  /** Lines reported before and after the quarter that are empty in it */
  missing: number;
  /** Lines with a figure in it */
  present: number;
}

const qIndex = (q: string) => {
  const m = /^FY(\d{2})-Q([1-4])$/.exec(q);
  return m ? Number(m[1]) * 4 + Number(m[2]) - 1 : -1;
};
const qKey = (i: number) => `FY${String(Math.floor(i / 4)).padStart(2, "0")}-Q${(i % 4) + 1}`;
/** The FY of a quarter key: "FY27-Q2" → 27. */
export const fyOf = (q: string) => Number(q.slice(2, 4));

/**
 * The quarters that look empty (consolidated lines, no AI): from the first quarter any money line has a figure to the
 * last one ending by `upTo` (YYYY-MM). A quarter is a gap when revenue is missing while the company reports revenue
 * elsewhere, or when at least 3 lines, and at least a fifth of the lines running through it, are empty in it (a line
 * runs through a quarter when it has figures both before and after). Ratios and margins are not counted.
 */
export function findGaps(lines: StatementLine[], upTo: string): Gap[] {
  const money = lines.filter((l) => l.entity === "" && l.kind !== "RATIO" && l.unit !== "PCT");
  const has = new Map<string, Set<number>>();
  let lo = Infinity;
  let hi = -Infinity;
  const last = qIndex(quarterOfMonth(upTo));
  for (const l of money) {
    const set = new Set<number>();
    // A quarter counts when the line has a figure for it, saved or worked out from its months.
    const ends = Object.keys(l.values).map(endMonth).filter((m): m is string => !!m && m <= upTo);
    const quarters = [...new Set(ends.map(quarterOfMonth))];
    for (const q of quarters) if (qIndex(q) <= last && figure(l, q) !== null) set.add(qIndex(q));
    if (!set.size) continue;
    has.set(l.id, set);
    lo = Math.min(lo, ...set);
    hi = Math.max(hi, ...set);
  }
  if (!Number.isFinite(lo)) return [];
  const rev = money.find((l) => l.std === "REV_OPS");
  const revSet = rev ? (has.get(rev.id) ?? new Set<number>()) : null;
  const out: Gap[] = [];
  for (let i = lo; i <= hi; i++) {
    let missing = 0;
    let present = 0;
    for (const set of has.values()) {
      if (set.has(i)) present++;
      else if ([...set].some((x) => x < i) && [...set].some((x) => x > i)) missing++;
    }
    const noRevenue = !!revSet && revSet.size > 0 && !revSet.has(i);
    const running = present + missing;
    if (noRevenue || (missing >= 3 && missing >= 0.2 * running)) out.push({ quarter: qKey(i), noRevenue, missing, present });
  }
  return out;
}

/** A company file as the pick needs it. */
export interface FillFile {
  id: string;
  name: string;
  kind: string;
  /** The FY quarter it was filed under ("FY27-Q2"), or null */
  quarter: string | null;
  uploadedAt: Date;
}

/** The quarter a file is about: its tag, else the quarter it was uploaded in. */
const fileQuarter = (f: FillFile) => f.quarter ?? quarterOfMonth(f.uploadedAt.toISOString().slice(0, 7));

/**
 * The few files to read again to fill the gaps (2026-12-02). An MIS or result carries the history of its year (months
 * and year to date) and the same quarter a year earlier as its comparative, so for each gap quarter: the last file filed
 * in the same FY at or after it, else the file for the same quarter a year later. Plus the latest MIS of all (it carries up to five years), the
 * company's statements filed for a gap quarter, and the latest file a "same name in two tables" note names (the
 * figures it dropped come back only from a re-read). Oldest first, as the rebuild reads them.
 */
export function pickFillFiles(files: FillFile[], gaps: string[], flagged: ReadonlySet<string> = new Set()): { file: FillFile; why: string }[] {
  const pick = new Map<string, { file: FillFile; why: string }>();
  const add = (f: FillFile | undefined, why: string) => {
    if (f && !pick.has(f.id)) pick.set(f.id, { file: f, why });
  };
  const byLatest = (a: FillFile, b: FillFile) => fileQuarter(b).localeCompare(fileQuarter(a)) || b.uploadedAt.getTime() - a.uploadedAt.getTime();
  const mis = files.filter((f) => sourceOfFile(f.name, f.kind) !== "STATEMENT");
  for (const g of gaps) {
    const fy = fyOf(g);
    const sameYear = mis.filter((f) => fyOf(fileQuarter(f)) === fy && fileQuarter(f) >= g).sort(byLatest)[0];
    // A quarter's result compares with the same quarter a year earlier, not with the next year's first quarter
    // (2026-12-02: "PL - April to June" FY27-Q1 was picked for an FY26-Q3 gap and could not hold it).
    const yearLater = `FY${String(fy + 1).padStart(2, "0")}${g.slice(4)}`;
    const comparative = mis.filter((f) => fileQuarter(f) === yearLater).sort(byLatest)[0];
    add(sameYear ?? comparative, `covers ${g}`);
    for (const s of files.filter((f) => sourceOfFile(f.name, f.kind) === "STATEMENT" && fileQuarter(f) === g)) add(s, `statements for ${g}`);
  }
  add([...mis].filter((f) => f.kind === "MIS").sort(byLatest)[0], "latest MIS (five years of history)");
  add([...files].filter((f) => flagged.has(f.name)).sort(byLatest)[0], "dropped a same-name table");
  return [...pick.values()].sort((a, b) => fileQuarter(a.file).localeCompare(fileQuarter(b.file)) || a.file.uploadedAt.getTime() - b.file.uploadedAt.getTime());
}
