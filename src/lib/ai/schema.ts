import { z } from "zod";
import { nullableEnum } from "./jsonSchema";

// SPEC §9.2 output contract. Validated with zod after the model's strict JSON-schema output.

const str = z.string().nullable().optional();
const arr = z.array(z.string().nullable()).nullable().optional();

export const summarySchema = z.object({
  company: str,
  sector: str,
  subSector: str,
  round: str,
  advisor: str,
  location: str,
  deckDate: str,
  business: arr,
  revenueMix: str,
  financials: z
    .object({
      unit: str,
      // No tight limits here: long tables (e.g. FY23–FY31E) are trimmed by cleanFinancials(), not rejected.
      columns: z.array(z.string()).max(40).nullable().optional(),
      rows: z
        .array(
          z.object({
            label: z.string(),
            values: z.array(z.union([z.string(), z.number()]).nullable()),
          }),
        )
        .max(40)
        .nullable()
        .optional(),
      /** Revenue CAGRs the deck itself prints; the growth line is worked out in code (SPEC §9.2, src/lib/summary/growth.ts). */
      statedCagrs: z
        .array(z.object({ percent: z.string().nullable(), from: z.string().nullable(), to: z.string().nullable() }))
        .max(6)
        .nullable()
        .optional(),
      /** The deck's own stated reasons for a change in the figures, attributed to the deck (SPEC §9.3). */
      note: str,
      /** Set in code after parsing, never asked of the AI (not in the response schema): the model line (SPEC §9.7). */
      source: str,
    })
    .nullable()
    .optional(),
  dealAsk: str,
  founders: str,
  /** True only when the deck shows a cap table or shareholding (the heading says "cap table" only then). */
  capTable: z.boolean().nullable().optional(),
  customers: str,
  differentiation: str,
  sectorPoints: arr,
  tailwinds: arr,
});

export type SummaryOutput = z.infer<typeof summarySchema>;

/** JSON Schema passed as response_format.json_schema (strict). */
export function responseJsonSchema(sectors: string[]) {
  const s = { type: ["string", "null"] };
  const list = (desc: string) => ({ type: "array", items: { type: "string" }, description: desc });
  return {
    type: "object",
    properties: {
      company: { ...s, description: "Company name as written in the deck" },
      sector: nullableEnum(sectors, "Exactly one of the listed sectors"),
      subSector: { ...s, description: "2 to 5 words" },
      round: { ...s, description: "e.g. Series A, Series B, Pre-IPO" },
      advisor: { ...s, description: "Investment banker or advisor firm" },
      location: { ...s, description: "Headquarters city" },
      deckDate: { ...s, description: "Month and year of the deck" },
      business: list(
        "3 or 4 bullets, each one full sentence of 20 to 35 words, explaining the whole business model: what they do, for whom, how they make money and deliver, and current scale",
      ),
      revenueMix: { ...s, description: "One or two sentences on revenue split" },
      financials: {
        type: ["object", "null"],
        properties: {
          unit: { type: "string", description: '"₹ Cr" for INR, or "USD Mn" for USD decks' },
          columns: { type: "array", items: { type: "string" }, description: "At most 8, oldest first: from the earliest actual year of the main trend, then at most one part-year actual (H1 FY27, 9M FY26, Q1 FY27), then projections (FY27E)" },
          rows: {
            type: "array",
            description:
              "At most 4 rows. Revenue first, then EBITDA or PAT (same unit as Revenue), then the deck's margin row (EBITDA % or Gross margin %) only for margins the deck prints against a year label (table, chart axis, \"FY25: 24.1%\"); a margin stated only in words stays in note. Figures copied exactly as printed in the deck",
            items: {
              type: "object",
              properties: {
                label: { type: "string" },
                values: { type: "array", items: { type: ["string", "null"] } },
              },
              required: ["label", "values"],
              additionalProperties: false,
            },
          },
          statedCagrs: {
            type: "array",
            description:
              "Only a CAGR of the company's own revenue that the deck itself prints, copied as printed, with the years it gives for it. Never a market, TAM, sector or peer CAGR, and never one you work out. Empty if the deck prints none",
            items: {
              type: "object",
              properties: {
                percent: { ...s, description: 'As printed, e.g. "45%"' },
                from: { ...s, description: 'Start year as FY + two digits, e.g. "FY22"' },
                to: { ...s, description: 'End year as FY + two digits, with E or P if projected, e.g. "FY25" or "FY30E"' },
              },
              required: ["percent", "from", "to"],
              additionalProperties: false,
            },
          },
          note: {
            ...s,
            description:
              "Only the deck's own stated reasons for a change in these figures, attributed: \"The deck attributes the FY24 dip to ...\". Null if the deck gives none; never a reason of your own",
          },
        },
        required: ["unit", "columns", "rows", "statedCagrs", "note"],
        additionalProperties: false,
      },
      dealAsk: { ...s, description: "Raise size, round, use of funds, and the target close date and runway when the deck gives them; one or two sentences" },
      founders: { ...s, description: "Founders with one-line background, plus existing investors" },
      capTable: { type: ["boolean", "null"], description: "True only if the deck shows a cap table or shareholding split" },
      customers: {
        ...s,
        description:
          "Only those the deck calls customers or clients, or customer metrics; anyone else as the deck words it (\"in advanced talks with X\"). One or two sentences",
      },
      differentiation: { ...s, description: "What the company claims sets it apart, one or two sentences" },
      sectorPoints: list("2 or 3 short bullets on market size and structure; every market size the deck states for the company's segments"),
      tailwinds: list("2 or 3 bullets on sector tailwinds"),
    },
    required: [
      "company", "sector", "subSector", "round", "advisor", "location", "deckDate", "business",
      "revenueMix", "financials", "dealAsk", "founders", "capTable", "customers", "differentiation", "sectorPoints", "tailwinds",
    ],
    additionalProperties: false,
  };
}
