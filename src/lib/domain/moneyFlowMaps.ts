// Money flow maps (Numbers → Money flow, 2026-12-11): the PE Desk lines behind every block of a company's flow from
// revenue to EBITDA. Names are the P&L rows the team set (pnl-spec labels) or the lines' own labels; matching ignores
// case, spaces and punctuation. Other income, interest, depreciation and tax are never inside the flow.
// A company's own map is stored in the database (AppSetting "moneyflow:<companyId>", checked by flowMapZ), never in
// the repo: it names the company's lines, segments and brands. A company without one gets STANDARD_MAP (revenue →
// materials → gross profit → people, other expenses → EBITDA). Pure: no React, no Prisma.

import { z } from "zod";

/** What a cost block is, for the reads ("What it means"): costs that move with sales, overheads, a pass-through share. */
export type CostRole = "variable" | "acquisition" | "semi_fixed" | "fixed" | "revenue_share";

/** Business models, as the prototype's finance layer reads them; seasonal ones compare with the same quarter last year. */
export type BusinessModel = "wealth_platform" | "villa_operator" | "d2c_brand" | "lender" | "b2b_distributor" | "manufacturer";
export const SEASONAL: ReadonlySet<BusinessModel> = new Set(["villa_operator", "d2c_brand"]);

export interface FlowPartMap {
  /** Shown on screen; a part worked out says so in its name ("Other, worked out") */
  name: string;
  /** The lines added up for it */
  lines?: string[];
  /** Used only in periods where none of these has a figure (the unsplit line before a split existed) */
  onlyWithout?: string[];
  /** Only on quarters (a year built from its four quarters included), or only on a year's own figures; elsewhere its orElse, or nothing */
  onlyIn?: "quarters" | "years";
  /** Worked out: this total (or the first less the others) less the block's parts listed before it */
  restOf?: string | string[];
  /** Worked out: what is left between the other costs and the EBITDA line */
  gap?: true;
  /** Worked out: the first less the second (owner share = revenue less gross margin) */
  diff?: [string, string];
  /** Where this part can't be worked out for the period (its lines, total or difference missing): this instead */
  orElse?: FlowPartMap;
  /**
   * Lines netted into the part (a figure from `lines`) only where the company has a figure for them: a missing one is
   * no issue. `name`: what the part is called in a period where that line's figure isn't zero.
   */
  netOf?: { line: string; name?: string }[];
}

export interface FlowStepMap {
  /** The cost block ("Materials") */
  block: string;
  /** The subtotal after it ("Gross profit"); the last one is EBITDA */
  after: string;
  role: CostRole;
  parts: FlowPartMap[];
}

export interface FlowSplitMap {
  kind: "category" | "line" | "mix";
  /** The chip's text ("Revenue by category") */
  label: string;
  parts: { name: string; lines: string[] }[];
  /** The rest of revenue the parts don't cover, under this name; without it the parts must add up to revenue */
  rest?: string;
}

export interface FlowMap {
  model: BusinessModel;
  /** Revenue: these lines added up */
  revenue: string[];
  /** Ways to open revenue, best first; a period uses the first whose parts all have a figure */
  splits: FlowSplitMap[];
  steps: FlowStepMap[];
  /** The EBITDA line the rebuilt flow is checked against */
  ebitda: string;
  /** How the tie line names it ("EBITDA (MIS)") */
  ebitdaLabel: string;
  /**
   * Why a period may have no EBITDA line to check against (a company whose early MIS works EBITDA out from the
   * lines). Such a period says so, with no tick and no data issue.
   */
  noEbitdaLine?: string;
  /** Lines kept below EBITDA (never in the flow); listed for the record */
  below: string[];
  /**
   * A year is the sum of its four quarters for every line, where revenue and EBITDA have all four (one basis, never
   * an annual statement's totals beside quarterly MIS lines); else the year's own figures. Default true.
   */
  yearsFromQuarters?: boolean;
  /**
   * A quarter read from a result note (rounded, ₹45.6 Cr) next to the MIS months (exact, ₹45.61 Cr): the months stand
   * for every line, the EBITDA line included, as in the prototype. Off by default: elsewhere the result note is the
   * quarter's figure.
   */
  monthsOverResults?: boolean;
}

