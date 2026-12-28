import "server-only";
import { z } from "zod";
import { MODELS } from "./models";
import type { ListingItem } from "@/lib/domain/eventListings";
import { SECTOR_FOCUS } from "@/lib/domain/eventSectors";
import { EVENT_KINDS, EVENT_TIERS } from "@/lib/domain/events";
import type { RawItem } from "@/lib/domain/news";
import { aiProvider } from "./provider";

// The events scan's AI filter (SPEC §15.14). Text only, cheap model, data_collection deny (set by the provider).
// Never log the items or the model's output.

export const MODEL = MODELS.basic; // SPEC §15.22 (was Gemini 3.5 Flash)

/** `radar`: from the radar's own searches (SPEC §15.14.1), so a looser free check and the article read before judging. */
export type EventCandidate = RawItem & { key: string; source: "NEWS" | "LINKEDIN" | "LISTING"; listing?: ListingItem; radar?: boolean };

const found = z.object({
  key: z.string(),
  keep: z.boolean(),
  name: z.string(),
  kind: z.enum(EVENT_KINDS),
  sector: z.string(),
  tier: z.enum(EVENT_TIERS),
  start_date: z.string().nullable(),
  end_date: z.string().nullable(),
  city: z.string().nullable(),
  organiser: z.string().nullable(),
  venue: z.string().nullable(),
  description: z.string(),
  why: z.string(),
  same_as: z.string().nullable(),
});
export type FoundEvent = z.infer<typeof found>;

const schema = (sectors: string[]) => ({
  type: "object",
  additionalProperties: false,
  required: ["items"],
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["key", "keep", "name", "kind", "sector", "tier", "start_date", "end_date", "city", "organiser", "venue", "description", "why", "same_as"],
        properties: {
          key: { type: "string" },
          keep: { type: "boolean" },
          name: { type: "string" },
          kind: { type: "string", enum: [...EVENT_KINDS] },
          sector: { type: "string", enum: sectors },
          tier: { type: "string", enum: [...EVENT_TIERS] },
          start_date: { type: ["string", "null"] },
          end_date: { type: ["string", "null"] },
          city: { type: ["string", "null"] },
          organiser: { type: ["string", "null"] },
          venue: { type: ["string", "null"] },
          description: { type: "string" },
          why: { type: "string" },
          same_as: { type: ["string", "null"] },
        },
      },
    },
  },
});

export interface JudgeSector {
  name: string;
  priority: boolean;
}

const sectorLine = (s: JudgeSector) => `  - ${s.name}${SECTOR_FOCUS[s.name] ? `: ${SECTOR_FOCUS[s.name]}` : ""}`;

