// Portfolio maths (SPEC §15): amount invested per company (total and by fund) and the Invested-tab summary.
// Amounts in ₹ Cr. Pure: unit-tested in tests/unit/portfolio.test.ts.

/** "Other" = money not from either fund (e.g. a direct investment). */
export const FUNDS = ["Hedgehogs", "Sambhav", "Other"] as const;
export type Fund = (typeof FUNDS)[number];
export const INSTRUMENTS = ["Equity", "CCPS", "CCD", "Convertible note", "Other"] as const;
/** SPEC §15.1 (decided 2026-12-04): a primary buys new shares from the company; a secondary buys existing shares. */
export const ROUND_TYPES = ["PRIMARY", "SECONDARY"] as const;
export type RoundType = (typeof ROUND_TYPES)[number];
export const ROUND_TYPE_LABEL: Record<RoundType, string> = { PRIMARY: "Primary", SECONDARY: "Secondary" };

export interface RoundLite {
  date: string; // YYYY-MM-DD
  amount: number;
  fund: Fund | null;
  /** Older callers may leave these out: the round then counts as a primary whose type isn't confirmed. */
  type?: RoundType;
  typeChecked?: boolean;
}

/** Per-fund amounts; `unset` = rounds entered before funds existed. */
export type FundSplit = Record<Fund | "unset", number>;

/** Money in by type, and by type per fund (the fund view's Primary / Secondary split). */
export type TypeSplit = { PRIMARY: number; SECONDARY: number };
export type TypeByFund = Record<Fund | "unset", TypeSplit>;

