// Sectors the events tracker follows (SPEC §15.15), and the pure parts of the monthly funding check.
// Unit-tested in tests/unit/events.test.ts.
import { isDuplicateName } from "./names";

export interface SectorSetup {
  name: string;
  /** Words that mark a listing as worth checking. Matched from the start of a word */
  keywords: string[];
  /** The news search for this sector */
  query: string | null;
}

/** From the portfolio, the deal flow and 2026 funding reports (EY-IVCA, Inc42). */
export const STARTER_SECTORS: SectorSetup[] = [
  { name: "Multi-sector", keywords: ["venture", "investor", "private equity", "family office", "founder", "startup", "start-up", "angel"], query: null },
  { name: "AI and software", keywords: ["artificial intelligence", "ai", "saas", "software", "machine learning", "generative"], query: "India AI summit OR expo OR conclave startups" },
  { name: "Data centres and digital infrastructure", keywords: ["data centre", "data center", "datacenter", "cloud", "colocation", "telecom", "5g", "gpu", "hyperscale"], query: 'India data centre OR datacenter OR "AI infrastructure" summit OR convention OR expo' },
  { name: "Healthcare and life sciences", keywords: ["health", "medical", "medtech", "hospital", "pharma", "biotech", "bio", "diagnostic", "life science", "genom", "cdmo", "crdmo", "cphi", "api", "drug"], query: 'India pharma CDMO OR CRDMO OR biotech OR "drug discovery" summit OR conference OR expo' },
  // 2026-12-11: the team tracks cyber security closely. Its own sector, so its events are searched and judged as such.
  { name: "Cybersecurity", keywords: ["cyber", "infosec", "information security", "homeland security", "data protection", "identity security", "nullcon", "c0c0n", "bsides"], query: 'India cybersecurity OR "cyber security" OR infosec summit OR conference OR expo' },
  { name: "Space", keywords: ["space", "satellite", "rocket", "isro", "in-space", "launch vehicle"], query: "India space OR satellite OR ISRO expo OR conclave OR summit" },
  { name: "Defence and aerospace", keywords: ["defence", "defense", "aero", "aviation", "drone", "uav", "raksha", "suraksha", "military", "missile", "drdo", "dpsu", "idex", "homeland security"], query: "India defence OR raksha OR aerospace expo OR conclave OR exhibition OR show" },
  { name: "Batteries and storage", keywords: ["batter", "energy storage", "lithium"], query: "India battery energy storage expo OR show OR summit" },
  { name: "Renewables", keywords: ["solar", "renewable", "wind energy", "hydrogen", "energy transition", "power", "climate", "cleantech", "clean tech", "green energy"], query: "India renewable energy solar climate expo OR summit" },
  { name: "Semiconductors and electronics", keywords: ["semiconductor", "electronic", "pcb", "ems", "chip"], query: "India semiconductor electronics expo OR summit" },
  { name: "Robotics and deep tech", keywords: ["robot", "automation", "deep tech", "deeptech", "quantum"], query: "India robotics automation expo OR summit" },
  { name: "Water", keywords: ["water", "wastewater"], query: "India water treatment expo OR summit" },
  { name: "Recycling", keywords: ["recycl", "waste", "circular"], query: "India recycling circular economy expo OR summit" },
  { name: "Mobility and auto components", keywords: ["electric vehicle", "ev", "mobility", "auto"], query: "India EV mobility auto expo OR show" },
  { name: "Industrials and manufacturing", keywords: ["machine tool", "engineering", "manufactur", "capital goods", "industrial"], query: "India manufacturing industrial machinery expo OR summit" },
  // 2026-12-11: the advanced parts of industrials, the ones VC and PE back (and our P1 deals sit in). Industrials stays flagship-only.
  { name: "Advanced manufacturing", keywords: ["precision engineering", "precision component", "additive", "3d print", "specialty chemical", "speciality chemical", "advanced material", "composite", "thermal management", "industrial cooling", "power electronic", "power quality", "motion control", "industrial automation"], query: 'India "advanced manufacturing" OR "precision engineering" OR "specialty chemicals" OR "additive manufacturing" OR "power electronics" summit OR expo OR conference' },
  { name: "Logistics", keywords: ["logistic", "warehous", "supply chain"], query: "India logistics warehousing expo OR show" },
  { name: "Fintech", keywords: ["fintech", "banking", "payments"], query: "India fintech summit OR festival OR conclave" },
  { name: "Consumer", keywords: ["retail", "d2c", "franchise", "consumer"], query: "India D2C retail consumer brands expo OR summit" },
];

