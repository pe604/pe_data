// Power-of-ten slips and lines kept twice (SPEC §15.18, decisions of 2026-12-03). Pure: no React, Prisma or AI.
// Unit-tested in tests/unit/scaleRepair.test.ts.
//
// Two files giving one figure ten, a hundred or a thousand times apart is a unit read wrongly, not a restatement. The
// figure that ties with its parts or its formula is shown, whatever the source rules say; the other reading stays in
// the history. Where no equation decides, a count shows the one its own other periods agree with; a money figure is left
// to a person, except where the team checked the larger-reading rule against the workbook (smallcase, 2026-12-03: the
// reader's old ₹10,000 Cr cap had cut its rows by ten). A line whose shown figure has
// no other reading is converted when its equation ties only that way, and so is the rest of the same file's row.
import { SPLIT_AT } from "./figures";
import { lineCountScale } from "./lineLinks";
import type { LineKind, LineUnit } from "./misHistory";

export const TEN_FACTORS = [10, 100, 1000, 0.1, 0.01, 0.001] as const;

/** a ≈ b × f for a power of ten f (within `tol`, 2% by default), or null. */
export function tenFactor(a: number, b: number, tol = 0.02): number | null {
  if (!a || !b || Math.sign(a) !== Math.sign(b)) return null;
  for (const f of TEN_FACTORS) if (Math.abs(a / (b * f) - 1) <= tol) return f;
  return null;
}

/** How many decimals a figure is given to (up to 6). */
export function decimalsOf(x: number): number {
  for (let d = 0; d < 6; d++) if (Math.abs(x * 10 ** d - Math.round(x * 10 ** d)) < 1e-6) return d;
  return 6;
}

/**
 * The same figure: within 2%, within ₹0.05 Cr for money of ₹0.8 Cr or more, or within half a step of the coarser
 * figure's last decimal when one file rounds more than the other (0.52 and 0.5; 0.5629 and 0.6).
 */
export function sameValue(a: number, b: number, unit: string): boolean {
  const big = Math.max(Math.abs(a), Math.abs(b));
  const da = decimalsOf(a);
  const db = decimalsOf(b);
  const coarse = Math.min(da, db);
  const rounding = coarse >= 1 && da !== db ? 0.5 * 10 ** -coarse : 0;
  return Math.abs(a - b) <= Math.max(0.02 * big, unit === "INR_CR" && big >= 0.8 ? 0.05 : 0, rounding) + 1e-9;
}

export interface ScaleLine {
  id: string;
  label: string;
  unit: LineUnit;
  unitLabel: string | null;
  kind: LineKind;
  std: string | null;
  entity: string;
  /** Figures shown */
  values: Record<string, number>;
}

// ─── Lines kept twice ───────────────────────────────────────────────────────

const isGross = (s: string) => /\bgross\b/i.test(s);
const isNet = (s: string) => /\bnet\b/i.test(s);
const isCash = (s: string) => /\bcash\s*-?\s*flow\b/i.test(s);
const isAccrued = (s: string) => /\baccru/i.test(s);

/** A different basis in the names (gross and net, cash flow and accrued): never one line, whatever the figures. */
export function otherBasis(a: string, b: string): boolean {
  return isGross(a) !== isGross(b) || (isGross(a) && isNet(b)) || (isNet(a) && isGross(b)) || isCash(a) !== isCash(b) || (isAccrued(a) && isCash(b)) || (isCash(a) && isAccrued(b));
}

/** More than SPLIT_AT (25%) apart and not a power of ten: two different figures, never one line's. */
const isFar = (x: number, y: number) => !tenFactor(x, y) && Math.abs(x - y) > 0.05 && Math.abs(x - y) > SPLIT_AT * Math.max(Math.abs(x), Math.abs(y));

/**
 * The periods where two lines are more than 25% apart (counts compared in their own units, powers of ten allowed): a
 * join the team asks for is not made while there is one (2026-12-03).
 */
