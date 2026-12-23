import "server-only";
import { z } from "zod";
import { nullableEnum } from "./jsonSchema";
import { MODELS } from "./models";
import { DEAL_KINDS, type ExtractedDeal } from "@/lib/domain/funding";
import { activeSectors, BUSINESS_MODELS, cleanTags, INDIA_PULL, isOtherSub, liveSubs, type Region, type Taxonomy } from "@/lib/domain/fundingTaxonomy";
import { aiProvider } from "./provider";

// Reads funding deals from news headlines (SPEC §15.16, §15.16.1). Headlines only, a cheap model, data_collection deny
// (set by the provider). Never log the headlines or the output.

export const FUNDING_DEALS_MODEL = MODELS.basic; // SPEC §15.22 (was Gemini 3.5 Flash)

// A value outside its list is refused and the field dropped (null), never guessed. Sector and sub-sector are checked
// against the current list by cleanTags.
const answer = z.object({
  deals: z.array(
    z.object({
      key: z.string(),
      company: z.string(),
      amount: z.number().nullable(),
      currency: z.enum(["USD", "INR_CR", "EUR", "NONE"]),
      round: z.string(),
      kind: z.enum(DEAL_KINDS),
      status: z.enum(["DONE", "TALKS"]),
      indian: z.boolean(),
      us: z.boolean().catch(false),
      listed: z.boolean(),
      startup: z.boolean(),
      investors: z.array(z.string()),
      lead: z.string().nullable(),
      sector: z.string(),
      subSector: z.string().nullable().catch(null),
      businessModel: z.enum(BUSINESS_MODELS).nullable().catch(null),
      hq: z.string().nullable().catch(null),
      indiaPull: z.enum(INDIA_PULL).nullable().catch(null),
      indiaNote: z.string().nullable().catch(null),
      what: z.string(),
    }),
  ),
});

const str = { type: "string" };
const nstr = { type: ["string", "null"] };
function schemaFor(sectors: string[]) {
  return {
    type: "object",
    additionalProperties: false,
    required: ["deals"],
    properties: {
      deals: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["key", "company", "amount", "currency", "round", "kind", "status", "indian", "us", "listed", "startup", "investors", "lead", "sector", "subSector", "businessModel", "hq", "indiaPull", "indiaNote", "what"],
          properties: {
            key: str,
            company: str,
            amount: { type: ["number", "null"] },
            currency: { type: "string", enum: ["USD", "INR_CR", "EUR", "NONE"] },
            round: str,
            kind: { type: "string", enum: [...DEAL_KINDS] },
            status: { type: "string", enum: ["DONE", "TALKS"] },
            indian: { type: "boolean" },
            us: { type: "boolean" },
            listed: { type: "boolean" },
            startup: { type: "boolean" },
            investors: { type: "array", items: str },
            lead: nstr,
            sector: { type: "string", enum: sectors },
            subSector: nstr,
            businessModel: nullableEnum(BUSINESS_MODELS),
            hq: nstr,
            indiaPull: nullableEnum(INDIA_PULL),
            indiaNote: nstr,
            what: str,
          },
        },
      },
    },
  };
}

const COMMON = [
  "Only money put into the company counts. An order, a contract, revenue, a valuation, an IPO or anchor allotment, a grant, or shares bought from existing shareholders (a secondary sale) is not a funding deal: skip it.",
  "Each line is a headline, then || and the feed's snippet when there is one. Read both.",
  "key: the headline's key. company: the company that received the money, as named. If neither the headline nor the snippet names the company (it only describes it: \"SpaceX-inspired heat pump startup\", \"former SpaceX welder\"), skip the entry. Never return a description as a name.",
  "round: only as stated (Pre-seed, Seed, Pre-Series A, Series A, Series B, Pre-IPO). If the round is not stated, return \"Undisclosed round\". Never infer the round from the size or the stage.",
  "kind: EQUITY for a funding round; DEBT for loans, venture debt, bonds or NCDs; ACQUISITION when a fund or company buys control or a majority, or acquires the company.",
  "status: DONE if raised, closed or announced; TALKS if in talks, planning, set to or looking to raise.",
  "startup: true for a startup or a privately held growth company; false for a large established corporate, a conglomerate subsidiary, a joint venture between companies, a bank, an insurer, a PSU or a government body.",
  "investors: names stated. lead: the lead investor if stated, else null.",
  "sector: the best fit from the list. subSector: one name exactly as written in the list under that sector; if none fits, null. Never invent a sub-sector.",
  `businessModel: one of ${BUSINESS_MODELS.join("; ")}; null if the headline doesn't say enough.`,
  "what: what the company does in at most 8 words, only if the headline says; else empty. Never guess a figure.",
];