const system = (all: JudgeSector[]) => {
  const sectors = all.filter((s) => s.name !== "Multi-sector");
  const top = sectors.filter((s) => s.priority);
  const rest = sectors.filter((s) => !s.priority);
  return [
    "You screen news, LinkedIn posts and event listings for a growth-stage private equity fund in India, looking for the events its deal team should attend. Be strict outside the TOP PRIORITY sectors: the team wants fewer, better events there. In TOP PRIORITY sectors, keep every major show.",
    "Keep an item only if it is about a specific, named, in-person event that has not ended yet (one under way today counts, even when the item reports on its first days), in India or aimed at Indian investors, and that is one of:",
    "- a national flagship investor and founder event run by a recognised organiser: an industry body such as IVCA or TiE (its global summit or a major chapter's flagship TiEcon), a leading media house such as VCCircle, or a leading fund or bank (kind NETWORKING). Drop open ticketed mixers, happy hours, founder meetups and clubs, regional startup fairs and pay-to-pitch events;",
    "- a conference run by a recognised investment bank or broker for its clients, such as Avendus, Equirus, JM Financial, Motilal Oswal or Kotak (kind BANKER);",
    "- a family office forum by a recognised organiser (kind FAMILY_OFFICE);",
    "- a capital markets event (kind CAPITAL_MARKETS): held by or with NSE, BSE, NSE Emerge or BSE SME; an SME or mainboard IPO summit or conclave; a pre-IPO investor meet or IPO roadshow; a merchant banker's conference (e.g. Pantomath, Motilal Oswal, Axis Capital, ICICI Securities, JM Financial, IIFL, Systematix, Choice). Keep these even from a new organiser or a first edition when funds, family offices or exchanges take part;",
    "- a summit where funds meet founders (VC and PE summits, LP and GP meets, demo days, fund portfolio days, Venture Intelligence, VCCircle, IVCA, TiE): kind NETWORKING. A first edition by a new organiser counts when it names the funds or family offices taking part, or is held at or with an exchange;",
    "- a policy and ecosystem event (kind POLICY): national SEBI, DPIIT or Startup India events, and state global investor summits, only when investors or funds take part;",
    "- a sector event (kind SECTOR_EXPO), only in these sectors, and only within each sector's focus. Only the events that are truly the top of their category in India count:",
    `  TOP PRIORITY sectors: every major national show, expo, convention or conclave of the sector, not only the flagship. This includes a new or first-edition show and a show run by a central or state government (even one held alongside a state investment summit) when national players take part: government agencies, PSUs, or the sector's leading companies (e.g. Raksha Expo in Hyderabad, with DRDO, HAL, BEL and Tata Advanced Systems; W.Media's Cloud and Datacenter Convention for data centres). Missing one of these is worse than keeping one too many.`,
    ...top.map(sectorLine),
    `  OTHER sectors: only the one flagship national event of the sector.`,
    ...rest.map(sectorLine),
    "  Drop everything else: regional and city shows with only local exhibitors (Pune, Kolhapur, Vadodara, Ludhiana and so on), dealer and distributor shows, standalone award ceremonies, and shows in any other field such as agriculture, food, textiles, homeware or real estate. In OTHER sectors also drop second-tier or new trade fairs.",
    "Drop reports on events that have ended, webinars, college fests, generic business summits with no investors named, job fairs, state investor meets with no investor angle, and small local meetups. A summit where named funds, family offices or an exchange meet founders is not generic: keep it. A TOP PRIORITY sector expo held inside a state summit is a sector expo, not a state investor meet: keep it.",
    "tier: TOP only for the events above that are the flagship of their category: what the leading investors and the whole industry attend, such as Aero India, CPHI India, SEMICON India, IMTEX, The smarter E India, The Battery Show India, Global Fintech Fest, the IVCA Conclave or the TiE Global Summit. At most two or three events a year in any one sector are TOP. Investment bank and family office events may be WORTH_A_LOOK. Everything else you keep is WORTH_A_LOOK. The code keeps WORTH_A_LOOK sector expos only in TOP PRIORITY sectors, so set sector correctly.",
  "start_date and end_date: YYYY-MM-DD, only if the item states them. Never guess or work out a date; use null.",
  "city, organiser: as stated, else null. name: the event's proper name with its year if stated.",
  "Items from a listing site are scheduled events: judge whether they fit, not whether they are announced.",
  "venue: as stated, else null.",
  "description: one or two plain sentences on what the event is, only from the item (max 220 characters). Empty for dropped items.",
  "why: one plain sentence on why it matters to a PE investor (max 160 characters). For dropped items use an empty string.",
  "same_as: the team must never be told about the same event twice. If an item is about an event in the Already tracked list, even under a different name, short form, spelling or language, and it is the same edition, set same_as to that event's key. Otherwise null.",
  "If two items are about the same event, keep only the first and drop the other.",
    "Return one entry per item, with its key. When keep is false, fill the other fields with any valid value.",
  ].join("\n");
};

export interface TrackedEvent {
  key: string;
  name: string;
  date: string | null;
  city: string | null;
}

const flat = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * The AI's verdicts (the code then keeps or drops them with keepRadar, once the funds are looked for). Now and
 * then the model runs away on one item and its answer is cut off; that batch is split in half and judged again, so
 * one bad item can't hold up the rest. A single item that still gets a broken answer is dropped.
 */
export async function judgeEvents(today: string, items: EventCandidate[], tracked: TrackedEvent[], sectors: JudgeSector[], opts: { signal?: AbortSignal } = {}): Promise<FoundEvent[]> {
  try {
    return await judgeOnce(today, items, tracked, sectors, opts);
  } catch (e) {
    if (!(e instanceof SyntaxError || e instanceof z.ZodError)) throw e;
    if (items.length === 1) return [];
    const half = Math.ceil(items.length / 2);
    return [...(await judgeEvents(today, items.slice(0, half), tracked, sectors, opts)), ...(await judgeEvents(today, items.slice(half), tracked, sectors, opts))];
  }
}