export function farPeriods(a: ScaleLine, b: ScaleLine): string[] {
  const sa = a.unit === "NUM" ? lineCountScale(a) : 1;
  const sb = b.unit === "NUM" ? lineCountScale(b) : 1;
  return Object.entries(a.values)
    .filter(([p, x]) => {
      const y = b.values[p];
      return y !== undefined && !!x && !!y && !sameValue(x * sa, y * sb, a.unit) && isFar(x * sa, y * sb);
    })
    .map(([p]) => p);
}

export interface TwinPair {
  a: string;
  b: string;
  /** Periods both have (non-zero) */
  shared: number;
  /** Periods where they are one figure (in the line's own units) */
  equal: number;
  /** Periods where they are a power of ten apart */
  scaled: number;
}

/**
 * Two lines that are one (2026-12-03): same entity, unit and kind (flows or balances, never ratios), not two standard
 * lines, not a different basis by name, not in one equation, and figures that are the same (counts compared in their
 * own units: lakhs against thousands) or exactly ten, a hundred or a thousand times apart in at least two periods both
 * have, three in four of them at least, none of the rest more than 25% apart (SPLIT_AT, the yardstick that splits a
 * row from a same-named line; 2026-12-03: one far period used to be let through once four agreed, which joined
 * Tickertape's 57k subscriptions to smallcase's 206k). Names may differ. `oneFar` is that old rule, only for the dry
 * run's list of joins it would have made.
 */
export function twinPairs(lines: readonly ScaleLine[], together: (a: string, b: string) => boolean = () => false, o: { oneFar?: boolean } = {}): TwinPair[] {
  const out: TwinPair[] = [];
  const usable = lines.filter((l) => l.kind !== "RATIO" && l.unit !== "PCT");
  for (let i = 0; i < usable.length; i++) {
    for (let j = i + 1; j < usable.length; j++) {
      const a = usable[i] as ScaleLine;
      const b = usable[j] as ScaleLine;
      if (a.entity !== b.entity || a.unit !== b.unit || a.kind !== b.kind) continue;
      if (a.std && b.std) continue;
      if (otherBasis(a.label, b.label) || together(a.id, b.id)) continue;
      const sa = a.unit === "NUM" ? lineCountScale(a) : 1;
      const sb = b.unit === "NUM" ? lineCountScale(b) : 1;
      let shared = 0;
      let equal = 0;
      let scaled = 0;
      let far = 0;
      const factors = new Set<number>();
      const byGrain = new Map<string, { shared: number; matched: number }>();
      for (const [p, x] of Object.entries(a.values)) {
        const y = b.values[p];
        if (y === undefined || !x || !y) continue;
        shared++;
        const g = byGrain.get(grainOfPeriod(p)) ?? { shared: 0, matched: 0 };
        g.shared++;
        byGrain.set(grainOfPeriod(p), g);
        const xa = x * sa;
        const yb = y * sb;
        const f = sameValue(xa, yb, a.unit) ? 1 : tenFactor(xa, yb);
        if (f === 1) equal++;
        else if (f) {
          scaled++;
          factors.add(f);
        } else if (isFar(xa, yb)) far++;
        if (f) g.matched++;
      }
      const matched = equal + scaled;
      // Three in four agree in each grain both have twice or more (months alike can hide quarters that differ).
      const grainsAgree = [...byGrain.values()].every((g) => g.shared < 2 || g.matched >= 0.75 * g.shared);
      // Never equal anywhere: only one factor, in three periods at least (two can be a coincidence).
      const scaledOnly = equal > 0 || (scaled >= 3 && factors.size === 1);
      const farOk = far === 0 || (!!o.oneFar && far === 1 && matched >= 4);
      if (farOk && matched >= 2 && grainsAgree && scaledOnly) out.push({ a: a.id, b: b.id, shared, equal, scaled });
    }
  }
  // A line twin to a total and to one of its parts (smallcase's Secured Credit assets and its Net Loan Book, sourced
  // and in all) is the total's.
  const vals = new Map(lines.map((l) => [l.id, l.values]));
  /** Is c larger than y, over the periods both have? */
  const larger = (c: string, y: string) => {
    const vc = vals.get(c) ?? {};
    const vy = vals.get(y) ?? {};
    const ps = Object.keys(vc).filter((p) => vy[p] !== undefined);
    return ps.reduce((s, p) => s + Math.abs(vc[p] ?? 0), 0) > ps.reduce((s, p) => s + Math.abs(vy[p] ?? 0), 0);
  };
  return out.filter((p) => {
    for (const [x, y] of [
      [p.a, p.b],
      [p.b, p.a],
    ] as const) {
      const rival = out.find((q) => q !== p && (q.a === x || q.b === x) && together(y, q.a === x ? q.b : q.a));
      if (rival && larger(rival.a === x ? rival.b : rival.a, y)) return false;
    }
    return true;
  });
}

