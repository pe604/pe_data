// The latest MIS's format, carried back (SPEC §15.18, the team, 2026-12-04): the rows of a company's newest MIS are its
// format, and older quarters are filled into those rows. A row only older files gave is mapped onto a format row (the
// same row under another name, or one of its parts); code keeps a mapping only where the figures prove it, and then
// fills only the periods the format row has no figure for. Pure: no React, no Prisma.

export type Values = Readonly<Record<string, number>>;

/** A file's readings, for picking the latest MIS. */
export interface FileSpan {
  fileId: string;
  source: string;
  /** Periods the file gave a figure for (any line) */
  periods: readonly string[];
  /** Upload time, ISO, to break ties */
  uploadedAt: string;
}

/** The last month a period key covers: "2026-07", "FY27-Q2" → 2026-09, "FY27-H1" → 2026-09, "FY27" → 2027-03, "YTD-2026-09". */
export function periodEnd(p: string): string | null {
  if (/^\d{4}-\d{2}$/.test(p)) return p;
  const ytd = /^YTD-(\d{4}-\d{2})$/.exec(p);
  if (ytd) return ytd[1] ?? null;
  const at = (fy: number, months: number) => {
    const i = (2000 + fy - 1) * 12 + 3 + months - 1; // April of the year before is month 1
    return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
  };
  const q = /^FY(\d{2})-Q([1-4])$/.exec(p);
  if (q) return at(Number(q[1]), Number(q[2]) * 3);
  const h = /^FY(\d{2})-H([12])$/.exec(p);
  if (h) return at(Number(h[1]), Number(h[2]) * 6);
  const y = /^FY(\d{2})$/.exec(p);
  if (y) return at(Number(y[1]), 12);
  return null;
}

/** The latest MIS: the MIS file whose figures reach furthest, the later upload on a tie. Null when there is none. */
export function latestMis(files: readonly FileSpan[]): string | null {
  let best: { id: string; end: string; at: string } | null = null;
  for (const f of files) {
    if (f.source !== "MIS") continue;
    const end = f.periods.map(periodEnd).filter((e): e is string => !!e).sort().pop();
    if (!end) continue;
    if (!best || end > best.end || (end === best.end && f.uploadedAt > best.at)) best = { id: f.fileId, end, at: f.uploadedAt };
  }
  return best?.id ?? null;
}

/** Two figures that are the same, allowing rounding: within 2% of the larger, or 0.05. */
export function ties(a: number, b: number): boolean {
  return Math.abs(a - b) <= Math.max(0.02 * Math.max(Math.abs(a), Math.abs(b)), 0.05);
}

/** Periods where the target and every part have a figure. */
export function overlap(target: Values, parts: readonly Values[]): string[] {
  return Object.keys(target).filter((p) => parts.every((v) => v[p] !== undefined));
}

export const MIN_PROOF = 2;

/**
 * Whether the parts add up to the target (one part: the same row under another name): in at least MIN_PROOF periods
 * both have, and in every one of them. Never on a single coincidence, never with a period that disagrees.
 */
export function proves(target: Values, parts: readonly Values[]): { ok: boolean; shared: number; tied: number } {
  if (!parts.length) return { ok: false, shared: 0, tied: 0 };
  const shared = overlap(target, parts);
  const tied = shared.filter((p) => ties(target[p] ?? 0, parts.reduce((s, v) => s + (v[p] ?? 0), 0))).length;
  return { ok: shared.length >= MIN_PROOF && tied === shared.length, shared: shared.length, tied };
}

/**
 * A rename (the team, 2026-12-04: "the data is there, put it in the right place"): the old row(s) and the format row
 * never share a period, so they can't be compared figure for figure. Kept when the old figures are the same size as the
 * format row's own (each within 5x of the median of its figures, so no power-of-ten slip and no total-for-part mix-up).
 */
export function renameFits(target: Values, parts: readonly Values[]): { ok: boolean; periods: number } {
  if (!parts.length || overlap(target, parts).length) return { ok: false, periods: 0 };
  const own = Object.values(target).map(Math.abs).filter((v) => v > 0).sort((a, b) => a - b);
  if (own.length < 2) return { ok: false, periods: 0 };
  const median = own[Math.floor(own.length / 2)] ?? 0;
  const sums = fills(target, parts).map((f) => Math.abs(f.value));
  if (!sums.length) return { ok: false, periods: 0 };
  const ok = sums.every((v) => v === 0 || (v <= median * 5 && v >= median / 5));
  return { ok, periods: sums.length };
}

/** The figures a proven mapping adds: periods the target has none for and every part has one; the parts' sum. */
export function fills(target: Values, parts: readonly Values[], has: (period: string) => boolean = (p) => target[p] !== undefined): { period: string; value: number }[] {
  if (!parts.length) return [];
  const periods = new Set(parts.flatMap((v) => Object.keys(v)));
  const out: { period: string; value: number }[] = [];
  for (const p of [...periods].sort()) {
    if (has(p) || !parts.every((v) => v[p] !== undefined)) continue;
    out.push({ period: p, value: parts.reduce((s, v) => s + (v[p] ?? 0), 0) });
  }
  return out;
}
