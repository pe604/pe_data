// Checks on how a funding letter is written (Prompt 19.1, the writing). Pure: no React, no Prisma. A draft that
// fails any of them goes back to the writer once with the list; an editor pass checks the rest.

/** Phrases that announce an idea instead of showing it. A draft containing any is rejected. */
export const BANNED_PHRASES = [
  "the one hard fact",
  "the evidence is small",
  "we infer",
  "is not a signal",
  "to call a trend",
  "little to read",
  "was thin",
  "the mix is what moved",
] as const;

export interface WritingDraft {
  headline: string;
  standfirst: string;
  argument: string[];
  sectors: { name: string; headline: string; text: string }[];
  usLessons: { name: string; forIndia: string; text: string }[];
  forUs: { label: string; text: string }[];
  watch: string[];
}
export interface WritingRules {
  shared: boolean;
  /** The period's largest India equity round, by company name; null when none is disclosed */
  largest: string | null;
  /** True when last period's note is given: the argument must open by placing this one against it */
  hasLast: boolean;
  /** Decks, holdings and investors a "For us" action may name (team version) */
  names: string[];
  /** Companies of the period with no disclosed valuation: never "comparables" */
  noValuation: string[];
}

const linked = (t: string) => [...t.matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => (m[1] ?? "").trim().toLowerCase());
const firstSentence = (t: string) => (/^.*?[.!?](\s|$)/.exec(t.trim())?.[0] ?? t).trim();
const WEAK_HEADLINE = [/\b(?:was|were|is|are|stayed)\s+(?:thin|quiet|light|small|slow|muted|flat)\b/i, /\bis the only\b/i, /\bonly\b[^.]*\bround\b/i];
const GENERIC_US = [/\bpoint to (?:the )?u\.?s\.? (?:pricing|rounds|valuations)\b/i, /\bcan (?:look|point) to the u\.?s\.?\b/i];
const USABLE_US = /\b(?:look for|ask|check|test|press|probe|diligence|in (?:a|the|their) deck|deck|data room|before (?:backing|investing)|insist|want to see|should show)\b/i;

/** Every problem in a draft, as a short instruction the writer can act on. Empty when the draft passes. */
export function writingProblems(d: WritingDraft, r: WritingRules): string[] {
  const out: string[] = [];
  const all = [d.headline, d.standfirst, ...d.argument, ...d.sectors.flatMap((s) => [s.headline, s.text]), ...d.usLessons.flatMap((l) => [l.name, l.forIndia, l.text]), ...d.forUs.map((f) => f.text), ...d.watch].join("\n").toLowerCase();
  for (const p of BANNED_PHRASES) if (all.includes(p)) out.push(`Remove "${p}": show the idea through the content, never announce it`);
  // One baseline on page 1 (Prompt 19.1): rounds of $10M or more, never the full tape's trend figures.
  const page1 = [d.headline, d.standfirst, ...d.argument, ...d.forUs.map((f) => f.text)].join(" ");
  const fullTape = [...page1.matchAll(/\{in\.(?:avg4|vsAvg4|lo12|hi12)\}/g)].map((m) => m[0]);
  if (fullTape.length) out.push(`Page 1 uses one baseline, rounds of $10M or more: replace ${[...new Set(fullTape)].join(", ")} with the {in.big.*} figures and name the basis`);
  const arg = d.argument.join(" ");
  const named = new Set(linked(arg));
  if (r.largest && !named.has(r.largest.toLowerCase())) out.push(`The argument must address the period's largest India round, [[${r.largest}]]`);
  if (named.size < 3) out.push(`The argument names ${named.size} companies: name at least three and say what kind of business each is`);
  if (r.hasLast && !/\b(?:confirm|extend|break|revers|contradict|continu)/i.test(firstSentence(d.argument[0] ?? ""))) out.push("Open the argument with one sentence saying whether this period confirms, extends or breaks last period's story");
  for (const s of d.sectors) if (s.headline && (WEAK_HEADLINE.some((re) => re.test(s.headline)) || s.headline.split(/\s+/).length < 3)) out.push(`Sector headline for ${s.name} must argue (a claim or a change), not describe: "${s.headline}"`);
  for (const l of d.usLessons) {
    if (GENERIC_US.some((re) => re.test(l.forIndia)) || !USABLE_US.test(l.forIndia)) out.push(`The For India line of "${l.name}" could fit any week: say what to look for in an Indian deal or deck`);
  }
  if (!r.shared) {
    const names = r.names.map((n) => n.toLowerCase()).filter((n) => n.length >= 3);
    const noVal = new Set(r.noValuation.map((n) => n.toLowerCase()));
    for (const f of d.forUs) {
      const t = f.text.toLowerCase();
      if (!names.some((n) => t.includes(n))) out.push(`"For us: ${f.label}" must name a specific deck, holding or investor from the lists given`);
      if (/comparabl/.test(t)) for (const c of linked(f.text)) if (noVal.has(c)) out.push(`"For us: ${f.label}" calls [[${c}]] a comparable, but no valuation was disclosed: say what to ask for instead`);
    }
  }
  return out;
}

/** The period's largest India equity round with a disclosed amount, by company name. */
export function largestRound<T extends { company: string; kind: string; amountUsdM: number | null; hidden?: boolean }>(rows: T[]): string | null {
  const eq = rows.filter((d) => d.kind === "EQUITY" && !d.hidden && d.amountUsdM != null).sort((a, b) => (b.amountUsdM as number) - (a.amountUsdM as number));
  return eq[0]?.company ?? null;
}
