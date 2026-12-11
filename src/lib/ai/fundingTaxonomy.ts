import "server-only";
import { z } from "zod";
import { aiProvider } from "./provider";
import { FUNDING_DEALS_MODEL } from "./fundingDeals";

// The monthly sub-sector review's model calls (SPEC §15.16.1): one cheap call per sector involved, to name new
// sub-sectors and assign rounds; one call when an Admin applies a sector proposal. Company names and what they do
// only, never amounts. Every answer is checked by code (names, ids, guardrails) before anything is saved. Never log
// the prompt or the answer.

export interface RoundBrief {
  id: string;
  company: string;
  what: string | null;
}

const str = { type: "string" };
const strArr = { type: "array", items: str };

const reviewAnswer = z.object({
  splits: z.array(z.object({ sub: z.string(), names: z.array(z.string()), assign: z.array(z.object({ id: z.string(), name: z.string() })) })),
  add: z.object({ name: z.string(), ids: z.array(z.string()) }).nullable(),
});
const reviewSchema = {
  type: "object",
  additionalProperties: false,
  required: ["splits", "add"],
  properties: {
    splits: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["sub", "names", "assign"],
        properties: {
          sub: str,
          names: strArr,
          assign: { type: "array", items: { type: "object", additionalProperties: false, required: ["id", "name"], properties: { id: str, name: str } } },
        },
      },
    },
    add: { type: ["object", "null"], additionalProperties: false, required: ["name", "ids"], properties: { name: str, ids: strArr } },
  },
};

const RULES = "Names: sentence case, at most 5 words, plain words an investor would use (\"Batteries and storage\", \"AI agents and copilots\"), never starting with Other, never repeating an existing name.";
const brief = (rs: RoundBrief[]) => rs.map((r) => `${r.id} | ${r.company}${r.what ? ` | ${r.what}` : ""}`).join("\n");

/**
 * For one sector: split each crowded sub-sector in two (names, and which of its rounds go to which), and name one new
 * sub-sector for rounds sitting in "Other in <sector>" if at least 5 of them share a theme (else add is null).
 */
export async function nameSubSectors(input: { sector: string; existing: string[]; splits: { sub: string; rounds: RoundBrief[] }[]; add: RoundBrief[] | null }): Promise<z.infer<typeof reviewAnswer>> {
  const system = [
    "You keep a list of startup sub-sectors tidy. You get one sector, its current sub-sectors and some funding rounds (id | company | what it does).",
    "splits: for each sub-sector to split, two new names that together cover it, and for every round listed under it, which new name it belongs to.",
    "add: if at least 5 of the rounds listed under 'Unplaced' share one clear theme, a name for that theme and the ids of the rounds that belong; else null.",
    RULES,
  ].join("\n");
  const parts = [`Sector: ${input.sector}`, `Current sub-sectors: ${input.existing.join("; ")}`];
  for (const s of input.splits) parts.push(`\nSplit: ${s.sub}\n${brief(s.rounds)}`);
  if (input.add) parts.push(`\nUnplaced:\n${brief(input.add)}`);
  const raw = await aiProvider().generateJson({ purpose: "funding_sectors", system, prompt: parts.join("\n"), jsonSchema: reviewSchema, model: FUNDING_DEALS_MODEL, maxTokens: 8000 });
  return reviewAnswer.parse(JSON.parse(raw));
}

const tagAnswer = z.object({
  rounds: z.array(
    z.object({
      id: z.string(),
      sector: z.string(),
      subSector: z.string().nullable().catch(null),
      businessModel: z.string().nullable().catch(null),
    }),
  ),
});
const tagSchema = (sectors: string[]) => ({
  type: "object",
  additionalProperties: false,
  required: ["rounds"],
  properties: {
    rounds: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "sector", "subSector", "businessModel"],
        properties: { id: str, sector: { type: "string", enum: sectors }, subSector: { type: ["string", "null"] }, businessModel: { type: ["string", "null"] } },
      },
    },
  },
});

/**
 * Re-tags stored rounds (scripts/funding-retag.mts): sector, sub-sector and business model from the company, what it
 * does and its old sector. The caller checks every value with cleanTags.
 */
export async function tagRounds(rounds: (RoundBrief & { oldSector: string; round: string })[], ctx: { sectors: string[]; subList: string; businessModels: readonly string[] }): Promise<z.infer<typeof tagAnswer>["rounds"]> {
  const system = [
    "You tag startup funding rounds. For each round (id | company | what it does | round | old sector), pick:",
    "sector: the best fit from the list. subSector: one name exactly as written under that sector below; null if none fits. Never invent one.",
    `businessModel: one of ${ctx.businessModels.join("; ")}; null if unclear.`,
    "",
    "Sub-sectors by sector:",
    ctx.subList,
  ].join("\n");
  const prompt = rounds.map((r) => `${r.id} | ${r.company} | ${r.what ?? ""} | ${r.round} | ${r.oldSector}`).join("\n");
  const raw = await aiProvider().generateJson({ purpose: "funding_sectors", system, prompt, jsonSchema: tagSchema(ctx.sectors), model: FUNDING_DEALS_MODEL, maxTokens: 8000 });
  return tagAnswer.parse(JSON.parse(raw)).rounds;
}

const proposalAnswer =z.object({ name: z.string().nullable(), target: z.string().nullable(), moveSubs: z.array(z.string()), ids: z.array(z.string()) });
const proposalSchema = {
  type: "object",
  additionalProperties: false,
  required: ["name", "target", "moveSubs", "ids"],
  properties: { name: { type: ["string", "null"] }, target: { type: ["string", "null"] }, moveSubs: strArr, ids: strArr },
};

/**
 * Applying a sector proposal (an Admin chose to):
 * - SPLIT: a name for a new sector and which sub-sectors of the crowded one move into it;
 * - MERGE: the sector the small one should join (target);
 * - NEW: a name for a new sector and the ids of the rounds in "Other" that belong to it.
 */
export async function planSector(input: { type: "SPLIT" | "MERGE" | "NEW"; sector: string; sectors: string[]; subs: { name: string; rounds: number }[]; rounds: RoundBrief[] }): Promise<z.infer<typeof proposalAnswer>> {
  const task =
    input.type === "SPLIT"
      ? "Name one new sector that takes some of this sector's sub-sectors (moveSubs: their exact names, at least one, not all). target null, ids empty."
      : input.type === "MERGE"
        ? "Pick the sector from the list this small sector should join (target: its exact name). name null, moveSubs and ids empty."
        : "Name one new sector for the rounds that share a clear theme, and give their ids (at least 5). target null, moveSubs empty.";
  const system = ["You keep a list of startup sectors tidy.", task, "Sector names: sentence case, at most 5 words, never Other, never an existing name."].join("\n");
  const prompt = [`Sector: ${input.sector}`, `All sectors: ${input.sectors.join("; ")}`, `Its sub-sectors (rounds in 6 months): ${input.subs.map((s) => `${s.name} (${s.rounds})`).join("; ")}`, input.rounds.length ? `Rounds:\n${brief(input.rounds)}` : ""].join("\n");
  const raw = await aiProvider().generateJson({ purpose: "funding_sectors", system, prompt, jsonSchema: proposalSchema, model: FUNDING_DEALS_MODEL, maxTokens: 4000 });
  return proposalAnswer.parse(JSON.parse(raw));
}
