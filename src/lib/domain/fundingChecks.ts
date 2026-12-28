// Checks on a stored round before it can reach a total, a chart or a letter (SPEC §15.16.3). Pure: no React or Prisma.
// A held row stays stored, out of every figure, until a person clears it ("Looks right") or edits it.
import { fundingKey, INR_PER_USD, money, normFill, staleUrl, unnamedCompany, type DealKind, type FundingDealItem, type FundingSource } from "./funding";
import type { Region } from "./fundingTaxonomy";

const num = (s: string) => Number(s.replace(/,/g, ""));
const r1 = (n: number) => Math.round(n * 100) / 100;

/**
 * Every money amount written in a text, in US$ millions: "$1.2bn", "$1,200M", "US$ 12 million", "Rs 100 crore",
 * "₹50 lakh", "INR 1,000 Cr", "€10 million". Rupees at ₹90 to the dollar and euros at 1.1, as the extractor converts.
 * A bare dollar figure counts only when it is a full number ("$500,000").
 */
export function textAmounts(text: string): number[] {
  const t = text.replace(/ /g, " ");
  const out: number[] = [];
  const unit = String.raw`\s*-?\s*(billion|bn|b|million|mn|mln|m|thousand|k|crore|crores|cr|lakh|lakhs|lac)?\b`;
  for (const m of t.matchAll(new RegExp(String.raw`(?:US\$|USD\s?|\$)\s?(\d[\d,]*(?:\.\d+)?)` + unit, "gi"))) {
    const n = num(m[1] ?? ""), u = (m[2] ?? "").toLowerCase();
    if (/^b/.test(u)) out.push(n * 1000);
    else if (/^m/.test(u)) out.push(n);
    else if (/^(k|thousand)/.test(u)) out.push(n / 1000);
    else if (n >= 10_000) out.push(n / 1e6);
  }
  for (const m of t.matchAll(new RegExp(String.raw`(?:₹|\bRs\.?|\bINR)\s?(\d[\d,]*(?:\.\d+)?)` + unit, "gi"))) {
    const n = num(m[1] ?? ""), u = (m[2] ?? "").toLowerCase();
    const crore = /^cr/.test(u) ? n : /^la/.test(u) ? n / 100 : /^b/.test(u) ? n * 100 : /^m/.test(u) ? n / 10 : n >= 100_000 ? n / 1e7 : null;
    if (crore != null) out.push((crore * 10) / INR_PER_USD);
  }
  for (const m of t.matchAll(new RegExp(String.raw`(?:€|\bEUR\s?)(\d[\d,]*(?:\.\d+)?)` + unit, "gi"))) {
    const n = num(m[1] ?? ""), u = (m[2] ?? "").toLowerCase();
    if (/^b/.test(u)) out.push(n * 1100);
    else if (/^m/.test(u)) out.push(n * 1.1);
  }
  // "Rs 600 crore ($66.7 million)" style is covered above; "12 million dollars" too:
  for (const m of t.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(billion|million)\s+(?:us\s+)?dollars/gi)) out.push(num(m[1] ?? "") * (/^b/i.test(m[2] ?? "") ? 1000 : 1));
  return out.map(r1);
}

/** Is the amount written in one of the texts? 2% rounding allowed (a crore figure converts to an odd dollar figure). */
export function amountInText(usdM: number, texts: string[]): boolean {
  return texts.some((t) => textAmounts(t).some((v) => Math.abs(v - usdM) <= Math.max(0.05, 0.02 * usdM)));
}

/** The largest amount a round of this name plausibly carries (SPEC §15.16.3), or null when the name says nothing. */
export function roundCeiling(round: string): number {
  const r = round.toLowerCase();
  if (/pre[- ]?seed|\bseed\b|angel/.test(r)) return 30;
  if (/pre[- ]?series[- ]a|series a\b/.test(r)) return 120;
  if (/series b\b/.test(r)) return 250;
  return 1000;
}

/** Banks do not buy startups: an "acquisition" led by one is almost always a debt deal or a misread. */
const BANK = /\b(bank|banque|banco)\b|\b(jp ?morgan|j\.p\. morgan|goldman sachs|citigroup|citibank|hsbc|barclays|credit suisse|deutsche|standard chartered|morgan stanley)\b/i;
export const isBank = (name: string | null | undefined) => !!name && BANK.test(name) && !/infrastructure partners|ventures|capital partners/i.test(name);

export interface HoldInput {
  company: string;
  amountUsdM: number | null;
  round: string;
  kind: DealKind | string;
  lead: string | null;
  region: Region;
  sources: FundingSource[];
}

/**
 * Why a round is held, or null to let it count. In order: an unnamed company, an acquisition led by a bank, a size
 * that does not fit its round (unless two sources give the same amount), an amount written in none of its headlines
 * or snippets. `wrongRegion` is set by the extractor's flag (an Indian company in a US run, or the reverse).
 */