// Name forms: a P&L row's label, else a line's label; "line:Label" skips the P&L rows (a group row with an entity
// line's name); "Parent › Label" is the row under that parent row, else the line of that section.

/** No map: the standard P&L lines, by their standard codes; the page's headline revenue and EBITDA. */
export const STANDARD_MAP: FlowMap = {
  model: "manufacturer",
  revenue: ["headline:revenue"],
  splits: [],
  steps: [
    {
      block: "Materials",
      after: "Gross profit",
      role: "variable",
      // The Ind AS cost of goods: materials consumed, purchases of stock-in-trade, direct expenses and the change in
      // inventories (negative where stock was built), netted into one part where the company has those lines.
      parts: [
        {
          name: "Materials",
          lines: ["std:COGS"],
          netOf: [
            { line: "ind:PURCHASES" },
            { line: "ind:DIRECT", name: "Materials and direct expenses" },
            { line: "ind:STOCK_CHANGE", name: "Materials, net of stock change" },
          ],
        },
      ],
    },
    {
      block: "People and other expenses",
      after: "EBITDA",
      role: "fixed",
      parts: [
        { name: "People", lines: ["std:EMPLOYEE"] },
        { name: "Other expenses", lines: ["std:OTHER_EXP"] },
      ],
    },
  ],
  ebitda: "headline:ebitda",
  ebitdaLabel: "EBITDA",
  below: ["std:OTHER_INC", "std:DEP", "std:FIN_COST", "std:TAX"],
};

/** The setting key of a company's own money flow map */
export const flowMapKey = (companyId: string) => `moneyflow:${companyId}`;

const roleZ = z.enum(["variable", "acquisition", "semi_fixed", "fixed", "revenue_share"]);
const partZ: z.ZodType<FlowPartMap> = z.lazy(() =>
  z.object({
    name: z.string().min(1).max(120),
    lines: z.array(z.string().max(200)).max(40).optional(),
    onlyWithout: z.array(z.string().max(200)).max(40).optional(),
    onlyIn: z.enum(["quarters", "years"]).optional(),
    restOf: z.union([z.string().max(200), z.array(z.string().max(200)).max(40)]).optional(),
    gap: z.literal(true).optional(),
    diff: z.tuple([z.string().max(200), z.string().max(200)]).optional(),
    orElse: partZ.optional(),
    netOf: z.array(z.object({ line: z.string().max(200), name: z.string().min(1).max(120).optional() })).max(10).optional(),
  }),
);
/** A stored map, as Numbers and Analyse read it */
export const flowMapZ: z.ZodType<FlowMap> = z.object({
  model: z.enum(["wealth_platform", "villa_operator", "d2c_brand", "lender", "b2b_distributor", "manufacturer"]),
  revenue: z.array(z.string().max(200)).min(1).max(40),
  splits: z.array(z.object({ kind: z.enum(["category", "line", "mix"]), label: z.string().max(120), parts: z.array(z.object({ name: z.string().max(120), lines: z.array(z.string().max(200)).max(40) })).max(40), rest: z.string().max(120).optional() })).max(10),
  steps: z.array(z.object({ block: z.string().min(1).max(120), after: z.string().min(1).max(120), role: roleZ, parts: z.array(partZ).min(1).max(40) })).min(1).max(20),
  ebitda: z.string().min(1).max(200),
  ebitdaLabel: z.string().min(1).max(120),
  noEbitdaLine: z.string().max(400).optional(),
  below: z.array(z.string().max(200)).max(40),
  yearsFromQuarters: z.boolean().optional(),
  monthsOverResults: z.boolean().optional(),
});

/** A stored setting's map: null when there is none; "unreadable" when it is there but doesn't match flowMapZ. */
export function parseFlowMap(raw: string | null | undefined): FlowMap | "unreadable" | null {
  if (raw == null) return null;
  try {
    const p = flowMapZ.safeParse(JSON.parse(raw));
    return p.success ? p.data : "unreadable";
  } catch {
    return "unreadable";
  }
}

export const normName = (s: string) => s.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]/g, "");

/** The company's own map, else the standard one. */
export function flowMapFor(own: FlowMap | null): { map: FlowMap; standard: boolean } {
  return own ? { map: own, standard: false } : { map: STANDARD_MAP, standard: true };
}
