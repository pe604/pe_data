// Theme radar and echo (SPEC §15.16.1): which sub-sectors are heating up, new or cooling, and how the other region
// compares. Pure: no React or Prisma, so it can be unit-tested.
import { NEW_DAYS, indiaRank, isOtherSub, subKey, type Region } from "./fundingTaxonomy";

export interface RadarDeal {
  sector: string;
  subSector: string | null;
  amountUsdM: number | null;
  lead: string | null;
  date: string;
  kind: string;
  hidden: boolean;
  origin: string;
  indiaPull?: string | null;
  indiaNote?: string | null;
}

export type Signal = "HEATING" | "NEW" | "COOLING" | "STEADY";
export const SIGNAL_LABEL: Record<Signal, string> = { HEATING: "Heating up", NEW: "New", COOLING: "Cooling", STEADY: "Steady" };

export interface ThemeRow {
  subSector: string;
  sector: string;
  rounds: number;
  money: number;
  /** Average rounds and money over the trailing periods */
  avgRounds: number;
  avgMoney: number;
  /** % change on the trailing average, null when there was none */
  roundsChange: number | null;
  moneyChange: number | null;
  /** Rounds in the trailing periods together */
  trailing: number;
  signal: Signal;
  /** Leads of this period's rounds who led none in this sub-sector in the trailing periods (up to 3) */
  newLeads: string[];
  /** US view: the best India pull among the rounds, and its note */
  indiaPull: string | null;
  indiaNote: string | null;
}

/** Rounds the radar counts: visible equity that came from the news (Form D-only rows never), tagged. */
const counts = (d: RadarDeal) => d.kind === "EQUITY" && !d.hidden && d.origin !== "FORM_D" && !!d.subSector;
const round1 = (x: number) => Math.round(x * 10) / 10;
const pctChange = (now: number, avg: number) => (avg > 0 ? Math.round(((now - avg) / avg) * 1000) / 10 : null);
const leadKey = (s: string) => s.toLowerCase().replace(/\b(india|capital|partners|ventures|venture|fund|management|advisors|the)\b/g, "").replace(/[^a-z0-9]/g, "");
const days = (a: string, b: string) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86_400_000);

/** Periods of history the radar needs before it calls anything heating up or cooling. */
export const RADAR_HISTORY = 3;

/**
 * Momentum by sub-sector for one period against the trailing periods (`history`, most recent first; 3 used).
 * - Heating up: at least 3 rounds and at least 1.5 times the trailing average.
 * - New: first seen within 60 days of the period's end (`firstSeen` by "sector|sub-sector"; seeded ones are left out).
 * - Cooling: at most half the trailing average, with at least 3 rounds in the trailing periods.
 */