/** Top priority to start with (SPEC §15.14, 2026-11-04). The team changes this per sector in the Events tab. */
export const PRIORITY_SECTORS: ReadonlySet<string> = new Set([
  "Data centres and digital infrastructure",
  "AI and software",
  "Semiconductors and electronics",
  "Defence and aerospace",
  "Space",
  "Healthcare and life sciences",
  "Cybersecurity",
  "Advanced manufacturing",
]);

/** What counts in each sector, for the AI filter. A sector without one is judged on its name. */
export const SECTOR_FOCUS: Record<string, string> = {
  "Data centres and digital infrastructure": "AI infrastructure: data centres, cloud, GPU compute, colocation, interconnect, and power and cooling for data centres. Not telecom retail or handsets.",
  "AI and software": "AI and enterprise software that companies build and sell. Not ERP, IoT or IT vendor and dealer fairs.",
  "Semiconductors and electronics": "Chip design, fabs and packaging, electronics manufacturing (EMS) and components. Not consumer electronics or appliance fairs.",
  "Defence and aerospace":
    "Defence manufacturing, aerospace, drones and defence tech. 'Raksha' is Hindi for defence. Includes national-scale expos run by the Ministry of Defence or a state government (e.g. Raksha Expo, Hyderabad), even a first edition or one held alongside a state investment summit, when DRDO, DPSUs (HAL, BEL, BDL) or major private defence firms take part. Not aircraft interiors or airline services.",
  Cybersecurity:
    "Cyber security, information security, identity, data protection and homeland security tech: national conferences and expos where security vendors, CISOs and investors meet (e.g. Nullcon Goa, c0c0n Kochi, DSCI's Annual Information Security Summit, CyberSec India Expo, Homeland Security Expo India). Not fire safety, CCTV dealer or physical security guard fairs.",
  Space: "Launch, satellites and space tech, including ISRO, IN-SPACe and state space-policy expos.",
  "Healthcare and life sciences": "Pharma innovation (drug discovery, biotech, complex generics), CDMO / CRDMO and contract research, APIs, and medtech innovation. Not ayurveda, wellness, health tourism, nutraceuticals, hospital supply or medical equipment dealer fairs, or pharma packaging.",
  "Industrials and manufacturing": "Only the national flagship shows, such as IMTEX. Not city or regional machinery fairs. Advanced manufacturing has its own sector.",
  "Advanced manufacturing":
    "The advanced parts of industrials that VC and PE back: precision engineering and components (aerospace, defence, electronics grade), additive manufacturing, specialty chemicals and advanced materials (composites, coatings), thermal management and industrial cooling, power electronics and power quality equipment, industrial automation and motion control. National shows, conferences and summits only. Not general machinery, tools, hardware, fasteners, packaging, plastics, or city and regional engineering fairs.",
  Consumer: "Consumer brands and D2C. Not consumer electronics or mobile handset fairs.",
};

/**
 * The code's check after the AI (2026-11-17): sector expos and networking events are kept only when they are the top
 * events of their category (TOP). Investment bank conferences and family office forums are their own category.
 * Priority sectors (2026-12-05, after Raksha Expo was missed): every major sector expo is kept, not only the flagship,
 * as the `EventSector.priority` column always promised. Networking stays TOP-only.
 */