/** What the Invested table shows for one company. */
export interface Holding {
  /** Total invested across rounds, or null with no rounds. */
  invested: number | null;
  byFund: FundSplit;
  /** Primaries and secondaries count alike in the totals; this splits them (SPEC §15.1). */
  byType: TypeSplit;
  typeByFund: TypeByFund;
  rounds: number;
  /** Rounds whose type no person or fill has confirmed yet ("N rounds to confirm"). */
  unconfirmed: number;
  unconfirmedByFund: Record<Fund | "unset", number>;
  firstDate: string | null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const emptySplit = (): FundSplit => ({ Hedgehogs: 0, Sambhav: 0, Other: 0, unset: 0 });
const emptyType = (): TypeSplit => ({ PRIMARY: 0, SECONDARY: 0 });
export const emptyTypeByFund = (): TypeByFund => ({ Hedgehogs: emptyType(), Sambhav: emptyType(), Other: emptyType(), unset: emptyType() });

export function holdingOf(rounds: RoundLite[]): Holding {
  const byFund = emptySplit();
  const byType = emptyType();
  const typeByFund = emptyTypeByFund();
  const unconfirmedByFund = emptySplit();
  for (const r of rounds) {
    const k = r.fund ?? "unset";
    const t = r.type ?? "PRIMARY";
    byFund[k] = r2(byFund[k] + r.amount);
    byType[t] = r2(byType[t] + r.amount);
    typeByFund[k][t] = r2(typeByFund[k][t] + r.amount);
    if (!r.typeChecked) unconfirmedByFund[k]++;
  }
  return {
    invested: rounds.length ? r2(rounds.reduce((a, r) => a + r.amount, 0)) : null,
    byFund,
    byType,
    typeByFund,
    rounds: rounds.length,
    unconfirmed: rounds.filter((r) => !r.typeChecked).length,
    unconfirmedByFund,
    firstDate: rounds.length ? rounds.map((r) => r.date).sort()[0] : null,
  };
}

// ─── Primary and secondary rounds (SPEC §15.1) ───────────────────────────────

/** The figures of one round that the checks need. Amounts in ₹ Cr, stake in %. */
export interface RoundFigures {
  type: RoundType;
  amount: number | null;
  preMoney: number | null;
  postMoney: number | null;
  roundSize: number | null;
  valuation: number | null;
  stakePct: number | null;
}
export interface RoundCheck {
  /** Post-money worked out as pre-money + round size (primaries), or null. */
  autoPostMoney: number | null;
  /** The post-money the round counts with: the one entered, else the worked-out one (primaries). */
  postMoney: number | null;
  /** Amount ÷ post-money (primary) or ÷ valuation (secondary), in %. */
  impliedStake: number | null;
  /** Shown, never blocking. */
  warnings: string[];
  /** Blocking: the round can't be saved like this. */
  problems: string[];
}

/** Post-money may differ from pre-money + round size by up to 1% before a warning. */
export const POST_MONEY_TOLERANCE = 0.01;
/** An entered stake may differ from the implied one by up to 0.5 percentage points before a warning. */
export const STAKE_TOLERANCE_PTS = 0.5;

const r4p = (n: number) => Math.round(n * 10000) / 10000;
const pos = (n: number | null): n is number => n !== null && n > 0;

export function checkRound(r: RoundFigures): RoundCheck {
  const warnings: string[] = [];
  const problems: string[] = [];
  const figures: [string, number | null][] = [
    ["Amount", r.amount],
    ["Pre-money", r.preMoney],
    ["Post-money", r.postMoney],
    ["Round size", r.roundSize],
    ["Valuation", r.valuation],
    ["Stake", r.stakePct],
  ];
  for (const [k, v] of figures) if (v !== null && (!Number.isFinite(v) || v < 0)) problems.push(`${k} must be a number of 0 or more.`);
  let autoPostMoney: number | null = null;
  let post: number | null = null;
  let base: number | null;
  if (r.type === "SECONDARY") {
    if (r.preMoney !== null || r.postMoney !== null || r.roundSize !== null) problems.push("A secondary has no pre-money, post-money or round size: enter its valuation only.");
    if (!pos(r.valuation)) problems.push("Enter the valuation the shares changed hands at.");
    base = pos(r.valuation) ? r.valuation : null;
  } else {
    if (r.valuation !== null) problems.push("Valuation is for secondaries only: a primary uses pre-money and post-money.");
    autoPostMoney = pos(r.preMoney) && pos(r.roundSize) ? r2(r.preMoney + r.roundSize) : null;
    post = pos(r.postMoney) ? r.postMoney : autoPostMoney;
    if (pos(r.postMoney) && autoPostMoney !== null && Math.abs(r.postMoney - autoPostMoney) > autoPostMoney * POST_MONEY_TOLERANCE)
      warnings.push(`Post-money differs from pre-money + round size (${autoPostMoney}) by more than 1%.`);
    base = post;
  }
  const impliedStake = pos(r.amount) && base !== null ? r4p((r.amount / base) * 100) : null;
  if (impliedStake !== null && r.stakePct !== null && Math.abs(r.stakePct - impliedStake) > STAKE_TOLERANCE_PTS)
    warnings.push(`Stake differs from the implied ${impliedStake}% by more than 0.5 points.`);
  return { autoPostMoney, postMoney: post, impliedStake, warnings, problems };
}

/**
 * A company's latest valuation (SPEC §15.1): the post-money of its latest primary, or the valuation of its latest
 * secondary if that is newer. Rounds without the figure are skipped. Null when no round has one.
 */
export function latestValuation(rounds: (RoundFigures & { date: string })[]): { value: number; date: string; type: RoundType } | null {
  let best: { value: number; date: string; type: RoundType } | null = null;
  for (const r of rounds) {
    const value = r.type === "SECONDARY" ? (pos(r.valuation) ? r.valuation : null) : checkRound(r).postMoney;
    if (value === null) continue;
    if (!best || r.date > best.date || (r.date === best.date && r.type === "SECONDARY")) best = { value, date: r.date, type: r.type };
  }
  return best;
}

/** Stake bought for `amount` at `preMoney` (primary round): amount ÷ post-money. */
export function suggestedStake(amount: number | null, preMoney: number | null): number | null {
  if (!amount || !preMoney || amount <= 0 || preMoney <= 0) return null;
  return Math.round((amount / (preMoney + amount)) * 100 * 10000) / 10000;
}

/** The non-zero parts of a split, in a fixed order: [["Hedgehogs", 10], ["Sambhav", 5]]. */
export function splitParts(s: FundSplit): [Fund | "unset", number][] {
  return ([...FUNDS, "unset"] as const).filter((k) => s[k] > 0).map((k) => [k, s[k]]);
}

/** Indian financial year label for a date: 2025-04-01 → "FY26". */
export function fyOf(iso: string): string {
  const [y, m] = iso.split("-").map(Number);
  return "FY" + String((m >= 4 ? y + 1 : y) % 100).padStart(2, "0");
}

export interface PortfolioSummary {
  companies: number;
  invested: number;
  byFund: FundSplit;
  byType: TypeSplit;
  /** Rounds still to confirm, across the companies given */
  unconfirmed: number;
  bySector: { name: string; invested: number; companies: number }[];
  byYear: { fy: string; invested: number; companies: number }[];
}

export function portfolioSummary(rows: { sector: string | null; holding: Holding | null }[]): PortfolioSummary {
  let invested = 0;
  let unconfirmed = 0;
  const byFund = emptySplit();
  const byType = emptyType();
  const sector = new Map<string, { invested: number; companies: number }>();
  const year = new Map<string, { invested: number; companies: number }>();
  for (const r of rows) {
    const h = r.holding;
    const inv = h?.invested ?? 0;
    invested += inv;
    if (h) for (const k of [...FUNDS, "unset"] as const) byFund[k] = r2(byFund[k] + h.byFund[k]);
    if (h) for (const t of ROUND_TYPES) byType[t] = r2(byType[t] + (h.byType?.[t] ?? 0));
    unconfirmed += h?.unconfirmed ?? 0;
    const name = r.sector || "No sector";
    const s = sector.get(name) ?? { invested: 0, companies: 0 };
    s.invested += inv;
    s.companies++;
    sector.set(name, s);
    if (h?.firstDate) {
      const fy = fyOf(h.firstDate);
      const y = year.get(fy) ?? { invested: 0, companies: 0 };
      y.invested += inv;
      y.companies++;
      year.set(fy, y);
    }
  }
  return {
    companies: rows.length,
    invested: r2(invested),
    byFund,
    byType,
    unconfirmed,
    bySector: [...sector].map(([name, v]) => ({ name, invested: r2(v.invested), companies: v.companies })).sort((a, b) => b.invested - a.invested),
    byYear: [...year].map(([fy, v]) => ({ fy, invested: r2(v.invested), companies: v.companies })).sort((a, b) => a.fy.localeCompare(b.fy)),
  };
}

// ─── Allocation pie (SPEC §15.1) ─────────────────────────────────────────────

export type FundFilter = Fund | "all";

/** One pie slice. `members` = what an "Other" slice folds together. */
export interface Slice {
  key: string;
  label: string;
  value: number;
  companies: number;
  members?: string[];
}

export const OTHER_KEY = "__other";
const amountFor = (h: Holding | null, fund: FundFilter) => (h ? (fund === "all" ? (h.invested ?? 0) : h.byFund[fund]) : 0);
const bySize = (a: Slice, b: Slice) => b.value - a.value || a.label.localeCompare(b.label);

/** Amount invested per sector (largest first), optionally only the given sectors. Zero slices are dropped. */
export function sectorSlices(
  rows: { sector: string | null; holding: Holding | null }[],
  fund: FundFilter,
  only?: string[],
): Slice[] {
  const m = new Map<string, Slice>();
  for (const r of rows) {
    const v = amountFor(r.holding, fund);
    if (v <= 0) continue;
    const name = r.sector || "No sector";
    if (only && !only.includes(name)) continue;
    const s = m.get(name) ?? { key: name, label: name, value: 0, companies: 0 };
    s.value = r2(s.value + v);
    s.companies++;
    m.set(name, s);
  }
  return [...m.values()].sort(bySize);
}

/** Amount invested per company in one sector (largest first). */
export function companySlices(
  rows: { id: string; name: string; sector: string | null; holding: Holding | null }[],
  sector: string,
  fund: FundFilter,
): Slice[] {
  return rows
    .filter((r) => (r.sector || "No sector") === sector)
    .map((r) => ({ key: r.id, label: r.name, value: r2(amountFor(r.holding, fund)), companies: 1 }))
    .filter((s) => s.value > 0)
    .sort(bySize);
}

/** At most `max` slices: the largest `max - 1` plus one "Other" slice holding the rest (pies stay readable). */
export function foldSlices(slices: Slice[], max = 8): Slice[] {
  if (slices.length <= max) return slices;
  const keep = slices.slice(0, max - 1);
  const rest = slices.slice(max - 1);
  return [
    ...keep,
    {
      key: OTHER_KEY,
      label: `Other (${rest.length})`,
      value: r2(rest.reduce((a, s) => a + s.value, 0)),
      companies: rest.reduce((a, s) => a + s.companies, 0),
      members: rest.map((s) => s.key),
    },
  ];
}

/** Amount invested by Indian FY of each company's first investment (oldest first). */
export function yearSlices(rows: { holding: Holding | null }[], fund: FundFilter): Slice[] {
  const m = new Map<string, Slice>();
  for (const r of rows) {
    const v = amountFor(r.holding, fund);
    if (v <= 0 || !r.holding?.firstDate) continue;
    const fy = fyOf(r.holding.firstDate);
    const s = m.get(fy) ?? { key: fy, label: fy, value: 0, companies: 0 };
    s.value = r2(s.value + v);
    s.companies++;
    m.set(fy, s);
  }
  return [...m.values()].sort((a, b) => a.key.localeCompare(b.key));
}

/** Companies first invested in one FY (largest first). */
export function companiesInYear(rows: { id: string; name: string; holding: Holding | null }[], fy: string, fund: FundFilter): Slice[] {
  return rows
    .filter((r) => r.holding?.firstDate && fyOf(r.holding.firstDate) === fy)
    .map((r) => ({ key: r.id, label: r.name, value: r2(amountFor(r.holding, fund)), companies: 1 }))
    .filter((s) => s.value > 0)
    .sort(bySize);
}
