// Business map drill-downs (SPEC §15.18): how stored links become rows of the Numbers tables. Pure and client-safe.
// A parent can have several breakdowns (groups); the default is the workbook's formula, then the labels, then the AI,
// then the one that ties in the most periods; a person's own (MANUAL) comes first. The rest sit under "Other
// breakdowns". A driver shows under the line it drives, with the rate it implies. Unit-tested in
// tests/unit/lineLinks.test.ts.
import { gapOf, impliedRate, periodMonthsCount, type Series } from "./businessMap";
import { figure, type Cell, type StatementLine, type TableRow } from "./statements";

export const LINK_KINDS = ["VOLUME", "BASE", "PRICE", "GROSS"] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

/** A stored link as the page gets it (one per child). */
export interface LinkItem {
  groupId: string;
  parentId: string;
  childId: string;
  op: "SUM" | "RATIO" | "DRIVER" | "UNLINK";
  sign: number;
  source: "FORMULA" | "LAYOUT" | "FIGURES" | "AI" | "MANUAL";
  driverKind: string | null;
  verified: number;
}

export interface LinkGroup {
  groupId: string;
  parentId: string;
  op: "SUM" | "RATIO" | "DRIVER";
  source: LinkItem["source"];
  driverKind: string | null;
  verified: number;
  children: { id: string; sign: number }[];
  /** A sum re-proved on the stored figures (review of 2026-12-04, B6): false when it ties in under 75% of the periods */
  adds?: boolean;
  /** Periods where the parent and every part have a figure, and how many of them tie */
  proof?: { ties: number; shared: number };
}

/** How many periods a sum ties in on the figures stored now (within 2%, as the business map's proof). */
export function sumTies(g: Pick<LinkGroup, "parentId" | "children">, byId: ReadonlyMap<string, { values: Record<string, number> }>): { ties: number; shared: number } {
  const parent = byId.get(g.parentId);
  const kids = g.children.map((c) => ({ sign: c.sign, l: byId.get(c.id) }));
  if (!parent || kids.some((k) => !k.l)) return { ties: 0, shared: 0 };
  let ties = 0;
  let shared = 0;
  for (const [p, v] of Object.entries(parent.values)) {
    const parts = kids.map((k) => k.l?.values[p]);
    if (parts.some((x) => x === undefined)) continue;
    shared++;
    const expected = kids.reduce((s, k, i) => s + k.sign * (parts[i] ?? 0), 0);
    if (gapOf(v, expected) <= SUM_TIE) ties++;
  }
  return { ties, shared };
}
const SUM_TIE = 0.02;
const SUM_KEEP = 0.75;

/** A business unit (AI): its revenue lines, and the drivers of each. */
export interface UnitItem {
  name: string;
  revenue: string[];
  /** What the unit's net revenue is net of ("creator payouts"), set by the team: names its net yield */
  netOf?: string;
}

const RANK: Record<LinkItem["source"], number> = { MANUAL: 0, FORMULA: 1, LAYOUT: 2, FIGURES: 3, AI: 4 };

/** The links as equations, one per group (UNLINK markers left out). */
export function groupLinks(links: readonly LinkItem[]): LinkGroup[] {
  const by = new Map<string, LinkGroup>();
  for (const l of links) {
    if (l.op === "UNLINK") continue;
    const g = by.get(l.groupId) ?? { groupId: l.groupId, parentId: l.parentId, op: l.op, source: l.source, driverKind: l.driverKind, verified: l.verified, children: [] };
    g.children.push({ id: l.childId, sign: l.sign });
    by.set(l.groupId, g);
  }
  return [...by.values()];
}

export interface Breakdown {
  /** The breakdown shown when the parent opens */
  main: LinkGroup | null;
  /** Its other breakdowns, best first */
  others: LinkGroup[];
  drivers: LinkGroup[];
}