export function keepFound(v: { kind: string; tier: string; sector?: string | null }, prioritySectors: ReadonlySet<string> = new Set()): boolean {
  if (v.kind === "BANKER" || v.kind === "FAMILY_OFFICE" || v.kind === "OWN" || v.tier === "TOP") return true;
  return v.kind === "SECTOR_EXPO" && !!v.sector && prioritySectors.has(v.sector);
}

/**
 * One-time update of sectors already in the database (2026-12-05). Starter sectors are only inserted once, so new
 * keywords and searches in STARTER_SECTORS never reached the live rows. Keywords are added, never removed; the search is
 * replaced only if it is still the old starter one, so a search the team changed is left alone.
 */
export const SECTOR_UPDATES: { name: string; oldQuery: string }[] = [
  { name: "Defence and aerospace", oldQuery: "India defence aerospace expo OR show OR conclave drone" },
  { name: "Space", oldQuery: "India space expo OR conclave OR summit" },
];

export function updatedSector(row: { name: string; keywords: string[]; query: string | null }): { keywords: string[]; query: string | null } | null {
  const upd = SECTOR_UPDATES.find((u) => u.name === row.name);
  const starter = STARTER_SECTORS.find((s) => s.name === row.name);
  if (!upd || !starter) return null;
  const keywords = [...new Set([...row.keywords, ...starter.keywords])];
  const query = row.query === upd.oldQuery ? starter.query : row.query;
  if (keywords.length === row.keywords.length && query === row.query) return null;
  return { keywords, query };
}

/**
 * Sectors with little or no VC money behind them (the Funding tab, Sep–Nov 2026): switched off, so they are not
 * searched. The team can switch them back on in Sectors we track.
 */
export const NO_VC_TRACTION = ["Water", "Recycling"] as const;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Matches a listing against keywords. Short words must match whole: "ev", not "every". */
export function sectorRegex(sectors: Pick<SectorSetup, "keywords">[]): RegExp {
  const words = [...new Set(sectors.flatMap((s) => s.keywords))].map((k) => (k.length <= 3 ? `${escape(k)}\\b` : escape(k)));
  return words.length ? new RegExp(`\\b(${words.join("|")})`, "i") : /$^/;
}

/** Scanned for sector headlines once a month. Free. */
export const FUNDING_QUERIES = [
  "India startup raises Series A funding",
  "India startup raises Series B OR Series C funding",
  "India startup seed round funding raises",
  "India private equity invests stake growth round",
  "India startups weekly funding roundup",
  "India startup monthly funding report sector",
  "EY IVCA PE/VC report India sector",
  "India venture capital fund launches focus sectors",
] as const;

export const MAX_HEADLINES = 150;
/** Headlines a new sector needs behind it */
export const MIN_EVIDENCE = 4;
export const MAX_NEW_SECTORS = 2;
export const LISTINGS_READ = "events:listings-read:v1";
export const FUNDING_LAST = "events:funding:last";

/** Asset classes and fields outside what the fund backs: however much money goes there, they aren't tracked. */
const NOT_FOR_US = /real estate|property|construction|road|highway|\bports?\b|hospitality|hotel|sport|media|entertainment|gaming|wedding|crypto|betting|agri|food/i;

export interface SectorProposal {
  name: string;
  keywords: string[];
  query: string;
  why: string;
  evidence_keys: string[];
}

const wordsOf = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4);

/**
 * The code's check on the AI's suggestions: every suggestion needs real headlines behind it, must be something the
 * fund could back, and must not overlap a sector already listed, including ones the team switched off.
 */
