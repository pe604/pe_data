import "server-only";
import { z } from "zod";
import { STD_LINES, type LineRef, type RowRef } from "@/lib/domain/figures";
import { misModel } from "@/lib/env";
import { aiProvider } from "./provider";

// Places rows a file named differently onto the company's existing lines (SPEC §15.17). The model proposes; code
// checks every proposal (joinProblem) before a row joins a line. Data_collection deny (set by the provider).
// Never log the rows, the lines or the answer.

const answerZ = z.object({ maps: z.array(z.object({ ref: z.string(), target: z.string(), why: z.string() })) });
const schema = {
  type: "object",
  additionalProperties: false,
  required: ["maps"],
  properties: {
    maps: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["ref", "target", "why"],
        properties: {
          ref: { type: "string" },
          target: { type: "string", description: "'line:<id>' for an existing line, 'std:<CODE>' for a standard line, 'row:<ref>' for another new row listed above it (the same figure twice in this file), or 'new'" },
          why: { type: "string", description: "A few words" },
        },
      },
    },
  },
};

const system = [
  "You keep one Indian portfolio company's figures history tidy: each figure must live in exactly one line, whatever a file calls it.",
  "For each new row from a file, say which existing line it is (the same figure under another name, e.g. 'WC Debt' = 'Working capital debt', 'Total Revenue' = 'Revenue from operations', 'Depreciaiton' = 'Depreciation'), or which standard line, or, when the file gives the same figure twice in different tables, the earlier new row it repeats ('row:<ref>'), or 'new' when it is a figure the company doesn't have yet.",
  "Only the same figure: never a part for its total, a segment's revenue for the company's revenue, a margin % for the amount, a month figure line for a cumulative one, or another entity's line.",
  "Use the section to tell lines apart (a 'Revenue' row in a product table is that product's revenue). When unsure, answer 'new'.",
].join("\n");

const fmt = (n: number) => (Math.abs(n) >= 100 ? Math.round(n).toString() : n.toFixed(2));

/** Proposed targets for rows not placed by name: ref → "line:<id>" | "std:<CODE>" | "new". */
export async function proposeTargets(company: string, rows: (RowRef & { ref: string })[], lines: LineRef[]): Promise<Map<string, string>> {
  if (!rows.length) return new Map();
  const shown = (r: RowRef) => r.values.slice(-3).map((v) => `${v.period}=${fmt(v.value)}`).join(", ");
  const prompt = [
    `Company: ${company}`,
    "Standard lines (code: label, section, unit, kind):",
    ...STD_LINES.map((s) => `std:${s.code}: ${s.label}, ${s.section}, ${s.unit}, ${s.kind}`),
    "",
    "Existing lines (id | entity | section | label (other names) | unit | kind | standard code | latest figures):",
    ...lines.slice(0, 400).map((l) => {
      const last = Object.entries(l.values).sort(([a], [b]) => a.localeCompare(b)).slice(-2).map(([p, v]) => `${p}=${fmt(v)}`).join(", ");
      return `line:${l.id} | ${l.entity || "main"} | ${l.section} | ${l.label}${l.aliases.length ? ` (${l.aliases.slice(0, 4).join("; ")})` : ""} | ${l.unit} | ${l.kind} | ${l.std ?? "-"} | ${last}`;
    }),
    "",
    "New rows (ref | entity | section | label | unit | kind | figures):",
    ...rows.map((r) => `${r.ref} | ${r.entity || "main"} | ${r.section} | ${r.label} | ${r.unit} | ${r.kind} | ${shown(r)}`),
  ].join("\n");
  const raw = await aiProvider().generateJson({ purpose: "mis_read", system, prompt, jsonSchema: schema, model: misModel, maxTokens: 32_000 }); // 16k ran out on smallcase's 400 lines (2026-12-03)
  const parsed = answerZ.safeParse(JSON.parse(raw));
  if (!parsed.success) return new Map();
  return new Map(parsed.data.maps.map((m) => [m.ref, m.target.trim()]));
}