const SYSTEM: Record<Region, string[]> = {
  IN: [
    "You extract funding deals from news headlines about Indian companies. Return one entry per headline that reports a specific investment into a named company. Skip fund launches, weekly or monthly roundups, reports, layoffs, earnings, IPO news and opinion.",
    ...COMMON,
    "amount: only a number written in the headline or snippet, for money put into the company: never a valuation, a target, a revenue figure or a fund size. currency: USD for dollars with amount in millions; INR_CR for rupees with amount in crore (convert lakh to crore); EUR in millions; NONE if undisclosed, with amount null.",
    "indian: true if the company is Indian or mainly operates in India. listed: true if the company is listed on a stock exchange (e.g. Swiggy, Eternal, Lenskart, Meesho, Pine Labs, Groww, Ola Electric) or the deal is a share sale, block deal, QIP, anchor book or secondary sale.",
    "us: true if the company is headquartered in the United States (it is then left out), else false. hq, indiaPull and indiaNote: null.",
  ],
  US: [
    "You extract funding deals from news headlines about US startups. Return one entry per headline that reports a specific investment into a named company. Keep US-headquartered companies only. Skip fund launches, roundups, reports, layoffs, earnings, IPO news and opinion.",
    ...COMMON,
    "amount: only a number written in the headline or snippet, for money put into the company: never a valuation, a target, a revenue figure or a fund size. currency: USD for dollars with amount in millions; EUR in millions; NONE if undisclosed, with amount null.",
    "us: true only if the company is headquartered in the United States. indian: true if the company is Indian or mainly operates in India (it is then left out), else false. listed: true if the company is listed on a stock exchange or the deal is a share sale or secondary sale.",
    "hq: the headquarters city and state if the headline says (\"Austin, TX\"), else null.",
    "indiaPull: how well this business could be built or served from India. HIGH: a physical product or supply chain India can make or serve; MEDIUM: the model travels to India with changes; LOW: specific to the US. null if unclear.",
    "indiaNote: why, in at most 14 words, with no figures; null if indiaPull is null.",
  ],
};

/** The sub-sector list per sector for the prompt: names that can be tagged (merged and retired ones left out). */
export function subSectorList(t: Taxonomy): string {
  return activeSectors(t)
    .map((s) => {
      const subs = liveSubs(t, s.name).filter((x) => !isOtherSub(x.name)).map((x) => x.name);
      return `- ${s.name}: ${subs.length ? subs.join("; ") : "(none)"}`;
    })
    .join("\n");
}

/** One batch of headlines (keys like "H12"); tags checked against the current list. */
export async function extractDeals(headlines: { key: string; title: string; snippet?: string }[], opts: { region: Region; taxonomy: Taxonomy }): Promise<ExtractedDeal[]> {
  const sectors = activeSectors(opts.taxonomy).map((s) => s.name);
  const system = [...SYSTEM[opts.region], "", "Sub-sectors by sector:", subSectorList(opts.taxonomy)].join("\n");
  const prompt = headlines.map((h) => `[${h.key}] ${h.title}${h.snippet ? ` || ${h.snippet}` : ""}`).join("\n");
  const raw = await aiProvider().generateJson({ purpose: "funding_news", system, prompt, jsonSchema: schemaFor(sectors), model: FUNDING_DEALS_MODEL, maxTokens: 32000 }); // room for a 150-headline US batch
  return answer.parse(JSON.parse(raw)).deals.map((d) => ({ ...d, ...cleanTags(d, opts.taxonomy, opts.region) }));
}
