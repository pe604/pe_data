// Company default result formats (SPEC §15.24): what changed between two formats, in words, and what a new quarter
// starts from. Pure: no React, no Prisma.
import { COMPARE_NAMES, resultFormatV2Z, type ResultFormatV2, type RowV2 } from "./resultFormat";

/**
 * Label overrides that belong to one quarter: they describe that quarter's figures (a mix's shift line, a tile's sub
 * line, the period line, Image 2's footnote with its unallocated amounts). They don't carry over to a new quarter.
 */
const QUARTER_ONLY = [/^mix-shift:/, /^metric-sub:/, /^period$/, /^footnote2$/];

export const isQuarterOnlyLabel = (key: string) => QUARTER_ONLY.some((re) => re.test(key));

/**
 * The format a new quarter starts from (SPEC §15.24 "What carries over"): rows (order, show/hide, margin, breakups),
 * compare, columns, mix, metrics, images and labels carry over; the edited headline and essence, and quarter-only
 * labels, don't (each quarter starts from the automatic sentences).
 */
export function carryForward(def: ResultFormatV2): ResultFormatV2 {
  const labels = Object.fromEntries(Object.entries(def.labels).filter(([k]) => !isQuarterOnlyLabel(k)));
  return resultFormatV2Z.parse({ ...def, headline: null, essence: null, labels });
}

/** A row's identity across formats: its line, else its own id. */
const rowKey = (r: RowV2) => (r.kind === "line" ? `line:${r.lineId}` : `${r.kind}:${r.id}`);

const shown = (f: ResultFormatV2, r: RowV2) => f.labels[`row:${r.id}`]?.trim() || r.label;