export function vetProposals(proposals: SectorProposal[], existing: Pick<SectorSetup, "name" | "keywords">[], headlineKeys: Set<string>): (SectorSetup & { why: string })[] {
  const taken = existing.map((e) => ({ name: e.name, words: wordsOf(e.name) }));
  const usedKeywords = new Set(existing.flatMap((e) => e.keywords));
  const out: (SectorSetup & { why: string })[] = [];
  for (const p of proposals) {
    const name = p.name.trim().slice(0, 60);
    if (name.length < 3 || NOT_FOR_US.test(name)) continue;
    if (new Set(p.evidence_keys.filter((k) => headlineKeys.has(k))).size < MIN_EVIDENCE) continue;
    const words = wordsOf(name);
    if (taken.some((t) => isDuplicateName(t.name, name) || t.words.some((w) => words.includes(w)))) continue;
    const keywords = [...new Set(p.keywords.map((k) => k.trim().toLowerCase()))].filter((k) => /^[a-z0-9][a-z0-9 &-]{1,29}$/.test(k) && !usedKeywords.has(k)).slice(0, 8);
    if (!keywords.length) continue;
    const query = p.query.trim().length >= 5 && p.query.length <= 120 ? p.query.trim() : `India ${name} expo OR summit`;
    out.push({ name, keywords, query, why: p.why.trim().slice(0, 300) });
    taken.push({ name, words });
    keywords.forEach((k) => usedKeywords.add(k));
    if (out.length === MAX_NEW_SECTORS) break;
  }
  return out;
}

export interface FundingSnapshot {
  at: string;
  summary: string;
  top: { name: string; deals: number }[];
  added: string[];
}

/** Keeps sectors with real headlines behind them, most deals first. */
export function rankSectors(sectors: { name: string; keys: string[] }[], headlineKeys: Set<string>): FundingSnapshot["top"] {
  return sectors
    .map((s) => ({ name: s.name.trim().slice(0, 60), deals: new Set(s.keys.filter((k) => headlineKeys.has(k))).size }))
    .filter((s) => s.name && s.deals > 0)
    .sort((a, b) => b.deals - a.deals || a.name.localeCompare(b.name))
    .slice(0, 10);
}

/** The monthly message for the PE Events group. */
export function fundingText(s: Pick<FundingSnapshot, "summary" | "top" | "added">): string {
  const blocks = [
    "📈 *WHERE THE MONEY WENT*\nLast 30 days of funding headlines",
    s.summary,
    s.top.slice(0, 6).map((t) => `• ${t.name}: ${t.deals} ${t.deals === 1 ? "deal" : "deals"}`).join("\n"),
    s.added.length ? `🆕 Now tracking events for: ${s.added.join(", ")}. Switch off in the Events tab if not useful.` : "",
  ];
  return blocks.filter(Boolean).join("\n\n");
}

/** From 10:00 IST on any day: the check itself runs once a month. */
export const isFundingCheckDue = (hour: number) => hour >= 10;

// ─── Hot funding themes put on the events radar (SPEC §15.15, 2026-12-11) ───────────────────────────────────────

/** Deals or money in Indian equity rounds over 90 days (Funding tab) that make a theme hot. */
export const HOT_DEALS = 10;
export const HOT_USD_M = 250;
export const HOT_DAYS = 90;

/** Sub-sectors that have their own events sector, checked before the funding sector. */
const SUB_TO_EVENT: [RegExp, string][] = [
  [/cyber/i, "Cybersecurity"],
  [/space|satellite/i, "Space"],
  [/semiconductor|chip|electronics manufacturing/i, "Semiconductors and electronics"],
  [/data.centre|ai models and infrastructure/i, "Data centres and digital infrastructure"],
  [/batter|storage/i, "Batteries and storage"],
  [/recycl|circular/i, "Recycling"],
  [/precision engineering|specialty chemicals|advanced materials|industrial automation|power quality|thermal/i, "Advanced manufacturing"],
  [/robot|automation|quantum|photonic/i, "Robotics and deep tech"],
];

const SECTOR_TO_EVENT: Record<string, string | null> = {
  "AI and enterprise software": "AI and software",
  "Consumer brands": "Consumer",
  "Consumer tech and commerce": "Consumer",
  "Healthcare and life sciences": "Healthcare and life sciences",
  Fintech: "Fintech",
  "Deep tech and semiconductors": "Robotics and deep tech",
  "Defence and aerospace": "Defence and aerospace",
  "Energy and power": "Renewables",
  "Manufacturing and industrials": "Industrials and manufacturing",
  "Mobility and EV": "Mobility and auto components",
  "Logistics and B2B commerce": "Logistics",
  "Education and skilling": "Education and skilling",
  "Agri and food systems": "Agri and food tech",
  // Asset classes, not what this fund backs (§15.15)
  "Real estate and construction": null,
  Other: null,
};