export function holdReason(d: HoldInput, opts: { wrongRegion?: boolean } = {}): string | null {
  if (unnamedCompany(d.company)) return "Unnamed company: the news only described it";
  if (opts.wrongRegion) return d.region === "US" ? "Wrong region: an Indian company in the US list" : "Wrong region: a US company in the India list";
  if (d.kind === "ACQUISITION" && isBank(d.lead)) return `Unlikely acquisition: the buyer is a bank (${d.lead})`;
  const texts = d.sources.flatMap((s) => [s.title ?? "", s.snippet ?? ""]).filter(Boolean);
  if (d.amountUsdM != null) {
    const agree = d.sources.filter((s) => s.amountUsdM != null && Math.abs((s.amountUsdM ?? 0) - (d.amountUsdM ?? 0)) <= 0.02 * (d.amountUsdM ?? 0)).length;
    if (d.kind === "EQUITY" && d.amountUsdM > roundCeiling(d.round) && agree < 2) return `Size does not fit the round: ${money(d.amountUsdM)} for ${d.round === "Undisclosed round" ? "a round" : `a ${d.round}`}`;
    // Only rows read from v3 on carry snippets; older rows had headlines only, so only judge rows with a snippet.
    const hasSnippet = d.sources.some((s) => !!s.snippet);
    if (hasSnippet && !amountInText(d.amountUsdM, texts)) return `Amount not found: ${money(d.amountUsdM)} is not in the headline or snippet`;
  }
  return null;
}

/**
 * Two different companies with exactly the same amount in the same week: flagged for a person, not held. Only odd
 * figures of $5M or more count ($66.7M, the shape of a converted rupee figure): whole and half millions ($10M, $2.5M)
 * are common round sizes, and small converted lakh figures ($0.4M) collide by chance.
 */
export function identicalAmounts(deals: Pick<FundingDealItem, "company" | "amountUsdM">[]): { amount: number; companies: string[] }[] {
  const by = new Map<number, { keys: Set<string>; companies: string[] }>();
  for (const d of deals) {
    if (d.amountUsdM == null || d.amountUsdM < 5 || Number.isInteger(d.amountUsdM * 2)) continue;
    const e = by.get(d.amountUsdM) ?? { keys: new Set<string>(), companies: [] };
    const key = fundingKey(d.company);
    if (!e.keys.has(key)) {
      e.keys.add(key);
      e.companies.push(d.company);
    }
    by.set(d.amountUsdM, e);
  }
  return [...by.entries()].filter(([, e]) => e.companies.length >= 2).map(([amount, e]) => ({ amount, companies: e.companies }));
}

/** An RSS description as plain text: tags and entities off, spaces folded, at most 300 characters. */
export function snippetText(html: string | null | undefined): string {
  if (!html) return "";
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}

/** Does a page title name the company (the check before a domain is saved for its logo)? */
export function titleNames(title: string, company: string): boolean {
  const t = normFill(title);
  const words = normFill(company).split(" ").filter((w) => w.length >= 3 && !/^(private|limited|ltd|pvt|inc|the|and|technologies|labs)$/.test(w));
  if (!words.length) return false;
  return words.every((w) => t.includes(w)) || t.replace(/\s/g, "").includes(words.join(""));
}

/**
 * What a round's card changes on its row (SPEC §15.16.3). When the card's amount or round differs from the row's and
 * a second source or a snippet agrees with the card, the card wins; when nothing else agrees, the row is held.
 * `cardAmountUsdM` is the card's amount read with textAmounts (the first figure it states).
 */
export function cardCorrection(
  row: { amountUsdM: number | null; round: string; kind: string; sources: FundingSource[]; date?: string | Date },
  card: { amountUsdM: number | null; round: string | null },
): { amountUsdM?: number; round?: string; hold?: string; notes: string[] } {
  const out: { amountUsdM?: number; round?: string; hold?: string; notes: string[] } = { notes: [] };
  if (row.kind !== "EQUITY") return out;
  // A dated link far from the round is an old story about another round: it never counts as agreement (Prompt 19.1).
  row = { ...row, sources: row.sources.filter((s) => !staleUrl(s.url, row.date)) };
  const texts = row.sources.flatMap((s) => [s.title ?? "", s.snippet ?? ""]).filter(Boolean);
  const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.05, 0.02 * Math.max(a, b));
  const c = card.amountUsdM;
  if (c != null && (row.amountUsdM == null || !near(c, row.amountUsdM))) {
    const agree = amountInText(c, texts) || row.sources.filter((s) => s.amountUsdM != null && near(s.amountUsdM, c)).length >= 1;
    if (agree || row.amountUsdM == null) {
      out.amountUsdM = c;
      out.notes.push(`amount ${money(row.amountUsdM)} → ${money(c)} (article card)`);
    } else out.hold = `Card and row disagree: the articles say ${money(c)}, the headline ${money(row.amountUsdM)}`;
  }
  const r = roundLabel(card.round ?? "");
  if (r && roundForm(r) !== roundForm(row.round)) {
    const agree = texts.some((t) => roundForm(t).includes(roundForm(r)));
    if (agree || row.round === "Undisclosed round") {
      out.round = r.slice(0, 40);
      out.notes.push(`round ${row.round} → ${r} (article card)`);
    } else out.hold ??= `Card and row disagree: the articles say ${r}, the headline ${row.round}`;
  }
  return out;
}