function list(words: string[]): string {
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

const lower = (s: string) => (/^[A-Z][a-z]/.test(s) ? s[0]?.toLowerCase() + s.slice(1) : s);

/**
 * What changes from one format to another, in words, for the "Set as default" confirm sheet and the version list:
 * ["adds CM3 and its margin", "hides Interest", "mix: adds Revenue by site", "Image 2 now always on"].
 * Empty when nothing a reader would see differs.
 */
export function defaultDiff(from: ResultFormatV2, to: ResultFormatV2): string[] {
  const out: string[] = [];
  const a = new Map(from.rows.map((r) => [rowKey(r), r]));
  const b = new Map(to.rows.map((r) => [rowKey(r), r]));

  const added: string[] = [];
  const dropped: string[] = [];
  const hid: string[] = [];
  const showed: string[] = [];
  const margin: string[] = [];
  const noMargin: string[] = [];
  const renamed: string[] = [];
  const opened: string[] = [];
  for (const [k, r] of b) {
    const old = a.get(k);
    const name = shown(to, r);
    if (!old) {
      if (!r.hidden) added.push(r.showMargin ? `${name} and its margin` : name);
      continue;
    }
    if (old.hidden !== r.hidden) (r.hidden ? hid : showed).push(name);
    if (!r.hidden && old.showMargin !== r.showMargin) (r.showMargin ? margin : noMargin).push(`${name} margin`);
    const oldName = shown(from, old);
    if (oldName !== name) renamed.push(`${oldName} to ${name}`);
    if (!r.hidden && old.open !== r.open) opened.push(r.open ? `opens ${name}` : `closes ${name}`);
  }
  for (const [k, r] of a) if (!b.has(k) && !r.hidden) dropped.push(shown(from, r));
  if (added.length) out.push(`adds ${list(added)}`);
  if (margin.length) out.push(`adds ${list(margin)}`);
  if (showed.length) out.push(`shows ${list(showed)}`);
  if (hid.length) out.push(`hides ${list(hid)}`);
  if (noMargin.length) out.push(`drops ${list(noMargin)}`);
  if (dropped.length) out.push(`removes ${list(dropped)}`);
  if (renamed.length) out.push(`renames ${list(renamed)}`);
  out.push(...opened);
  // Order of the rows both keep, shown ones only.
  const order = (f: ResultFormatV2, keep: Map<string, RowV2>) => f.rows.filter((r) => !r.hidden && keep.has(rowKey(r))).map(rowKey);
  if (order(from, b).join("|") !== order(to, a).join("|")) out.push("reorders the lines");

  if (from.compare.join("|") !== to.compare.join("|")) out.push(`compares with ${lower(list(to.compare.map((c) => COMPARE_NAMES[c])))}`);
  if (from.compareShows !== to.compareShows) out.push(to.compareShows === "changeOnly" ? "columns show change only" : "columns show figures and changes");

  const mixA = new Map(from.mix.map((m) => [m.total + "|" + (m.group ?? m.parts.join(",")), m]));
  const mixB = new Map(to.mix.map((m) => [m.total + "|" + (m.group ?? m.parts.join(",")), m]));
  const mixAdd = [...mixB].filter(([k]) => !mixA.has(k)).map(([, m]) => m.title);
  const mixDrop = [...mixA].filter(([k]) => !mixB.has(k)).map(([, m]) => m.title);
  if (mixAdd.length || mixDrop.length) out.push(`mix: ${[mixAdd.length ? `adds ${list(mixAdd)}` : "", mixDrop.length ? `drops ${list(mixDrop)}` : ""].filter(Boolean).join(", ")}`);

  const metA = new Set(from.metrics.map((m) => m.id));
  const metB = new Set(to.metrics.map((m) => m.id));
  const metAdd = to.metrics.filter((m) => !metA.has(m.id)).map((m) => m.label);
  const metDrop = from.metrics.filter((m) => !metB.has(m.id)).map((m) => m.label);
  if (metAdd.length || metDrop.length)
    out.push(`metrics: ${[metAdd.length ? `adds ${list(metAdd)}` : "", metDrop.length ? `drops ${list(metDrop)}` : ""].filter(Boolean).join(", ")}`);
  if (from.keyMetrics.join("|") !== to.keyMetrics.join("|") && !metAdd.length && !metDrop.length) out.push("changes the Key metrics strip");

  if (from.images !== to.images) out.push(to.images === "two" ? "Image 2 now always on" : to.images === "one" ? "always one image" : "images by the auto rule");

  const rowLabel = (k: string) => /^(row|margin):/.test(k);
  const otherLabels = new Set([...Object.keys(from.labels), ...Object.keys(to.labels)].filter((k) => !rowLabel(k) && !isQuarterOnlyLabel(k)));
  const reworded = [...otherLabels].filter((k) => (from.labels[k] ?? "") !== (to.labels[k] ?? "")).length;
  const marginLabels = [...new Set([...Object.keys(from.labels), ...Object.keys(to.labels)])].filter((k) => k.startsWith("margin:") && (from.labels[k] ?? "") !== (to.labels[k] ?? "")).length;
  if (reworded + marginLabels) out.push(`rewords ${reworded + marginLabels} ${reworded + marginLabels === 1 ? "label" : "labels"}`);
  if (from.footnote !== to.footnote) out.push("rewords the footnote");
  if (from.lossChange !== to.lossChange) out.push(to.lossChange === "abs" ? "losses change in ₹ Cr" : to.lossChange === "nm" ? "losses change as NM" : "losses change as %");
  if (from.grain !== to.grain) out.push(to.grain === "half" ? "half-yearly results" : "quarterly results");
  return out;
}

/** One line for the version list: "Adds CM3 and its margin; hides Interest". */
export function diffSummary(words: string[], none = "No changes"): string {
  const s = words.join("; ");
  return s ? s[0]?.toUpperCase() + s.slice(1) : none;
}

/** Whether two formats would make the same default (headline and quarter-only words aside). */
export function sameDefault(a: ResultFormatV2, b: ResultFormatV2): boolean {
  return defaultDiff(carryForward(a), carryForward(b)).length === 0;
}
