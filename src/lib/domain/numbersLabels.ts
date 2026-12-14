// Short labels on the Numbers tab (SPEC §15.20, 2026-12-14): the same list as results (resultLabels.ts), shown in
// place of a stored line's name. Display only: the stored name, its aliases, its std code and upload matching never
// change. Matched on the line's std code, then on its name. A label that isn't a stored line's name (a person's or a
// setting's label, Screener's standard rows) is left as it is, except that a margin or % row takes its parent's shown
// label. Two rows that would show the same label in one table both keep their full names. Pure: unit-tested in
// tests/unit/numbersLabels.test.ts.

import { normLabel, shortLabel } from "./resultLabels";

/** "short": the short labels (the default); "files": every name as in the files. */
export type NameMode = "short" | "files";
export const NAME_MODES: readonly NameMode[] = ["short", "files"];

export interface NamedLine {
  id: string;
  label: string;
  std: string | null;
  aliases?: string[];
}

interface Entry {
  full: string;
  short: string;
  aliases: string[];
}

export interface NameBook {
  byLine: Map<string, Entry>;
  /** By the stored name as normalised; a name two lines would shorten differently keeps its full form */
  byName: Map<string, Entry>;
}

export interface Named {
  /** The label to show */
  shown: string;
  /** The stored line's name, where the label is one (or a margin row's parent's) */
  full: string | null;
  aliases: string[];
}

/** The company's lines' names and short labels. `revenue`: ids of the page's revenue line ("Sales" → "Revenue"). */
export function nameBook(lines: readonly NamedLine[], revenue: ReadonlySet<string> = new Set()): NameBook {
  const byLine = new Map<string, Entry>();
  const byName = new Map<string, Entry>();
  for (const l of lines) {
    const e: Entry = { full: l.label, short: shortOf(l.label, l.std, revenue.has(l.id)), aliases: [...new Set((l.aliases ?? []).filter((a) => a && a !== l.label))] };
    byLine.set(l.id, e);
    const k = keyOf(l.label);
    if (!k) continue;
    const had = byName.get(k);
    if (!had) byName.set(k, { ...e, aliases: [...e.aliases] });
    else {
      // Two lines of one name: one short form for both, or none
      if (had.short !== e.short) had.short = had.full;
      for (const a of e.aliases) if (!had.aliases.includes(a)) had.aliases.push(a);
    }
  }
  return { byLine, byName };
}

/** A name's key: as normalised, a "%" kept (a % line is not the line it is a % of). */
const keyOf = (s: string) => {
  const n = normLabel(s);
  return n && s.includes("%") ? `${n} %` : n;
};

/** The short label, its "%" kept (units and suffixes stay as they are). */
const shortOf = (label: string, std: string | null, revenue: boolean) => {
  const s = shortLabel(label, { std, revenue });
  return label.includes("%") && !s.includes("%") ? `${s} %` : s;
};

const MARGIN_REST = /^\s*(margin\b|%|as % of|growth\b|share\b|per\b)/i;

/** One label, on its own (no table to check for a clash). `line`: the stored line the row shows, where known. */
export function nameOf(label: string, book: NameBook, mode: NameMode, line?: string | null): Named {
  const byId = line ? book.byLine.get(line) : undefined;
  const e = byId && byId.full === label ? byId : book.byName.get(keyOf(label));
  // Only a short form replaces a label: a name with none shows as given (its own case and spelling)
  if (e) return { shown: mode === "short" && e.short !== e.full ? e.short : label, full: e.full, aliases: e.aliases };
  // A margin or % row: its parent's shown label ("Profit before tax margin %" → "PBT margin %"), the longest name first
  let best: Entry | null = null;
  for (const x of book.byName.values()) {
    if (x.full.length >= label.length || x.short === x.full || x.full.includes("%") || (best && x.full.length <= best.full.length)) continue;
    if (label.slice(0, x.full.length).toLowerCase() === x.full.toLowerCase() && MARGIN_REST.test(label.slice(x.full.length))) best = x;
  }
  if (best && best.short !== best.full) return { shown: mode === "short" ? best.short + label.slice(best.full.length) : label, full: best.full, aliases: best.aliases };
  return { shown: label, full: null, aliases: [] };
}

/**
 * Every row of one table (or one legend, list or chart): its shown label. Rows that would show the same label, one of
 * them shortened, keep their full names (two lines both "PAT" stay "Profit after tax" and "Net profit").
 */
export function namesFor<K>(items: readonly { key: K; label: string; line?: string | null }[], book: NameBook, mode: NameMode): Map<K, Named> {
  const out = new Map<K, Named>();
  for (const it of items) out.set(it.key, nameOf(it.label, book, mode, it.line));
  if (mode !== "short") return out;
  const groups = new Map<string, K[]>();
  for (const it of items) {
    const k = normLabel(out.get(it.key)?.shown ?? it.label);
    groups.set(k, [...(groups.get(k) ?? []), it.key]);
  }
  const labelOf = new Map(items.map((it) => [it.key, it.label]));
  for (const keys of groups.values()) {
    if (keys.length < 2) continue;
    const labels = new Set(keys.map((k) => normLabel(labelOf.get(k) ?? "")));
    // The same name twice (two rows of one line) is not a clash
    if (labels.size < 2) continue;
    for (const k of keys) {
      const n = out.get(k);
      if (n) out.set(k, { ...n, shown: labelOf.get(k) ?? n.shown });
    }
  }
  return out;
}

/** The hover: the name as in the files and its other names. Empty where the label isn't a stored line's. */
export function nameTitle(n: Named | undefined): string {
  if (!n?.full) return "";
  return `As in the files: ${n.full}${n.aliases.length ? `\nAlso: ${n.aliases.join(", ")}` : ""}`;
}

/** The sweep's checks (SPEC §15.20): labels over 28 characters, list forms still in full, duplicates in one table. */
export function labelProblems(tables: readonly { table: string; rows: readonly { label: string; line?: string | null }[] }[], book: NameBook): string[] {
  const out: string[] = [];
  for (const t of tables) {
    const names = namesFor(
      t.rows.map((r, i) => ({ key: i, label: r.label, line: r.line })),
      book,
      "short",
    );
    const seen = new Map<string, number>();
    t.rows.forEach((r, i) => {
      const shown = names.get(i)?.shown ?? r.label;
      if (shown.length > 28) out.push(`${t.table}: over 28 characters: ${shown}`);
      if (shown === r.label && shortLabel(r.label) !== r.label && names.get(i)?.full) out.push(`${t.table}: long form kept: ${shown}`);
      const k = normLabel(shown);
      seen.set(k, (seen.get(k) ?? 0) + 1);
    });
    for (const [k, n] of seen) if (n > 1) out.push(`${t.table}: shown ${n} times: ${k}`);
  }
  return out;
}