async function judgeOnce(today: string, items: EventCandidate[], tracked: TrackedEvent[], sectors: JudgeSector[], opts: { signal?: AbortSignal }): Promise<FoundEvent[]> {
  const prompt = [
    `Today: ${today}`,
    "",
    "Already tracked:",
    ...tracked.map((t) => `[${t.key}] ${t.name}, ${t.date ?? "no date yet"}${t.city ? `, ${t.city}` : ""}`),
    "",
    "Items:",
    ...items.map((i) =>
      [
        `[${i.key}] ${i.source === "LISTING" ? `Listing site, ${i.outlet ?? ""}` : i.source === "LINKEDIN" ? `LinkedIn post, ${i.outlet ?? ""}` : `News, ${i.outlet ?? "unknown outlet"}`}${i.publishedAt ? `, ${i.publishedAt.slice(0, 10)}` : ""}`,
        `Title: ${flat(i.title)}`,
        // Runs of blank lines from listing pages can send the model into a loop of newlines, so text goes in flat.
        i.text && i.text !== i.title ? `Text: ${flat(i.text).slice(0, 800)}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
    ),
  ].join("\n");
  const raw = await aiProvider().generateJson({ purpose: "events", system: system(sectors), prompt, jsonSchema: schema(sectors.map((s) => s.name)), model: MODEL, signal: opts.signal, maxTokens: 8000 });
  const parsed = z.object({ items: z.array(found) }).parse(JSON.parse(raw));
  // Since 2026-12-15 the code decides what stays after the funds are looked for (keepRadar in the agent).
  return parsed.items.filter((v) => v.keep && items.some((i) => i.key === v.key));
}

// ─── Dates from an organiser's own site (2026-12-11) ───────────────────────────────────────────────────────────

const pageSchema = {
  type: "object",
  additionalProperties: false,
  required: ["page_is", "start_date", "end_date", "month", "city", "venue"],
  properties: {
    page_is: { type: "string", enum: ["EVENT", "ORGANISER", "OTHER"] },
    start_date: { type: ["string", "null"] },
    end_date: { type: ["string", "null"] },
    month: { type: ["string", "null"] },
    city: { type: ["string", "null"] },
    venue: { type: ["string", "null"] },
  },
};
const pageRead = z.object({
  page_is: z.enum(["EVENT", "ORGANISER", "OTHER"]),
  start_date: z.string().nullable(),
  end_date: z.string().nullable(),
  month: z.string().nullable(),
  city: z.string().nullable(),
  venue: z.string().nullable(),
});
export type PageRead = z.infer<typeof pageRead>;

/**
 * The organiser check (SPEC §15.14.2): is this page the event's own site (or its organiser's own site), and what dates
 * does it give for the next edition? Only what the page states; the code then checks the edition (not over, the year
 * in the name). Cheap model, text only (organiserText). Never logs the page or the answer.
 */
export async function readOrganiserPage(
  today: string,
  event: { name: string; organiser: string | null; city: string | null; venue: string | null },
  pageUrl: string,
  pageText: string,
  opts: { signal?: AbortSignal } = {},
): Promise<PageRead> {
  const system = [
    "You check an event against a web page.",
    "page_is: EVENT if the page is the event's own official website or the organiser's own page for this event; ORGANISER if it is the official website of the organiser of this event (or its page for an earlier edition) but says nothing about this edition; OTHER for anything else: a news article, a listing, directory or calendar site, a ticket reseller, a social network, or a different event with a similar name (a different city or organiser usually means a different event).",
    "Dates only when page_is is EVENT, and only for this event's next edition, the one that has not ended on the given day. start_date and end_date as YYYY-MM-DD, only when the page states the day. If it states only a month and year, give month as YYYY-MM and both dates null. Pages also show past editions: never give those. Never guess or work out a date. A one-day event: end_date null.",
    "city and venue: as the page states them for that edition, else null.",
  ].join("\n");
  const prompt = [
    `Today: ${today}`,
    `Event: ${event.name}`,
    event.organiser ? `Organiser (as we have it): ${event.organiser}` : "",
    event.city || event.venue ? `Place (as we have it): ${[event.venue, event.city].filter(Boolean).join(", ")}` : "",
    `Page address: ${pageUrl}`,
    "",
    pageText,
  ]
    .filter((l) => l !== "")
    .join("\n");
  const raw = await aiProvider().generateJson({ purpose: "events", system, prompt, jsonSchema: pageSchema, model: MODEL, signal: opts.signal, maxTokens: 300 });
  return pageRead.parse(JSON.parse(raw));
}
