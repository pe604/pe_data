import "server-only";
import { z } from "zod";
import { DRIVER_KINDS } from "@/lib/domain/businessMap";
import { numbersModel } from "@/lib/env";
import { aiProvider, AiError } from "./provider";

// The AI business map (docs/business-map-spec.md, design 2): one call per company, the same model as the dashboard
// plan. The model sees the line list (names, sections, units, kinds; no figures) and the sector, and lists business
// units with their revenue lines, cost lines and KPI drivers, plus SUM links it proposes. Code proves every SUM on the
// figures before keeping it; drivers need no proof. Never log the prompt or the answer.

const system = [
  "You map how an Indian private company's reported lines connect, for a private equity fund's dashboard.",
  "From the company's list of figure lines (no figures are given) and its sector, work out its business units (the separate ways it makes money: a product, a platform, a lending book, an asset manager, a tool) and for each:",
  "- revenue: the line ids of that unit's revenue (gross and net if both exist; the unit's total first).",
  "- costs: the line ids of costs that belong only to that unit (often none).",
  "- drivers: KPI lines that drive a revenue line of the unit, each with the revenue line it drives and its kind: VOLUME (orders, transactions, amount transacted, disbursements: a flow), BASE (assets, AUM, loan book, subscribers, users, investors at a date: a stock), PRICE (fee per order, take rate, ticket size). A driver must be a KPI line, not money revenue or cost. Only drivers that really explain that revenue (AUM drives AMC fees; fee-based assets drive subscription revenue; loan book drives credit revenue; paid subscriptions drive a tool's revenue).",
  "Then sums: totals in the list that are the sum of other lines in the list (e.g. total revenue = revenue of each unit; a metric = its parts). Each child with sign 1, or -1 when it is subtracted (a 'less' line, costs from revenue to a margin). Only where the names make it clear; code checks every sum against the figures, so propose freely but never invent a line.",
  "Use only the ids given. Each line at most once as a unit's revenue. Lines named the same in different sections may be the same measure from different files: pick the one in the section that fits the unit.",
].join("\n");

const ref = { type: "string" };
const JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["units", "sums"],
  properties: {
    units: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "revenue", "costs", "drivers"],
        properties: {
          name: { type: "string" },
          revenue: { type: "array", items: ref },
          costs: { type: "array", items: ref },
          drivers: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["line", "revenue", "kind"],
              properties: { line: ref, revenue: ref, kind: { type: "string", enum: [...DRIVER_KINDS] } },
            },
          },
        },
      },
    },
    sums: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["parent", "children"],
        properties: {
          parent: ref,
          children: {
            type: "array",
            items: { type: "object", additionalProperties: false, required: ["line", "sign"], properties: { line: ref, sign: { type: "integer", enum: [1, -1] } } },
          },
        },
      },
    },
  },
};

export const aiMapZ = z.object({
  units: z.array(
    z.object({
      name: z.string().trim().min(1).max(80),
      revenue: z.array(z.string()),
      costs: z.array(z.string()),
      drivers: z.array(z.object({ line: z.string(), revenue: z.string(), kind: z.enum(DRIVER_KINDS) })),
    }),
  ),
  sums: z.array(z.object({ parent: z.string(), children: z.array(z.object({ line: z.string(), sign: z.union([z.literal(1), z.literal(-1)]) })) })),
});
export type AiMap = z.infer<typeof aiMapZ>;

export interface MapLine {
  id: string;
  section: string;
  label: string;
  unit: string;
  unitLabel: string | null;
  kind: string;
  /** How many periods have a figure, and the latest one (a label, no figure) */
  periods: number;
  latest: string | null;
}

/** The model's business map for these lines, with every id checked (unknown ids dropped). */
export async function proposeBusinessMap(company: { name: string; sector: string | null; subSector: string | null }, lines: MapLine[]): Promise<AiMap> {
  // Short ids keep the prompt small and stop the model mixing up long ones.
  const short = new Map(lines.map((l, i) => [`L${i + 1}`, l.id]));
  const prompt = [
    `Company: ${company.name}`,
    `Sector: ${[company.sector, company.subSector].filter(Boolean).join(", ") || "not given"}`,
    "",
    "Lines (id | section | label | unit | kind | periods with figures | latest):",
    ...lines.slice(0, 400).map((l, i) => `L${i + 1} | ${l.section} | ${l.label} | ${l.unit === "NUM" && l.unitLabel ? `NUM (${l.unitLabel})` : l.unit} | ${l.kind} | ${l.periods} | ${l.latest ?? "-"}`),
  ].join("\n");
  const raw = await aiProvider().generateJson({ purpose: "numbers", system, prompt, jsonSchema: JSON_SCHEMA, model: numbersModel, maxTokens: 32_000 });
  let parsed: AiMap;
  try {
    const r = aiMapZ.safeParse(JSON.parse(raw));
    if (!r.success) throw new Error("shape");
    parsed = r.data;
  } catch {
    throw new AiError("failed", "The business map came back unreadable. Try again.");
  }
  const id = (s: string) => short.get(s.trim()) ?? null;
  const ids = (a: string[]) => a.map(id).filter((x): x is string => !!x);
  return {
    units: parsed.units.map((u) => ({
      name: u.name,
      revenue: ids(u.revenue),
      costs: ids(u.costs),
      drivers: u.drivers.flatMap((d) => {
        const line = id(d.line);
        const revenue = id(d.revenue);
        return line && revenue && line !== revenue ? [{ line, revenue, kind: d.kind }] : [];
      }),
    })),
    sums: parsed.sums.flatMap((s) => {
      const parent = id(s.parent);
      const children = s.children.flatMap((c) => {
        const line = id(c.line);
        return line && line !== parent ? [{ line, sign: c.sign }] : [];
      });
      return parent && children.length >= 2 ? [{ parent, children }] : [];
    }),
  };
}