/** Events sectors that exist only once their funding theme turns hot. */
export const THEME_SETUPS: SectorSetup[] = [
  { name: "Education and skilling", keywords: ["edtech", "education", "skilling", "upskilling"], query: "India edtech OR education OR skilling summit OR conclave" },
  { name: "Agri and food tech", keywords: ["agritech", "agri tech", "agri-tech", "food tech", "foodtech", "aquaculture", "alt protein"], query: "India agritech OR foodtech summit OR conclave OR expo" },
];

/** The events sector a Funding tab round belongs to, or null (asset classes, Other). A new funding sector counts by its own name. */
export function eventSectorFor(sector: string, subSector: string | null): string | null {
  const sub = subSector ? SUB_TO_EVENT.find(([re]) => re.test(subSector))?.[1] : undefined;
  if (sub) return sub;
  return sector in SECTOR_TO_EVENT ? SECTOR_TO_EVENT[sector] : sector;
}

export interface ThemeCount {
  sector: string;
  subSector: string | null;
  deals: number;
  usdM: number;
}

/** Events sectors whose funding is hot: at least HOT_DEALS rounds or HOT_USD_M, most deals first. */
export function hotThemes(rows: ThemeCount[]): { name: string; deals: number; usdM: number }[] {
  const by = new Map<string, { deals: number; usdM: number }>();
  for (const r of rows) {
    const name = eventSectorFor(r.sector, r.subSector);
    if (!name || name === "Multi-sector") continue;
    const t = by.get(name) ?? { deals: 0, usdM: 0 };
    t.deals += r.deals;
    t.usdM += r.usdM;
    by.set(name, t);
  }
  return [...by]
    .map(([name, t]) => ({ name, deals: t.deals, usdM: Math.round(t.usdM) }))
    .filter((t) => t.deals >= HOT_DEALS || t.usdM >= HOT_USD_M)
    .sort((a, b) => b.deals - a.deals || b.usdM - a.usdM);
}

/** Who set each sector's priority from funding, kept in AppSetting so the team's own switches are never undone. */
export interface HotState {
  at: string | null;
  /** Sectors the tracker made priority because their funding is hot */
  auto: string[];
  /** Sectors the team took priority off after the tracker set it: never set again */
  off: string[];
  hot: { name: string; deals: number; usdM: number }[];
  /** Sectors our own deals hold (P1 in the pipeline, portfolio), counts only */
  held?: { name: string; p1: number; invested: number }[];
}

/**
 * What to change: `on` become priority (and `create` are added first), `cool` lose the priority the tracker gave them.
 * Base priority sectors, switched-off sectors and the team's own choices are left alone.
 */
export function planHot(
  hot: { name: string; deals: number; usdM: number }[],
  rows: { name: string; enabled: boolean; priority: boolean }[],
  prev: Pick<HotState, "auto" | "off">,
): { on: string[]; create: string[]; cool: string[]; auto: string[]; off: string[] } {
  const off = [...prev.off];
  const auto: string[] = [];
  for (const n of prev.auto) {
    const r = rows.find((x) => x.name === n);
    if (r && !r.priority) off.push(n); // the team switched it off
    else if (r) auto.push(n);
  }
  const hotNames = new Set(hot.map((h) => h.name));
  const cool = auto.filter((n) => !hotNames.has(n));
  const kept = auto.filter((n) => hotNames.has(n));
  const on: string[] = [];
  const create: string[] = [];
  for (const h of hot) {
    if (off.includes(h.name) || kept.includes(h.name)) continue;
    const r = rows.find((x) => x.name === h.name);
    if (!r) create.push(h.name);
    else if (!r.enabled || r.priority) continue;
    on.push(h.name);
  }
  return { on, create, cool, auto: [...kept, ...on], off: [...new Set(off)] };
}

