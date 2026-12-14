// Short labels on a result (SPEC §15.24, 2026-12-14): results are images read on a phone, so a default row or tile
// label takes the common short form ("Profit before tax" → "PBT"). One list, here. Matched on the line's standard code
// first (only where its name is a generic one for that code), then on its name, case and punctuation ignored. Only
// the default label: the stored line name never changes, and a label a person set always wins. Company-specific names
// are never on the list; when unsure, the full name stays. Pure: unit-tested in tests/unit/resultLabels.test.ts.

interface Short {
  short: string;
  /** Standard line codes (lib/domain/figures.ts) whose generic names take this short form */
  std?: string[];
  /** Full-name patterns, on the name as normalised (lower case, "&" as "and", punctuation as spaces) */
  names: RegExp[];
  /** Only for the result's revenue line ("Sales") */
  revenueOnly?: RegExp[];
}

export const SHORT_LABELS: readonly Short[] = [
  { short: "Revenue", std: ["REV_OPS"], names: [/^(net |total )?revenue from operations( net)?$/], revenueOnly: [/^sales$/] },
  { short: "Cost of materials", std: ["COGS"], names: [/^cost of materials? consumed$/, /^materials? costs?$/] },
  { short: "Purchases", names: [/^purchases? of stock in trade$/] },
  { short: "Change in inventory", names: [/^changes? in inventor(y|ies) of finished goods\b.*\bstock in trade$/] },
  { short: "Employee cost", std: ["EMPLOYEE"], names: [/^employee benefits? expenses?$/, /^employee costs?$/, /^employees? benefit costs?$/] },
  { short: "Finance cost", std: ["FIN_COST"], names: [/^finance costs$/, /^interest costs?$/] },
  { short: "D&A", std: ["DEP"], names: [/^depreciation and amorti[sz]ation( expenses?)?$/] },
  { short: "CSR", names: [/^corporate social responsibility( expenditure| expenses?| spends?)?$/] },
  { short: "EBITDA", std: ["EBITDA"], names: [/^earnings before interest( and)? taxe?s?( and)? depreciation and amorti[sz]ation$/] },
  { short: "PBT before exceptional items", names: [/^profit( loss)? before exceptional items and tax$/] },
  { short: "PBT", std: ["PBT"], names: [/^profit( loss)? before taxe?s?$/] },
  { short: "PAT", std: ["PAT"], names: [/^(net )?profit( loss)? after tax$/, /^profit( loss)? for the (year|period)( after tax)?$/, /^net profit( loss)?$/] },
  { short: "TCI", names: [/^total comprehensive income( loss)?( for the (year|period))?$/] },
  { short: "OCI", names: [/^other comprehensive income( loss)?( for the (year|period))?$/] },
  { short: "GMV", names: [/^gross merchandi[sz]e value$/] },
  { short: "AOV", names: [/^average order value$/] },
  { short: "AUM", names: [/^assets under management$/] },
  { short: "ARR", names: [/^annual recurring revenue$/] },
  { short: "CM1", names: [/^contribution margin (1|i|one)$/, /^cm 1$/] },
  { short: "CM2", names: [/^contribution margin (2|ii|two)$/, /^cm 2$/] },
  { short: "CM3", names: [/^contribution margin (3|iii|three)$/, /^cm 3$/] },
];

/** "Employee Benefits Expense." → "employee benefits expense"; "D & A" → "d and a". */
export const normLabel = (s: string) =>
  s
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");

function shortOf(name: string, std: string | null | undefined, revenue: boolean): string | null {
  const n = normLabel(name);
  if (!n) return null;
  const hit = (e: Short) => e.names.some((re) => re.test(n)) || (revenue && (e.revenueOnly ?? []).some((re) => re.test(n)));
  // The standard code first: its entry, where the name is one of that entry's forms.
  const byStd = std ? SHORT_LABELS.find((e) => e.std?.includes(std)) : undefined;
  if (byStd && hit(byStd)) return byStd.short;
  return SHORT_LABELS.find(hit)?.short ?? null;
}

/**
 * The default label for a row or tile: the short form where the list has one, else the name as it is. A trailing
 * "(…)" is kept ("Profit after tax (Home only)" → "PAT (Home only)"), or dropped where it is the short form itself
 * ("Contribution Margin 3 (CM3)" → "CM3"). `revenue`: the line is the result's revenue line ("Sales" → "Revenue").
 */
export function shortLabel(name: string, opts: { std?: string | null; revenue?: boolean } = {}): string {
  const whole = shortOf(name, opts.std, !!opts.revenue);
  if (whole) return whole;
  const m = /^(.*?)\s*\(([^()]*)\)\s*$/.exec(name.trim());
  if (!m?.[1]) return name;
  const base = shortOf(m[1], opts.std, !!opts.revenue);
  if (!base) return name;
  return normLabel(m[2] ?? "") === normLabel(base) ? base : `${base} (${(m[2] ?? "").trim()})`;
}