/**
 * Per parent: the default breakdown (MANUAL, FORMULA, LAYOUT, AI, then most tied periods), the others, the drivers.
 * With the lines (review of 2026-12-04, B6), every sum is re-proved on the figures stored now: one that ties in under
 * 75% of the periods its lines share (at least 2) is never the default; it stays under Other breakdowns, marked. A
 * person's own breakdown (MANUAL) is the default whatever the figures say.
 */
export function breakdowns(links: readonly LinkItem[], byId?: ReadonlyMap<string, { values: Record<string, number> }>): Map<string, Breakdown> {
  const out = new Map<string, Breakdown>();
  const groups = groupLinks(links);
  for (const g of groups) {
    const b = out.get(g.parentId) ?? { main: null, others: [], drivers: [] };
    if (g.op === "DRIVER") b.drivers.push(g);
    else {
      if (byId && g.op === "SUM") {
        const pr = sumTies(g, byId);
        g.proof = pr;
        g.adds = !(pr.shared >= 2 && pr.ties / pr.shared < SUM_KEEP);
      }
      b.others.push(g);
    }
    out.set(g.parentId, b);
  }
  const fails = (g: LinkGroup) => (g.adds === false && g.source !== "MANUAL" ? 1 : 0);
  for (const b of out.values()) {
    b.others.sort((x, y) => fails(x) - fails(y) || RANK[x.source] - RANK[y.source] || y.verified - x.verified);
    b.main = b.others[0] && !fails(b.others[0]) ? (b.others.shift() ?? null) : null;
    const order: Record<string, number> = { GROSS: 0, VOLUME: 1, BASE: 2, PRICE: 3 };
    b.drivers.sort((x, y) => (order[x.driverKind ?? ""] ?? 9) - (order[y.driverKind ?? ""] ?? 9));
  }
  return out;
}

/** Every line a link touches (parent or child): "All lines from the files" keeps only the others. */
export function linkedIds(links: readonly LinkItem[]): Set<string> {
  return new Set(links.filter((l) => l.op !== "UNLINK").flatMap((l) => [l.parentId, l.childId]));
}

/** What a count's unit label multiplies by: "# (000s)" 1,000, "lakhs" 1,00,000, "Mn" 10,00,000, "crore" 1,00,00,000. */
export function countScale(label: string | null | undefined): number {
  const t = (label ?? "").toLowerCase();
  if (/\b(cr|crores?)\b/.test(t)) return 1e7;
  if (/\b(mn|million|mio|m)\b/.test(t)) return 1e6;
  if (/\blakhs?\b|\blacs?\b|\blac\b/.test(t)) return 1e5;
  if (/000s|'000|\bthousands?\b|\bk\b/.test(t)) return 1e3;
  return 1;
}

/** A count line's scale: its unit label's, else the one its name states ("Active investors (# lakhs)"). */
export const lineCountScale = (l: Pick<StatementLine, "label" | "unitLabel">): number => {
  const own = countScale(l.unitLabel);
  return own !== 1 ? own : countScale(l.label.match(/\(([^)]*)\)\s*$/)?.[1] ?? "");
};

/** Rate row's label: what the revenue is of its driver. */
export function rateLabel(kind: string | null, driver: Pick<StatementLine, "label" | "unit" | "kind">): string {
  if (kind === "GROSS") return "Take rate %";
  const money = driver.unit === "INR_CR";
  if (money) return driver.kind === "STOCK" ? `Yield, % a year of ${driver.label}` : `% of ${driver.label}`;
  return driver.kind === "STOCK" ? `₹ a year per ${driverUnit(driver)}` : `₹ per ${driverUnit(driver)}`;
}
const driverUnit = (d: Pick<StatementLine, "label">) =>
  d.label
    .replace(/\s*\([^)]*\)\s*$/, "")
    .replace(/^(no\.?|number) of /i, "")
    .toLowerCase();

/**
 * The sane range of an implied rate (2026-12-03), or null for none: a yield on a balance (assets, AUM, loan book)
 * 0–30% a year; a take rate, or revenue as a share of a flow of money, 0–100%; rupees per unit above zero.
 */
