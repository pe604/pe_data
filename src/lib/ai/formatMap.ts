import "server-only";
import { z } from "zod";
import { numbersModel } from "@/lib/env";
import { aiProvider, AiError } from "./provider";

// The latest MIS's format, carried back (SPEC §15.18): one call per company. The model sees two lists of line names
// (no figures): the rows of the newest MIS, and rows only older files gave. It says which older rows are the same as a
// newest row, or its parts. Code proves every answer on the figures before anything is filled. Never log the prompt or
// the answer.

const system = [
  "You match the rows of an Indian private company's older MIS reports to the rows of its newest MIS, for a private equity fund's dashboard. The newest MIS's rows are the format; older quarters are filled into them.",
  "You get the newest rows (N ids) and the older rows (O ids): section, label, unit and kind. No figures.",
  "For each newest row that one or more older rows measure, give the older rows: one older row when it is the same measure under another name ('Revenue from metering' = 'Meter revenue'); several when they are its parts and add up to it ('1 Phase meters (RF)' + '1 Phase meters (4G)' = '1 Phase'). Parts must all be the same kind of figure as the newest row (money with money, counts with counts).",
  "Only where the names make it clear. Never match a total to one of its parts, a margin to an amount, a different business line, or a different stage (production is not sales; orders are not revenue). Leave a newest row out when nothing fits. Code checks every match against the figures, so a wrong match is dropped, but a missed one leaves a blank.",
  "Use only the ids given; each older row at most once.",
].join("\n");

const JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["matches"],
  properties: {
    matches: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["newest", "older"],
        properties: { newest: { type: "string" }, older: { type: "array", items: { type: "string" } } },
      },
    },
  },
};
const answer = z.object({ matches: z.array(z.object({ newest: z.string(), older: z.array(z.string()) })) });

export interface FormatLine {
  id: string;
  section: string;
  label: string;
  unit: string;
  unitLabel: string | null;
  kind: string;
}

/** The model's matches: newest line id → older line ids (unknown ids dropped; each older line used once). */
export async function proposeFormatMap(company: { name: string; sector: string | null }, newest: FormatLine[], older: FormatLine[]): Promise<{ target: string; parts: string[] }[]> {
  const ids = new Map<string, string>();
  const row = (tag: string) => (l: FormatLine, i: number) => {
    ids.set(`${tag}${i + 1}`, l.id);
    return `${tag}${i + 1} | ${l.section} | ${l.label} | ${l.unit === "NUM" && l.unitLabel ? `NUM (${l.unitLabel})` : l.unit} | ${l.kind}`;
  };
  const prompt = [
    `Company: ${company.name}`,
    `Sector: ${company.sector ?? "not given"}`,
    "",
    "Newest MIS rows (id | section | label | unit | kind):",
    ...newest.slice(0, 250).map(row("N")),
    "",
    "Older rows:",
    ...older.slice(0, 250).map(row("O")),
  ].join("\n");
  const raw = await aiProvider().generateJson({ purpose: "numbers", system, prompt, jsonSchema: JSON_SCHEMA, model: numbersModel, maxTokens: 16_000 });
  let parsed: z.infer<typeof answer>;
  try {
    const r = answer.safeParse(JSON.parse(raw));
    if (!r.success) throw new Error("shape");
    parsed = r.data;
  } catch {
    throw new AiError("failed", "The format match came back unreadable. Try again.");
  }
  const used = new Set<string>();
  const out: { target: string; parts: string[] }[] = [];
  for (const m of parsed.matches) {
    const target = m.newest.trim().startsWith("N") ? ids.get(m.newest.trim()) : undefined;
    const parts = m.older
      .map((s) => s.trim())
      .filter((s) => s.startsWith("O"))
      .map((s) => ids.get(s))
      .filter((x): x is string => !!x && !used.has(x));
    if (!target || !parts.length) continue;
    for (const p of parts) used.add(p);
    out.push({ target, parts });
  }
  return out;
}