export function themeMomentum(current: RadarDeal[], history: RadarDeal[][], firstSeen: Record<string, string>, periodEnd: string): ThemeRow[] {
  const trail = history.slice(0, RADAR_HISTORY);
  const n = Math.max(1, trail.length);
  const key = (d: { sector: string; subSector: string | null }) => `${d.sector}|${d.subSector}`;
  const groups = new Map<string, { now: RadarDeal[]; before: RadarDeal[][] }>();
  const get = (k: string) => {
    let g = groups.get(k);
    if (!g) {
      g = { now: [], before: trail.map(() => []) };
      groups.set(k, g);
    }
    return g;
  };
  for (const d of current.filter(counts)) get(key(d)).now.push(d);
  trail.forEach((p, i) => {
    for (const d of p.filter(counts)) get(key(d)).before[i].push(d);
  });
  const rows: ThemeRow[] = [];
  for (const [k, g] of groups) {
    const [sector, subSector] = [k.slice(0, k.indexOf("|")), k.slice(k.indexOf("|") + 1)];
    const rounds = g.now.length;
    const money = round1(g.now.reduce((t, d) => t + (d.amountUsdM ?? 0), 0));
    const trailing = g.before.reduce((t, p) => t + p.length, 0);
    const avgRounds = round1(trailing / n);
    const avgMoney = round1(g.before.reduce((t, p) => t + p.reduce((s, d) => s + (d.amountUsdM ?? 0), 0), 0) / n);
    const seen = firstSeen[k];
    const isNew = !!seen && seen <= periodEnd && days(seen, periodEnd) <= NEW_DAYS;
    const enough = trail.length >= RADAR_HISTORY;
    const signal: Signal =
      enough && rounds >= 3 && rounds >= 1.5 * (trailing / n) ? "HEATING" : isNew && rounds > 0 ? "NEW" : enough && trailing >= 3 && rounds <= 0.5 * (trailing / n) ? "COOLING" : "STEADY";
    const before = new Set(g.before.flat().flatMap((d) => (d.lead ? [leadKey(d.lead)] : [])));
    const newLeads: string[] = [];
    for (const d of [...g.now].sort((a, b) => (b.amountUsdM ?? 0) - (a.amountUsdM ?? 0))) {
      const l = d.lead?.trim();
      if (!l || before.has(leadKey(l)) || newLeads.some((x) => leadKey(x) === leadKey(l))) continue;
      if (newLeads.length < 3) newLeads.push(l);
    }
    const best = [...g.now].sort((a, b) => indiaRank(a.indiaPull) - indiaRank(b.indiaPull) || (b.amountUsdM ?? 0) - (a.amountUsdM ?? 0))[0];
    rows.push({
      subSector,
      sector,
      rounds,
      money,
      avgRounds,
      avgMoney,
      roundsChange: pctChange(rounds, trailing / n),
      moneyChange: pctChange(money, avgMoney),
      trailing,
      signal,
      newLeads,
      indiaPull: best?.indiaPull ?? null,
      indiaNote: best?.indiaPull ? (best.indiaNote ?? null) : null,
    });
  }
  return rows.sort((a, b) => b.money - a.money || b.rounds - a.rounds || a.subSector.localeCompare(b.subSector));
}

/** Up to 8 radar tiles: Heating up, then New, then Cooling ("Other in" sub-sectors are not themes). */
export function radarTiles(rows: ThemeRow[], max = 8): ThemeRow[] {
  const pick = (s: Signal) => rows.filter((r) => r.signal === s && !isOtherSub(r.subSector));
  const heat = pick("HEATING").sort((a, b) => (b.roundsChange ?? Infinity) - (a.roundsChange ?? Infinity) || b.rounds - a.rounds);
  const fresh = pick("NEW").sort((a, b) => b.rounds - a.rounds || b.money - a.money);
  const cool = pick("COOLING").sort((a, b) => (a.roundsChange ?? 0) - (b.roundsChange ?? 0));
  return [...heat, ...fresh, ...cool].slice(0, max);
}

/** While history builds: the largest sub-sectors by money, then rounds. */
export const largestThemes = (rows: ThemeRow[], max = 8) => rows.filter((r) => !isOtherSub(r.subSector) && r.rounds > 0).slice(0, max);

/** Rounds by sub-sector key in the other region (for echo lines). */
export function echoCounts(deals: { subSector: string | null; kind: string; hidden: boolean; origin: string }[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const d of deals) if (d.subSector && d.kind === "EQUITY" && !d.hidden && d.origin !== "FORM_D") out[subKey(d.subSector)] = (out[subKey(d.subSector)] ?? 0) + 1;
  return out;
}

/** "In India: none in 6 months", "In India: 4 rounds", "In the US: 12 rounds" (the region being viewed is `view`). */
export function echoLine(n: number, view: Region): string {
  const where = view === "US" ? "In India" : "In the US";
  return n ? `${where}: ${n} ${n === 1 ? "round" : "rounds"}` : `${where}: none in 6 months`;
}

/** The echo line for a sub-sector from the other region's rounds of the last 6 months. */
export function echo(subSector: string, otherRegionDeals: { subSector: string | null; kind: string; hidden: boolean; origin: string }[], view: Region): string {
  return echoLine(echoCounts(otherRegionDeals)[subKey(subSector)] ?? 0, view);
}