export function rateBand(kind: string | null, driver: Pick<StatementLine, "unit" | "kind">): { lo: number; hi: number; text: string } {
  if (kind === "GROSS") return { lo: 0, hi: 100, text: "0–100%" };
  if (driver.unit === "INR_CR") return driver.kind === "STOCK" ? { lo: 0, hi: 30, text: "0–30% a year" } : { lo: 0, hi: 100, text: "0–100%" };
  return { lo: 0, hi: Infinity, text: "above zero" };
}

/**
 * The rate a driver implies for its revenue at each period shown: money over money as a percentage (a stock's
 * annualised), else rupees per unit: revenue in ₹ Cr × 1e7 over the count, a count kept in thousands, lakhs or millions
 * scaled back first (2026-12-03: 8.63 lakh orders had made revenue per order ₹35 lakh). Null where either has no figure,
 * or the driver is itself a price or a percentage. A rate is not shown ("–", with the reason on hover) where the
 * revenue or the driver has an open data issue in that period, or where it falls outside its sane range.
 */
export function rateCells(revenue: StatementLine, driver: StatementLine, kind: string | null, periods: string[], issues: ReadonlySet<string> = new Set()): Cell[] {
  const none = periods.map(() => ({ value: null, how: null, issue: false }));
  if (kind === "PRICE" || driver.unit === "PCT" || driver.kind === "RATIO") return none;
  const rev: Series = {};
  const base: Series = {};
  for (const p of periods) {
    const r = figure(revenue, p)?.value;
    const b = figure(driver, p)?.value;
    if (r != null) rev[p] = r;
    if (b != null) base[p] = b;
  }
  const pct = driver.unit === "INR_CR";
  const stock = driver.kind === "STOCK";
  const rate = impliedRate(rev, base, { stock, pct });
  const how = `${revenue.label} over ${driver.label}${stock && periods.some((p) => periodMonthsCount(p) !== 12) ? ", a year's worth" : ""}`;
  const band = rateBand(kind, driver);
  const scale = pct ? 1 : 1e7 / lineCountScale(driver);
  return periods.map((p) => {
    const raw = rate[p];
    if (raw === undefined) return { value: null, how: null, issue: false };
    const flagged = [revenue, driver].find((l) => issues.has(`${l.id}|${p}`));
    if (flagged) return { value: null, how: `Not shown: ${flagged.label} has an open data issue in this period`, issue: false };
    const v = raw * scale;
    if (!(v > band.lo && v <= band.hi))
      return { value: null, how: `Not shown: it works out to ${pct ? `${v.toFixed(0)}%` : `₹${Math.round(v).toLocaleString("en-IN")}`}, outside ${band.text}. One of the two figures is likely off`, issue: false };
    return { value: v, how, issue: false };
  });
}

const emptyCells = (periods: string[]): Cell[] => periods.map(() => ({ value: null, how: null, issue: false }));

/** A line as a table row under an id of the caller's (a line can show in more than one block). */
function lineRow(l: StatementLine, id: string, depth: number, parent: string | null, cellsOf: (l: StatementLine) => Cell[]): TableRow {
  return { id, line: l.id, label: l.label, unit: l.unit, unitLabel: l.unitLabel, kind: l.kind, depth, key: false, children: [], parent, group: l.section, cells: cellsOf(l), ttm: null };
}

/** A driver's two rows under its revenue: the driver line and the rate it implies. */
export function driverRows(
  revenue: StatementLine,
  g: LinkGroup,
  byId: ReadonlyMap<string, StatementLine>,
  periods: string[],
  prefix: string,
  depth: number,
  parent: string | null,
  cellsOf: (l: StatementLine) => Cell[],
  issues: ReadonlySet<string> = new Set(),
): TableRow[] {
  const d = byId.get(g.children[0]?.id ?? "");
  if (!d) return [];
  const rows: TableRow[] = [lineRow(d, `${prefix}drv:${g.groupId}`, depth, parent, cellsOf)];
  const cells = rateCells(revenue, d, g.driverKind, periods, issues);
  if (cells.some((c) => c.value !== null))
    rows.push({
      id: `${prefix}rate:${g.groupId}`,
      label: rateLabel(g.driverKind, d),
      unit: d.unit === "INR_CR" ? "PCT" : "INR",
      unitLabel: d.unit === "INR_CR" ? null : "₹ per unit",
      kind: "MARGIN",
      depth,
      key: false,
      children: [],
      parent: null,
      group: d.section,
      cells,
      ttm: null,
      owner: `${prefix}drv:${g.groupId}`,
    });
  return rows;
}

