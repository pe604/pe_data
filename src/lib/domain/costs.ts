// Running costs (SPEC §15.21). Pure: labels, month keys and the totals the Costs panel shows. No React, no Prisma.

/** What a paid AI call was for. Every OpenRouter request names one, so the panel can break the bill down. */
export const AI_PURPOSES = [
  "deck_summary",
  "mis_read",
  "numbers",
  "funding_news",
  "funding_column",
  "funding_fill",
  "funding_sectors",
  "funding_check",
  "news",
  "events",
  "themes",
  "ask",
] as const;
export type AiPurpose = (typeof AI_PURPOSES)[number];

export const PURPOSE_LABELS: Record<AiPurpose, string> = {
  deck_summary: "Deck summaries",
  mis_read: "MIS and result reading",
  numbers: "Company numbers (format, business map, page plan)",
  funding_news: "Funding: reading the news",
  funding_column: "Funding: weekly column",
  funding_fill: "Funding: filling gaps by web search",
  funding_sectors: "Funding: sectors and sub-sectors",
  funding_check: "Funding: monthly sector check",
  news: "Portfolio news",
  events: "Events tracker",
  themes: "Thesis theme check",
  ask: "Ask",
};

/** A stored purpose that is no longer in the list still shows, under its own name. */
export const purposeLabel = (p: string): string => (p in PURPOSE_LABELS ? PURPOSE_LABELS[p as AiPurpose] : p);

/** "2026-12" → "Dec 2026" */
export function monthLabel(key: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(key);
  if (!m) return key;
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${names[Number(m[2]) - 1] ?? m[2]} ${m[1]}`;
}

/** The last `n` month keys up to and including `current` ("YYYY-MM"), newest first. */
export function lastMonths(current: string, n: number): string[] {
  const [y, m] = current.split("-").map(Number) as [number, number];
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const t = y * 12 + (m - 1) - i;
    out.push(`${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`);
  }
  return out;
}

/** One row of the call log, summed by month, purpose and model. */
export interface CostRow {
  month: string;
  purpose: string;
  model: string;
  calls: number;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
}

export interface CostLine {
  key: string;
  label: string;
  calls: number;
  tokens: number;
  costUsd: number;
}

export interface MonthTotal {
  month: string;
  calls: number;
  costUsd: number;
}

/** Totals per month, newest first, for each of `months` (a month with no calls shows as 0). */
export function monthTotals(rows: CostRow[], months: string[]): MonthTotal[] {
  return months.map((month) => {
    const r = rows.filter((x) => x.month === month);
    return { month, calls: sum(r.map((x) => x.calls)), costUsd: sum(r.map((x) => x.costUsd)) };
  });
}

/** One month's cost split by `by` (purpose or model), largest first. */
export function breakdown(rows: CostRow[], month: string, by: "purpose" | "model"): CostLine[] {
  const acc = new Map<string, CostLine>();
  for (const r of rows) {
    if (r.month !== month) continue;
    const key = r[by];
    const line = acc.get(key) ?? { key, label: by === "purpose" ? purposeLabel(key) : key, calls: 0, tokens: 0, costUsd: 0 };
    line.calls += r.calls;
    line.tokens += r.tokensIn + r.tokensOut;
    line.costUsd += r.costUsd;
    acc.set(key, line);
  }
  return [...acc.values()].sort((a, b) => b.costUsd - a.costUsd || a.label.localeCompare(b.label));
}

/** What the provider billed that the log doesn't hold (calls before logging began, or another use of the key); never below 0. */
export const unlogged = (billed: number, logged: number): number => Math.max(0, round2(billed - logged));

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const round2 = (x: number) => Math.round(x * 100) / 100;

/** "US$12.34"; small amounts keep a third decimal so a cent-sized call isn't shown as US$0.00. */
export function fmtUsd(x: number): string {
  if (x > 0 && x < 0.995) return `US$${x.toFixed(x < 0.1 ? 3 : 2)}`;
  return `US$${x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