// ─── Power-of-ten slips ─────────────────────────────────────────────────────

export interface RepairLine extends ScaleLine {
  /** The file each shown figure came from */
  fileOf: Record<string, string | null>;
  /** Every file's reading, per period (in the line's units) */
  readings: Record<string, { value: number; fileId: string }[]>;
}

export interface SumEq {
  parentId: string;
  children: { id: string; sign: number }[];
}

export type RepairWhy = "EQUATION" | "LARGER" | "SERIES" | "ROW";

export interface Repair {
  lineId: string;
  period: string;
  /** The figure shown before, and the one to show */
  from: number;
  value: number;
  /** The file whose reading it is, or, for a converted figure, the file it was converted from */
  fileId: string | null;
  /** True when the figure is a reading as a file gave it; false when converted */
  reading: boolean;
  why: RepairWhy;
  /** For a conversion: the total of the equation that proved it (a row's rest: the one that proved the row) */
  by?: string;
}

/** A money figure files give a power of ten apart that no rule decided: the options, shown first. */
export interface Asked {
  lineId: string;
  period: string;
  values: number[];
  fileIds: (string | null)[];
}

const grainOfPeriod =(p: string) => (/^\d{4}-\d{2}$/.test(p) ? "M" : /^FY\d{2}-Q\d$/.test(p) ? "Q" : /^FY\d{2}-H\d$/.test(p) ? "H" : /^FY\d{2}$/.test(p) ? "Y" : "X");
/** Allowed only with this many of a line's own periods of the same grain to compare with. */
const NEIGHBOURS = 3;
/** The plausible top of a money figure in ₹ Cr: one lakh crore. */
const MAX_CR = 100_000;

/** The median of a line's other figures of the same grain nearest a period (up to 4), when they agree with each other. */
function neighbourMedian(values: Record<string, number>, period: string): number | null {
  const g = grainOfPeriod(period);
  const ps = Object.keys(values)
    .filter((p) => grainOfPeriod(p) === g && values[p])
    .sort();
  const i = ps.indexOf(period);
  const others = ps
    .map((p, k) => ({ p, d: Math.abs(k - (i >= 0 ? i : ps.length)) }))
    .filter((x) => x.p !== period)
    .sort((x, y) => x.d - y.d)
    .slice(0, 4)
    .map((x) => Math.abs(values[x.p] ?? 0));
  if (others.length < NEIGHBOURS) return null;
  const s = [...others].sort((a, b) => a - b);
  if ((s[s.length - 1] ?? 0) > 4 * (s[0] ?? 0)) return null;
  return s[Math.floor(s.length / 2)] ?? null;
}

/** Fits the line's own other periods: within 2.5 times of their median (or nothing to compare with). */
function fitsSeries(values: Record<string, number>, period: string, v: number): boolean | null {
  const m = neighbourMedian(values, period);
  if (m === null || !m) return null;
  const r = Math.abs(v) / m;
  return r <= 2.5 && r >= 0.4;
}