/** A round written the same way for comparison: "Pre-seed round" and "pre seed" are one round. */
export function roundForm(r: string): string {
  return r.toLowerCase().replace(/\b(funding|round|of|investment)\b/g, " ").replace(/[^a-z0-9+]+/g, "").trim();
}

/**
 * A card's round, tidied to a label the tab uses ("Pre-seed", "Series A", "Pre-Series A", "Bridge", "Extended Series A"),
 * or null when it is not a recognisable stage ("Second round of funding", "Equity"): those never replace the row's.
 */
export function roundLabel(raw: string): string | null {
  const t = raw.trim().toLowerCase().replace(/\s+/g, " ").replace(/\b(funding |investment )?round\b/g, "").replace(/\bfunding\b/g, "").trim();
  if (!t || /^(undisclosed|unspecified|not stated|unknown)/.test(t)) return null;
  const ext = /\b(extended|extension)\b/.test(t) ? "Extended " : "";
  const s = t.replace(/\b(extended|extension)\b/g, "").trim();
  let m: RegExpMatchArray | null;
  if ((m = s.match(/^pre[- ]?series[- ]([a-j])\d?$/))) return `${ext}Pre-Series ${(m[1] as string).toUpperCase()}`;
  if ((m = s.match(/^series ([a-j])(\d?)$/))) return `${ext}Series ${(m[1] as string).toUpperCase()}${m[2] ?? ""}`;
  if (/^pre[- ]?seed$/.test(s)) return `${ext}Pre-seed`;
  if (/^seed$/.test(s)) return `${ext}Seed`;
  if (/^angel$/.test(s)) return "Angel";
  if (/^bridge$/.test(s)) return "Bridge";
  if (/^pre[- ]?ipo$/.test(s)) return "Pre-IPO";
  return null;
}

// ─── Near duplicates (Prompt 19.1): the same company spelt two ways in one week ───

/** Levenshtein distance, stopping early once it passes `max`. */
export function editDistance(a: string, b: string, max = 3): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min((prev[j] as number) + 1, (cur[j - 1] as number) + 1, (prev[j - 1] as number) + (a[i - 1] === b[j - 1] ? 0 : 1));
      cur.push(v);
      best = Math.min(best, v);
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length] as number;
}

/**
 * Pairs of rows in the same week whose company keys differ by one or two letters ("Velorant" and "Velarant"): flagged
 * "check", merged only after a person confirms. Keys under 5 letters are skipped (too many short names are close);
 * a pair where both rows were checked by a person is not flagged again.
 */
export function nearDuplicates<T extends { id: string; company: string; date: string; checked?: boolean }>(rows: T[], weekOf: (iso: string) => string): { a: T; b: T }[] {
  const out: { a: T; b: T }[] = [];
  for (let i = 0; i < rows.length; i++)
    for (let j = i + 1; j < rows.length; j++) {
      const a = rows[i] as T, b = rows[j] as T;
      if (a.checked && b.checked) continue;
      if (weekOf(a.date) !== weekOf(b.date)) continue;
      const ka = fundingKey(a.company), kb = fundingKey(b.company);
      if (ka === kb || Math.min(ka.length, kb.length) < 5) continue;
      const dist = editDistance(ka, kb, 2);
      if (dist >= 1 && dist <= 2) out.push({ a, b });
    }
  return out;
}

/**
 * When a card says the money went to a subsidiary or a named unit (Prompt 19.1), the round is stored against that
 * entity and held until a person confirms it and its sector. Null when the recipient is the company itself.
 */
export function subsidiaryOf(company: string, recipient: string | null | undefined): { company: string; hold: string } | null {
  const r = recipient?.replace(/\s+/g, " ").trim();
  if (!r || r.length < 3) return null;
  const kc = fundingKey(company), kr = fundingKey(r);
  if (!kr || kr === kc) return null;
  return { company: r, hold: `Subsidiary: the articles say the money went to ${r}, part of ${company}; confirm the company and its sector` };
}