/** A line's name without its unit in brackets: "Orders (# lakhs)" → "Orders". */
const bare = (label: string) => label.replace(/\s*\([^)]*\)\s*$/, "").trim() || label;

/**
 * What drives a line, as a short tag beside it (SPEC §15.18, 2026-12-04): "= Orders × AOV" when a volume and a price
 * both drive it, else "Driven by Orders, Active users". The drivers never open under the line's +: that shows the
 * breakup only. Null when nothing drives it.
 */
export function driverTag(drivers: readonly LinkGroup[], byId: ReadonlyMap<string, Pick<StatementLine, "label">>): string | null {
  const named = drivers.map((g) => ({ kind: g.driverKind, label: byId.get(g.children[0]?.id ?? "")?.label })).filter((x): x is { kind: string | null; label: string } => !!x.label);
  if (!named.length) return null;
  const vol = named.find((x) => x.kind === "VOLUME") ?? named.find((x) => x.kind === "BASE");
  const price = named.find((x) => x.kind === "PRICE");
  if (vol && price) return `= ${bare(vol.label)} × ${bare(price.label)}`;
  const names = [...new Set(named.map((x) => bare(x.label)))];
  return `Driven by ${names.slice(0, 3).join(", ")}${names.length > 3 ? ` and ${names.length - 3} more` : ""}`;
}

/** CM1, CM2 and other contribution margins: P&L subtotals, never a business KPI (2026-12-03). */
export const isContribution = (label: string) => /\b(cm\s*\d|contribution\s+(margin|profit))\b/i.test(label);
const isGross = (label: string) => /\bgross\b/i.test(label);
const otherBasis = (label: string) => /\bcash\s*-?\s*flow\b/i.test(label);
/** "Tickertape (Tools)" → "Tickertape" */
const shortUnit = (name: string) => name.replace(/\s*\([^)]*\)/g, "").trim() || name;
const GENERIC = /^(total |net |gross )?(revenues?|income|sales)$/i;

/**
 * A unit's revenue row named for its unit when the files' name says nothing of it (2026-12-03): "Total Revenues" in
 * the credit block is "Secured Credit revenue"; "Tools" in "Tickertape (Tools)" is "Tickertape revenue".
 */