function ties(eq: SumEq, vals: (id: string) => number | undefined, unit: string): boolean | null {
  const p = vals(eq.parentId);
  if (p === undefined) return null;
  let sum = 0;
  for (const c of eq.children) {
    const v = vals(c.id);
    if (v === undefined) return null;
    sum += c.sign * v;
  }
  if (!p && !sum) return null;
  return sameValue(p, sum, unit);
}

/**
 * The figures to show instead (see the header): readings first, then conversions an equation proves, then the rest of
 * a converted file row. Runs until nothing changes (at most five rounds). Every repair says why.
 */
export function scaleRepairs(
  lines: readonly RepairLine[],
  sums: readonly SumEq[],
  /**
   * larger: false (2026-12-03, every company but smallcase, whose larger readings were checked against its workbook): a
   * money figure no equation decides is not repaired; it is listed in `asked`, for a data issue.
   */
  o: { larger?: boolean; asked?: Asked[] } = {},
): Repair[] {
  const byId = new Map(lines.map((l) => [l.id, l]));
  const cur = new Map(lines.map((l) => [l.id, { ...l.values }]));
  const fileOf = new Map(lines.map((l) => [l.id, { ...l.fileOf }]));
  const done = new Map<string, Repair>(); // line|period → repair
  const cutFile = new Map<string, string | null>(); // line|period → the file whose figure was replaced
  const eqsOf = new Map<string, SumEq[]>();
  for (const e of sums) for (const id of [e.parentId, ...e.children.map((c) => c.id)]) eqsOf.set(id, [...(eqsOf.get(id) ?? []), e]);
  const unitOf = (id: string) => byId.get(id)?.unit ?? "INR_CR";
  const set = (l: RepairLine, p: string, value: number, fileId: string | null, reading: boolean, why: RepairWhy, by?: string) => {
    const vals = cur.get(l.id);
    const before = vals?.[p];
    if (!vals || before === undefined || before === value) return false;
    const first = done.get(`${l.id}|${p}`);
    const fromFile = first ? (cutFile.get(`${l.id}|${p}`) ?? null) : (fileOf.get(l.id)?.[p] ?? null);
    cutFile.set(`${l.id}|${p}`, fromFile);
    done.set(`${l.id}|${p}`, { lineId: l.id, period: p, from: first?.from ?? before, value, fileId, reading, why, ...(by ? { by } : {}) });
    vals[p] = value;
    const files = fileOf.get(l.id);
    if (files && reading) files[p] = fileId;
    return true;
  };
  /**
   * A figure still in doubt: files give it a power of ten apart and no rule has decided yet. An equation with another
   * figure in doubt proves nothing (smallcase's Sep 2026 MIS cut a total and both its parts by ten: they tie wrongly).
   */
  const doubtful = (id: string, p: string) => {
    const v = cur.get(id)?.[p];
    if (v === undefined || done.has(`${id}|${p}`)) return false;
    return (byId.get(id)?.readings[p] ?? []).some((r) => !!r.value && !sameValue(r.value, v, unitOf(id)) && !!tenFactor(r.value, v));
  };
  const members = (e: SumEq) => [e.parentId, ...e.children.map((c) => c.id)];
  /** Does the line tie in every equation it is in at period p with value v (null: no equation has all its figures)? */
  const tiesWith = (l: RepairLine, p: string, v: number): boolean | null => {
    let any: boolean | null = null;
    for (const e of eqsOf.get(l.id) ?? []) {
      if (members(e).some((id) => id !== l.id && doubtful(id, p))) continue;
      const t = ties(e, (id) => (id === l.id ? v : cur.get(id)?.[p]), unitOf(e.parentId));
      if (t === null) continue;
      if (!t) return false;
      any = true;
    }
    return any;
  };

  /**
   * Does v fit the line's figures from other files (a file that cut a whole row agrees with itself, so its own other
   * figures say nothing)? null: too few of them to tell.
   */
  const fitsOthers = (l: RepairLine, p: string, v: number): boolean | null => {
    const own = fileOf.get(l.id)?.[p];
    const files = fileOf.get(l.id) ?? {};
    const vals = Object.fromEntries(Object.entries(cur.get(l.id) ?? {}).filter(([q]) => q === p || !own || files[q] !== own));
    return fitsSeries(vals, p, v);
  };
  /** Another equation of the line already ties with the figure as it is (then no conversion is proven). */
  const tiesElsewhere = (l: RepairLine, p: string, but: SumEq) =>
    (eqsOf.get(l.id) ?? []).some((e) => e !== but && !members(e).some((id) => id !== l.id && doubtful(id, p)) && ties(e, (id) => cur.get(id)?.[p], unitOf(e.parentId)) === true);

  /**
   * An equation proves a conversion only if, in two periods or more and in at least as many as not, it ties as the files
   * give it or with one figure ten, a hundred or a thousand times over (a file that cut a line in every column still
   * ties so). A formula read onto the wrong row (smallcase's Direct Costs = Others) is off by other amounts: no proof.
   */
  const allPeriods = [...new Set(lines.flatMap((l) => Object.keys(l.values)))];
  const reliable = new Set(
    sums.filter((e) => {
      let ok = 0;
      let bad = 0;
      for (const p of allPeriods) {
        const get = (id: string) => byId.get(id)?.values[p];
        const t = ties(e, get, unitOf(e.parentId));
        if (t === null) continue;
        const one = t || members(e).some((id) => TEN_FACTORS.some((f) => ties(e, (x) => (x === id ? (get(x) ?? 0) * f : get(x)), unitOf(e.parentId))));
        if (one) ok++;
        else bad++;
      }
      return ok >= 2 && ok >= bad;
    }),
  );

  for (let round = 0; round < 5; round++) {
    let changed = false;
    // 1. Readings a power of ten apart: the one that ties; else the larger (money) or the series' (counts).
    for (const l of lines) {
      const vals = cur.get(l.id) ?? {};
      for (const [p, rs] of Object.entries(l.readings)) {
        const shown = vals[p];
        if (shown === undefined || done.has(`${l.id}|${p}`)) continue;
        const classes: { value: number; fileId: string }[] = [];
        for (const r of rs) {
          if (!r.value || sameValue(r.value, shown, l.unit)) continue;
          if (!tenFactor(r.value, shown)) continue;
          if (!classes.some((c) => sameValue(c.value, r.value, l.unit))) classes.push(r);
        }
        if (!classes.length) continue;
        const options = [{ value: shown, fileId: fileOf.get(l.id)?.[p] ?? null, shown: true }, ...classes.map((c) => ({ ...c, shown: false }))];
        const tying = options.filter((o) => tiesWith(l, p, o.value) === true);
        let pick: (typeof options)[number] | undefined;
        let why: RepairWhy = "EQUATION";
        if (tying.length === 1) pick = tying[0];
        else if (tying.length === 0) {
          if (l.unit === "INR_CR" && o.larger === false) {
            if (!o.asked?.some((x) => x.lineId === l.id && x.period === p))
              o.asked?.push({ lineId: l.id, period: p, values: options.map((x) => x.value), fileIds: options.map((x) => x.fileId) });
          } else if (l.unit === "INR_CR") {
            why = "LARGER";
            pick = [...options].filter((o) => Math.abs(o.value) <= MAX_CR).sort((a, b) => Math.abs(b.value) - Math.abs(a.value))[0];
          } else {
            why = "SERIES";
            const fit = options.filter((o) => fitsSeries(vals, p, o.value) === true);
            pick = fit.length === 1 ? fit[0] : undefined;
          }
        }
        if (pick && !pick.shown && set(l, p, pick.value, pick.fileId, true, why)) changed = true;
      }
    }
    // 2. No other reading: a figure its equation ties with only ten, a hundred or a thousand times over.
    const proposals = new Map<string, { l: RepairLine; p: string; f: number; e: SumEq }>();
    const periods = new Set(lines.flatMap((l) => Object.keys(cur.get(l.id) ?? {})));
    for (const e of sums) {
      if (!reliable.has(e)) continue;
      for (const p of periods) {
        const get = (id: string) => cur.get(id)?.[p];
        if (ties(e, get, unitOf(e.parentId)) !== false || members(e).some((id) => doubtful(id, p))) continue;
        const found: { id: string; f: number }[] = [];
        for (const id of [e.parentId, ...e.children.map((c) => c.id)]) {
          const v = get(id);
          if (!v) continue;
          // A part too small to matter (under 5% of the total either way) proves nothing: rounding can tie it.
          const total = Math.abs(get(e.parentId) ?? 0);
          const small = (f: number) => id !== e.parentId && Math.abs(v * f - v) < 0.05 * total;
          // Nor a figure the equation takes away (CM1 = revenue − direct costs ties with costs ten times over only by
          // emptying the total: a basis apart, not a slip).
          if (e.children.some((c) => c.id === id && c.sign < 0)) continue;
          for (const f of TEN_FACTORS) if (!small(f) && ties(e, (x) => (x === id ? v * f : get(x)), unitOf(e.parentId))) found.push({ id, f });
        }
        if (found.length !== 1) continue;
        const { id, f } = found[0] as { id: string; f: number };
        const l = byId.get(id);
        if (l && !done.has(`${id}|${p}`)) proposals.set(`${id}|${p}`, { l, p, f, e });
      }
    }
    // A conversion stands unless it misfits the line's figures from other files (a file that cut a whole row agrees with
    // itself), or another equation of the line ties as it is.
    for (const x of proposals.values()) {
      const v = (cur.get(x.l.id)?.[x.p] ?? 0) * x.f;
      if (fitsOthers(x.l, x.p, v) === false || tiesElsewhere(x.l, x.p, x.e)) continue;
      if (set(x.l, x.p, v, fileOf.get(x.l.id)?.[x.p] ?? null, false, "EQUATION", x.e.parentId)) changed = true;
    }
    // 3. The rest of a row found wrong: a file that read a line ten times off did so in every column of that row.
    const rows = new Map<string, { l: RepairLine; fileId: string; f: number; by?: string }>();
    for (const [k, r] of done) {
      const file = cutFile.get(k);
      const l = byId.get(r.lineId);
      const f = tenFactor(r.value, r.from);
      if (!l || !f || !file) continue;
      rows.set(`${l.id}|${file}|${f}`, { l, fileId: file, f, by: r.by });
    }
    for (const { l, fileId, f, by } of rows.values()) {
      // Never when the same file's row is also found right elsewhere (two factors for one row: nothing proven).
      if ([...rows.values()].some((x) => x.l.id === l.id && x.fileId === fileId && x.f !== f)) continue;
      for (const [p, v] of Object.entries(cur.get(l.id) ?? {})) {
        if (done.has(`${l.id}|${p}`) || fileOf.get(l.id)?.[p] !== fileId || !v) continue;
        // Never against an equation that ties as it is.
        if (tiesWith(l, p, v) === true) continue;
        // Nor against the line's figures from other files.
        if (fitsOthers(l, p, v * f) === false) continue;
        if (set(l, p, v * f, fileId, false, "ROW", by)) changed = true;
      }
    }
    if (!changed) break;
  }
  // A figure asked about that a later round decided after all (an equation that tied once another slip was fixed).
  if (o.asked) {
    const left = o.asked.filter((x) => !done.has(`${x.lineId}|${x.period}`));
    o.asked.splice(0, o.asked.length, ...left);
  }
  return [...done.values()].filter((r) => r.value !== r.from);
}
