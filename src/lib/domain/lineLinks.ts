// Business map drill-downs (SPEC §15.18): how stored links become rows of the Numbers tables. Pure and client-safe.
// A parent can have several breakdowns (groups); the default is the workbook's formula, then the labels, then the AI,
// then the one that ties in the most periods; a person's own (MANUAL) comes first. The rest sit under "Other
// breakdowns". A driver shows under the line it drives, with the rate it implies. Unit-tested in
// tests/unit/lineLinks.test.ts.
import { impliedRate, periodMonthsCount, type Series } from "./businessMap";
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
  source: "FORMULA" | "LAYOUT" | "AI" | "MANUAL";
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
}

/** A business unit (AI): its revenue lines, and the drivers of each. */
export interface UnitItem {
  name: string;
  revenue: string[];
}

const RANK: Record<LinkItem["source"], number> = { MANUAL: 0, FORMULA: 1, LAYOUT: 2, AI: 3 };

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

/** Per parent: the default breakdown (MANUAL, FORMULA, LAYOUT, AI, then most tied periods), the others, the drivers. */
export function breakdowns(links: readonly LinkItem[]): Map<string, Breakdown> {
  const out = new Map<string, Breakdown>();
  const groups = groupLinks(links);
  for (const g of groups) {
    const b = out.get(g.parentId) ?? { main: null, others: [], drivers: [] };
    if (g.op === "DRIVER") b.drivers.push(g);
    else b.others.push(g);
    out.set(g.parentId, b);
  }
  for (const b of out.values()) {
    b.others.sort((x, y) => RANK[x.source] - RANK[y.source] || y.verified - x.verified);
    b.main = b.others.shift() ?? null;
    const order: Record<string, number> = { GROSS: 0, VOLUME: 1, BASE: 2, PRICE: 3 };
    b.drivers.sort((x, y) => (order[x.driverKind ?? ""] ?? 9) - (order[y.driverKind ?? ""] ?? 9));
  }
  return out;
}

/** Every line a link touches (parent or child): "All lines from the files" keeps only the others. */
export function linkedIds(links: readonly LinkItem[]): Set<string> {
  return new Set(links.filter((l) => l.op !== "UNLINK").flatMap((l) => [l.parentId, l.childId]));
}

/** Rate row's label: what the revenue is of its driver. */
export function rateLabel(kind: string | null, driver: Pick<StatementLine, "label" | "unit" | "kind">): string {
  if (kind === "GROSS") return "Take rate %";
  const money = driver.unit === "INR_CR";
  if (money) return driver.kind === "STOCK" ? `Yield, % a year of ${driver.label}` : `% of ${driver.label}`;
  return driver.kind === "STOCK" ? `₹ a year per ${driverUnit(driver)}` : `₹ per ${driverUnit(driver)}`;
}
const driverUnit = (d: Pick<StatementLine, "label">) => d.label.replace(/^(no\.?|number) of /i, "").toLowerCase();

/**
 * The rate a driver implies for its revenue at each period shown: money over money as a percentage (a stock's
 * annualised), else rupees per unit (revenue in ₹ Cr × 1e7 over the count). Null where either has no figure, or the
 * driver is itself a price or a percentage.
 */
export function rateCells(revenue: StatementLine, driver: StatementLine, kind: string | null, periods: string[]): Cell[] {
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
  return periods.map((p) => {
    const v = rate[p];
    if (v === undefined) return { value: null, how: null, issue: false };
    return { value: pct ? v : v * 1e7, how, issue: false };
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
): TableRow[] {
  const d = byId.get(g.children[0]?.id ?? "");
  if (!d) return [];
  const rows: TableRow[] = [lineRow(d, `${prefix}drv:${g.groupId}`, depth, parent, cellsOf)];
  const cells = rateCells(revenue, d, g.driverKind, periods);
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

/**
 * Business KPIs, one block per business unit (SPEC §15.18): the unit's name, then its drivers (gross, volume, base,
 * price), then its revenue with the rate each driver implies. Blocks with no figure in range are left out.
 */
export function unitRows(units: readonly UnitItem[], lines: StatementLine[], links: readonly LinkItem[], periods: string[], cellsOf: (l: StatementLine) => Cell[]): TableRow[] {
  const byId = new Map(lines.map((l) => [l.id, l]));
  const bd = breakdowns(links);
  const has = (l: StatementLine) => cellsOf(l).some((c) => c.value !== null);
  const out: TableRow[] = [];
  units.forEach((u, i) => {
    const head = `unit:${i}`;
    const block: TableRow[] = [];
    const revs = u.revenue.map((id) => byId.get(id)).filter((l): l is StatementLine => !!l && has(l));
    const seen = new Set<string>();
    // Drivers first (volume → base → price), each once even when it drives two revenue lines.
    const drivers = revs.flatMap((r) => (bd.get(r.id)?.drivers ?? []).map((g) => ({ r, g })));
    const order: Record<string, number> = { GROSS: 0, VOLUME: 1, BASE: 2, PRICE: 3 };
    drivers.sort((a, b) => (order[a.g.driverKind ?? ""] ?? 9) - (order[b.g.driverKind ?? ""] ?? 9));
    for (const { g } of drivers) {
      const d = byId.get(g.children[0]?.id ?? "");
      if (!d || seen.has(d.id) || !has(d)) continue;
      seen.add(d.id);
      block.push(lineRow(d, `${head}:${d.id}`, 1, head, cellsOf));
    }
    for (const r of revs) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      block.push({ ...lineRow(r, `${head}:${r.id}`, 1, head, cellsOf), key: true });
      for (const g of bd.get(r.id)?.drivers ?? []) {
        const d = byId.get(g.children[0]?.id ?? "");
        if (!d) continue;
        const cells = rateCells(r, d, g.driverKind, periods);
        if (!cells.some((c) => c.value !== null)) continue;
        block.push({
          id: `${head}:${r.id}:rate:${g.groupId}`,
          label: rateLabel(g.driverKind, d),
          unit: d.unit === "INR_CR" ? "PCT" : "INR",
          unitLabel: d.unit === "INR_CR" ? null : "₹ per unit",
          kind: "MARGIN",
          depth: 2,
          key: false,
          children: [],
          parent: null,
          group: r.section,
          cells,
          ttm: null,
          owner: `${head}:${r.id}`,
        });
      }
    }
    if (!block.length) return;
    out.push({
      id: head,
      label: u.name,
      unit: "INR_CR",
      unitLabel: null,
      kind: "FLOW",
      depth: 0,
      key: false,
      children: block.filter((b) => b.kind !== "MARGIN").map((b) => b.id),
      parent: null,
      group: "",
      cells: emptyCells(periods),
      ttm: null,
    });
    out.push(...block);
  });
  return out;
}