export function unitRevenueLabel(label: string, unit: string): string {
  const bare = label.replace(/\s*[[(].*$/, "").trim();
  if (GENERIC.test(bare) || unit.toLowerCase().includes(bare.toLowerCase())) return `${shortUnit(unit)} revenue`;
  // "Credit Revenue" in the credit block: the files' name, in sentence case.
  const named = /^(.+?)\s+revenues?$/i.exec(label);
  if (named?.[1] && unit.toLowerCase().includes(named[1].toLowerCase())) return `${named[1]} revenue`;
  return label;
}

const rateRow = (id: string, revenue: StatementLine, kind: string | null, d: StatementLine, cells: Cell[], depth: number, parent: string | null, owner: string, pinned: boolean): TableRow => ({
  id,
  label: rateLabel(kind, d),
  unit: d.unit === "INR_CR" ? "PCT" : "INR",
  unitLabel: d.unit === "INR_CR" ? null : "₹ per unit",
  kind: "MARGIN",
  depth,
  key: false,
  children: [],
  parent,
  group: revenue.section,
  cells,
  ttm: null,
  owner,
  pinned,
});

/**
 * Business KPIs, one block per business unit (SPEC §15.18, layout of 2026-12-03). On view: the unit's volume, its base
 * (assets, book, AUM: a balance of money first), its revenue and one rate it implies (yield on the base, else per unit of
 * volume). Everything else (its other revenue lines, drivers and rates) opens under the unit's +. A row with no figure in
 * the periods on view is left out, and so is a block with none. CM1 and CM2 never show here.
 */
export function unitRows(
  units: readonly UnitItem[],
  lines: StatementLine[],
  links: readonly LinkItem[],
  periods: string[],
  cellsOf: (l: StatementLine) => Cell[],
  issues: ReadonlySet<string> = new Set(),
): TableRow[] {
  const byId = new Map(lines.map((l) => [l.id, l]));
  const bd = breakdowns(links, byId);
  const has = (l: StatementLine) => cellsOf(l).some((c) => c.value !== null);
  const at = (l: StatementLine, p: string | undefined) => (p ? (figure(l, p)?.value ?? null) : null);
  const count = (l: StatementLine) => periods.filter((p) => figure(l, p) !== null).length;
  const out: TableRow[] = [];
  units.forEach((u, i) => {
    const head = `unit:${i}`;
    const revs = [...new Set(u.revenue)].map((id) => byId.get(id)).filter((l): l is StatementLine => !!l && has(l) && !isContribution(l.label));
    if (!revs.length) return;
    const last = [...periods].reverse().find((p) => revs.some((r) => figure(r, p) !== null));
    // The unit's revenue: a figure in the latest period, not a gross or cash-flow basis, most periods, then the largest.
    const ranked = [...revs].sort(
      (a, b) =>
        Number(at(a, last) === null) - Number(at(b, last) === null) ||
        Number(isGross(a.label)) - Number(isGross(b.label)) ||
        Number(otherBasis(a.label)) - Number(otherBasis(b.label)) ||
        count(b) - count(a) ||
        Math.abs(at(b, last) ?? 0) - Math.abs(at(a, last) ?? 0),
    );
    const main = ranked[0] as StatementLine;
    const drivers = revs.flatMap((r) => (bd.get(r.id)?.drivers ?? []).map((g) => ({ r, g, d: byId.get(g.children[0]?.id ?? "") }))).filter((x): x is { r: StatementLine; g: LinkGroup; d: StatementLine } => !!x.d && has(x.d) && !isContribution(x.d.label));
    // The unit's volume and base: the main revenue's own, a balance of money first (for the base), one with a figure in
    // the latest period, the largest there (the whole loan book, not the part one channel enabled), most periods.
    const pick = (kind: string, prefer: (d: StatementLine) => number) =>
      drivers
        .filter((x) => x.g.driverKind === kind)
        .sort(
          (a, b) =>
            Number(a.r.id !== main.id) - Number(b.r.id !== main.id) ||
            prefer(a.d) - prefer(b.d) ||
            Number(at(a.d, last) === null) - Number(at(b.d, last) === null) ||
            (a.d.unit === b.d.unit ? Math.abs(at(b.d, last) ?? 0) * lineCountScale(b.d) - Math.abs(at(a.d, last) ?? 0) * lineCountScale(a.d) : 0) ||
            count(b.d) - count(a.d),
        )[0];
    const base = pick("BASE", (d) => (d.unit === "INR_CR" && d.kind === "STOCK" ? 0 : 1));
    const volume = pick("VOLUME", () => 0);
    const block: TableRow[] = [];
    const shown = new Set<string>();
    const pin = (l: StatementLine, key = false, label = l.label) => {
      block.push({ ...lineRow(l, `${head}:${l.id}`, 1, head, cellsOf), label, key, pinned: true });
      shown.add(l.id);
    };
    if (volume) pin(volume.d);
    if (base && base.d.id !== volume?.d.id) pin(base.d);
    const mainId = `${head}:${main.id}`;
    pin(main, true, unitRevenueLabel(main.label, u.name));
    // The unit's revenue as a tree (2026-12-04): its + opens to its breakup (by segment), its drivers a tag beside it.
    const mainRow = block[block.length - 1] as TableRow;
    const tag = driverTag(bd.get(main.id)?.drivers ?? [], byId);
    if (tag) mainRow.tag = tag;
    const split = bd.get(main.id)?.main;
    const segs: TableRow[] = [];
    if (split?.op === "SUM")
      for (const c of split.children) {
        const s = byId.get(c.id);
        if (!s || s.id === main.id || !has(s) || shown.has(s.id)) continue;
        shown.add(s.id);
        const row = lineRow(s, `${mainId}:seg:${s.id}`, 2, mainId, cellsOf);
        const st = driverTag(bd.get(s.id)?.drivers ?? [], byId);
        segs.push({ ...row, label: `${c.sign < 0 ? "Less: " : ""}${s.label}`, ...(st ? { tag: st } : {}) });
      }
    mainRow.children = segs.map((r) => r.id);
    block.push(...segs);
    // One rate on view: the revenue's yield on the base, else per unit of volume. A rate shows once per revenue and
    // driver, however many link groups reach it (the workbook's and the team's).
    const rated = new Set<string>();
    for (const x of [base, volume]) {
      if (!x) continue;
      const cells = rateCells(main, x.d, x.g.driverKind, periods, issues);
      if (!cells.some((c) => c.value !== null)) continue;
      const row = rateRow(`${mainId}:rate`, main, x.g.driverKind, x.d, cells, 2, null, mainId, true);
      rated.add(`${main.id}|${x.d.id}`);
      // A yield on the base with a gross revenue beside the (net) main one: both on view, named so (2026-12-03).
      const gross = x === base && x.d.unit === "INR_CR" && x.d.kind === "STOCK" ? ranked.find((l) => l.id !== main.id && isGross(l.label) && !otherBasis(l.label)) : undefined;
      const grossCells = gross ? rateCells(gross, x.d, x.g.driverKind, periods, issues) : [];
      if (gross && grossCells.some((c) => c.value !== null)) {
        block.push({ ...row, label: `Net yield${u.netOf ? ` (after ${u.netOf})` : ""}` });
        block.push({ ...rateRow(`${mainId}:rate:gross`, gross, x.g.driverKind, x.d, grossCells, 2, null, mainId, true), label: "Gross yield" });
        rated.add(`${gross.id}|${x.d.id}`);
      } else block.push(row);
      break;
    }
    // Under the +: the other revenue lines, each after its drivers, and every other rate.
    const extra: TableRow[] = [];
    for (const r of [main, ...ranked.slice(1)]) {
      for (const x of drivers.filter((y) => y.r.id === r.id)) {
        if (shown.has(x.d.id)) continue;
        shown.add(x.d.id);
        extra.push(lineRow(x.d, `${head}:${x.d.id}`, 1, head, cellsOf));
      }
      const rowId = `${head}:${r.id}`;
      if (!shown.has(r.id)) {
        shown.add(r.id);
        extra.push(lineRow(r, rowId, 1, head, cellsOf));
      }
      for (const x of drivers.filter((y) => y.r.id === r.id)) {
        if (rated.has(`${r.id}|${x.d.id}`)) continue;
        rated.add(`${r.id}|${x.d.id}`);
        const cells = rateCells(r, x.d, x.g.driverKind, periods, issues);
        if (cells.some((c) => c.value !== null)) extra.push(rateRow(`${rowId}:rate:${x.g.groupId}`, r, x.g.driverKind, x.d, cells, 2, head, rowId, false));
      }
    }
    out.push({
      id: head,
      label: u.name,
      unit: "INR_CR",
      unitLabel: null,
      kind: "FLOW",
      depth: 0,
      key: false,
      children: extra.map((b) => b.id),
      parent: null,
      group: "",
      cells: emptyCells(periods),
      ttm: null,
    });
    out.push(...block, ...extra);
  });
  return out;
}