// ─── Our own deals keep a sector on the radar (SPEC §15.15, 2026-12-12) ────────────────────────────────────────

/** P1 deals in the pipeline, or portfolio companies, that keep an events sector priority by themselves. */
export const HELD_P1 = 2;
export const HELD_INVESTED = 2;

/** Pipeline sub-sectors (free text) that have their own events sector, checked before the pipeline sector. */
const PIPE_SUB_TO_EVENT: [RegExp, string][] = [
  [/cyber/i, "Cybersecurity"],
  // Before space and data centres: "precision components for defence & space" is advanced manufacturing
  [/precision|specialty chem|speciality chem|advanced material|composite|additive|3d print|industrial cooling|thermal|power quality|power electronic|industrial automation|motion control/i, "Advanced manufacturing"],
  [/data.?cent/i, "Data centres and digital infrastructure"],
  [/batter|energy storage/i, "Batteries and storage"],
  [/space|satellite/i, "Space"],
  [/semiconductor|chip/i, "Semiconductors and electronics"],
  [/robot|quantum/i, "Robotics and deep tech"],
];

/** Pipeline sectors (dashboard) to events sectors. Null: not followed for events (asset classes, general industrials). */
const PIPE_TO_EVENT: Record<string, string | null> = {
  "EV & Charging": "Mobility and auto components",
  "Automotive Component": "Mobility and auto components",
  "Technology & SaaS": "AI and software",
  Consumer: "Consumer",
  "Consumer Internet & E-commerce": "Consumer",
  "Defence, Aerospace & Drones": "Defence and aerospace",
  "MedTech & Diagnostics": "Healthcare and life sciences",
  "Healthcare & Pharma": "Healthcare and life sciences",
  "Energy Transition": "Renewables",
  "Financial Services & Fintech": "Fintech",
  "Telecom & Data Centres": "Data centres and digital infrastructure",
  "Water Infrastructure": "Water",
  "Electronics & Semiconductors": "Semiconductors and electronics",
  "Space Tech": "Space",
  Recycling: "Recycling",
  "Logistics & Supply Chain": "Logistics",
  "Chemicals & Materials": "Advanced manufacturing",
  // Only their advanced sub-sectors count (matched above): general industrials don't make a sector priority
  "Industrial Products": null,
  Manufacturing: null,
  Packaging: null,
  "Metals & Mining": null,
  "Infrastructure & EPC": null,
  "Real Estate & Hospitality": null,
};

/** The events sector a pipeline company belongs to, or null. */
export function eventSectorForDeal(sector: string | null, subSector: string | null): string | null {
  const sub = subSector ? PIPE_SUB_TO_EVENT.find(([re]) => re.test(subSector))?.[1] : undefined;
  if (sub) return sub;
  return sector ? (PIPE_TO_EVENT[sector] ?? null) : null;
}

/** Events sectors our own deals hold: at least HELD_P1 P1 deals in the pipeline or HELD_INVESTED portfolio companies. */
export function heldByDeals(rows: { sector: string | null; subSector: string | null; p1: boolean; invested: boolean }[]): { name: string; p1: number; invested: number }[] {
  const by = new Map<string, { p1: number; invested: number }>();
  for (const r of rows) {
    const name = eventSectorForDeal(r.sector, r.subSector);
    if (!name) continue;
    const t = by.get(name) ?? { p1: 0, invested: 0 };
    if (r.p1) t.p1++;
    if (r.invested) t.invested++;
    by.set(name, t);
  }
  return [...by]
    .map(([name, t]) => ({ name, ...t }))
    .filter((t) => t.p1 >= HELD_P1 || t.invested >= HELD_INVESTED)
    .sort((a, b) => b.p1 - a.p1 || b.invested - a.invested || a.name.localeCompare(b.name));
}
