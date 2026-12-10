// Funding sectors, sub-sectors and business models (SPEC §15.16.1): the seed list, name rules, tag checks and the
// monthly review rules. Pure: no React or Prisma, so it can be unit-tested. Sectors live in the database; nothing here
// may assume a sector count or a sector name except "Other".

export const REGIONS = ["IN", "US"] as const;
export type Region = (typeof REGIONS)[number];

export const OTHER = "Other";

/** The Funding tab's region from a query string ("?view=funding&region=us"); India is the default. */
export const regionFromQuery = (query: string): Region => (new URLSearchParams(query).get("region")?.toLowerCase() === "us" ? "US" : "IN");
/** The query string for the Funding tab in a region, with its period when one was picked (SPEC §15.16.2). */
export const fundingQuery = (region: Region, period: string | null = null) =>
  `?view=funding${region === "US" ? "&region=us" : ""}${period ? `&period=${encodeURIComponent(period)}` : ""}`;

/** Colour tokens (globals.css --fs-<slug>). Seeded sectors take the first 15; a new sector takes the next free one. */
export const FS_TOKENS = ["con", "med", "fin", "ai", "hc", "mfg", "en", "def", "ev", "dt", "log", "agri", "edu", "re", "oth", "x1", "x2", "x3", "x4"] as const;
export const nextFreeToken = (used: string[]): string | null => FS_TOKENS.find((t) => t !== "oth" && !used.includes(t)) ?? null;

const ICON = {
  bag: "M6 8h12l1 13H5L6 8zM9 8V6a3 3 0 0 1 6 0v2",
  phone: "M8 3h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM11 18h2",
  bank: "M3 10l9-6 9 6M5 10v8M10 10v8M14 10v8M19 10v8M3 20h18",
  chip: "M9 3v2M15 3v2M9 19v2M15 19v2M3 9h2M3 15h2M19 9h2M19 15h2M7 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM9 9h6v6H9z",
  cross: "M10 4h4v6h6v4h-6v6h-4v-6H4v-4h6z",
  factory: "M3 21V9l6 4V9l6 4V5h6v16H3zM7 17h2M12 17h2M17 17h1",
  bolt: "M13 3L5 13h6l-1 8 8-10h-6l1-8z",
  shield: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z",
  car: "M5 16l1.5-6a2 2 0 0 1 1.9-1.5h7.2a2 2 0 0 1 1.9 1.5L19 16M4 16h16v3H4zM7 19v1M17 19v1",
  rocket: "M5 19l3-1 1-3M14 4c3-1 5-1 6 0 1 1 1 3 0 6l-7 7-6-6 7-7zM15 9h.01",
  truck: "M2 7h12v10H2zM14 10h4l3 3v4h-7zM6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
  leaf: "M12 21V11M12 11c0-4 3-7 8-7 0 5-3 7-8 7zM12 14c0-3-2.5-5-7-5 0 4 2.5 5 7 5z",
  cap: "M2 9l10-5 10 5-10 5-10-5zM6 11v5c3 2 9 2 12 0v-5",
  building: "M5 21V5a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v16M15 10h3a1 1 0 0 1 1 1v10M3 21h18M9 8h2M9 12h2M9 16h2",
  grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  spark: "M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6",
};
/** The icon for a sector added later (by an Admin applying a proposal). */
export const NEW_SECTOR_ICON = ICON.spark;

/** The 14 sectors plus "Other" the database is seeded with, in display order, with their sub-sectors. */
export const SEED_TAXONOMY: { name: string; slug: string; icon: string; subs: string[] }[] = [
  { name: "Consumer brands", slug: "con", icon: ICON.bag, subs: ["Food, beverage and nutrition", "Beauty and personal care", "Fashion and accessories", "Home, lifestyle and pet", "Restaurants and retail chains"] },
  { name: "Consumer tech and commerce", slug: "med", icon: ICON.phone, subs: ["Quick commerce and e-pharmacy", "Marketplaces and e-commerce", "Consumer apps and media", "Travel and local services"] },
  { name: "Fintech", slug: "fin", icon: ICON.bank, subs: ["Lending", "Payments", "Wealth and broking", "Insurtech", "Crypto and digital assets"] },
  { name: "AI and enterprise software", slug: "ai", icon: ICON.chip, subs: ["AI agents and copilots", "Vertical SaaS and AI apps", "AI models and infrastructure", "Developer tools and data", "Cybersecurity"] },
  { name: "Healthcare and life sciences", slug: "hc", icon: ICON.cross, subs: ["Biotech and therapeutics", "Pharma and CDMO", "Medical devices", "Care delivery and diagnostics", "Healthtech and telehealth"] },
  { name: "Manufacturing and industrials", slug: "mfg", icon: ICON.factory, subs: ["Precision engineering and components", "Specialty chemicals and materials", "Electronics manufacturing", "Industrial automation", "Packaging and plastics"] },
  { name: "Energy and power", slug: "en", icon: ICON.bolt, subs: ["Solar and renewables", "Batteries and storage", "Grid and T&D equipment", "Data-centre power and cooling", "Recycling and circularity"] },
  { name: "Defence and aerospace", slug: "def", icon: ICON.shield, subs: ["Drones and counter-drone", "Munitions and guided weapons", "Defence electronics", "Aerospace components", "Space and satellites"] },
  { name: "Mobility and EV", slug: "ev", icon: ICON.car, subs: ["EV makers", "EV components", "Charging and swapping", "Fleets and mobility services"] },
  { name: "Deep tech and semiconductors", slug: "dt", icon: ICON.rocket, subs: ["Semiconductors and chip design", "Robotics and physical AI", "Photonics and quantum", "Advanced materials"] },
  { name: "Logistics and B2B commerce", slug: "log", icon: ICON.truck, subs: ["Freight and trucking", "Warehousing and fulfilment", "B2B marketplaces and distribution", "Supply chain software"] },
  { name: "Agri and food systems", slug: "agri", icon: ICON.leaf, subs: ["Farm inputs and marketplaces", "Food ingredients and processing", "Aquaculture and animal health", "Alt protein and food tech"] },
  { name: "Education and skilling", slug: "edu", icon: ICON.cap, subs: ["Test prep and K-12", "Higher education and upskilling", "Vocational skilling"] },
  { name: "Real estate and construction", slug: "re", icon: ICON.building, subs: ["Proptech", "Construction tech and materials", "Co-living and hospitality"] },
  { name: OTHER, slug: "oth", icon: ICON.grid, subs: [] },
];

/** Sector names used before §15.16.1, shown under the sector they became until the retag script rewrites them. */
export const LEGACY_SECTORS: Record<string, string> = {
  "AI and software": "AI and enterprise software",
  Consumer: "Consumer brands",
  Healthcare: "Healthcare and life sciences",
  "Energy transition": "Energy and power",
  "Deep tech and space": "Deep tech and semiconductors",
  Defence: "Defence and aerospace",
  Logistics: "Logistics and B2B commerce",
  Agritech: "Agri and food systems",
  Edtech: "Education and skilling",
  "Real estate and proptech": "Real estate and construction",
  "Media and gaming": "Consumer tech and commerce",
};

export const BUSINESS_MODELS = [
  "D2C brand",
  "Consumer app or platform",
  "Marketplace",
  "Software (SaaS)",
  "AI model or infrastructure",
  "Hardware product",
  "Manufacturing and materials",
  "Biotech and therapeutics",
  "Medical device",
  "Financial services and lending",
  "Services and projects",
  "Asset-heavy infrastructure",
  "Other",
] as const;
export type BusinessModel = (typeof BUSINESS_MODELS)[number];

export const INDIA_PULL = ["HIGH", "MEDIUM", "LOW"] as const;
export type IndiaPull = (typeof INDIA_PULL)[number];
export const INDIA_PULL_LABEL: Record<IndiaPull, string> = { HIGH: "High India pull", MEDIUM: "Medium India pull", LOW: "Low India pull" };

export const SUB_STATUSES = ["ACTIVE", "NEW", "RETIRED", "MERGED"] as const;
export type SubStatus = (typeof SUB_STATUSES)[number];
/** A sub-sector counts as new for this many days after it is first seen. */
export const NEW_DAYS = 60;

// ─── Names ───

/** A word keeps its case when it is an acronym or mixed case (AI, SaaS, CDMO, T&D, K-12); others go lower case. */
const keepsCase = (w: string) => /[A-Z]/.test(w.slice(1)) || /\d/.test(w);

/** Sentence case: first letter capital, other ordinary words lower case. */
export function sentenceCase(s: string): string {
  const words = s.split(" ").map((w) => (keepsCase(w) ? w : w.toLowerCase()));
  const first = words[0] ?? "";
  if (first) words[0] = first.charAt(0).toUpperCase() + first.slice(1);
  return words.join(" ");
}

/**
 * A sub-sector name as stored: trimmed, single spaces, " & " written "and", sentence case, at most 5 words ("Other
 * in <sector>" aside). Null when empty or too long.
 */
export function normSubSector(raw: string): string | null {
  const s = raw
    .normalize("NFKC")
    .replace(/\s+&\s+/g, " and ")
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.;:,]+$/, "");
  if (!s || s.length > 60) return null;
  if (s.split(" ").length > 5 && !/^other in /i.test(s)) return null;
  return sentenceCase(s);
}

/** What makes two names the same sub-sector: case, "&"/"and", punctuation and singular/plural ignored. */
export function subKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (w.length > 3 && w.endsWith("ies") ? w.slice(0, -3) + "y" : w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w))
    .join(" ");
}

/** The sub-sector a round goes to when nothing fits: "Other in fintech", "Other in AI and enterprise software". */
export function otherSub(sector: string): string {
  if (sector === OTHER) return OTHER;
  const lead = /^[A-Z][A-Z]/.test(sector) ? sector : sector.charAt(0).toLowerCase() + sector.slice(1);
  return `Other in ${lead}`;
}
export const isOtherSub = (name: string | null | undefined) => !!name && (name === OTHER || name.startsWith("Other in "));

// ─── The taxonomy as stored ───

export interface TaxSector {
  id: string;
  name: string;
  slug: string;
  icon: string;
  status: string;
  mergedInto: string | null;
  locked: boolean;
  order: number;
}
export interface TaxSub {
  id: string;
  name: string;
  sectorId: string;
  status: string;
  mergedInto: string | null;
  parentId: string | null;
  locked: boolean;
  /** ISO date */
  firstSeen: string;
  createdBy: string;
}
export interface Taxonomy {
  sectors: TaxSector[];
  subs: TaxSub[];
}

/** The seed list as a taxonomy (ids are the names): used before the database is seeded, and by the seed itself. */
export function seedTaxonomy(firstSeen = "2026-12-01"): Taxonomy {
  const sectors = SEED_TAXONOMY.map((s, i): TaxSector => ({ id: s.name, name: s.name, slug: s.slug, icon: s.icon, status: "ACTIVE", mergedInto: null, locked: s.name === OTHER, order: s.name === OTHER ? 1000 : i }));
  const subs = SEED_TAXONOMY.flatMap((s) =>
    [...s.subs, otherSub(s.name)].map((n): TaxSub => ({ id: `${s.name}|${n}`, name: n, sectorId: s.name, status: "ACTIVE", mergedInto: null, parentId: null, locked: isOtherSub(n), firstSeen, createdBy: "SEED" })),
  );
  return { sectors, subs };
}

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86_400_000);
const addDays = (iso: string, n: number) => new Date(Date.parse(iso + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);

/** A NEW sub-sector becomes ACTIVE once it is more than 60 days old. */
export function subStatus(s: Pick<TaxSub, "status" | "firstSeen">, today: string): SubStatus {
  const st = (SUB_STATUSES as readonly string[]).includes(s.status) ? (s.status as SubStatus) : "ACTIVE";
  return st === "NEW" && daysBetween(s.firstSeen, today) > NEW_DAYS ? "ACTIVE" : st;
}

/** Active sectors in display order, "Other" last. */
export function activeSectors(t: Taxonomy): TaxSector[] {
  return t.sectors.filter((s) => s.status === "ACTIVE").sort((a, b) => Number(a.name === OTHER) - Number(b.name === OTHER) || a.order - b.order || a.name.localeCompare(b.name));
}

/** Sub-sectors a round can be tagged with in a sector (ACTIVE and NEW), "Other in" last. */
export function liveSubs(t: Taxonomy, sectorName: string): TaxSub[] {
  const sec = t.sectors.find((s) => s.name === sectorName);
  if (!sec) return [];
  return t.subs.filter((s) => s.sectorId === sec.id && (s.status === "ACTIVE" || s.status === "NEW")).sort((a, b) => Number(isOtherSub(a.name)) - Number(isOtherSub(b.name)));
}

/** The current sector for a stored name: merged sectors follow their target, old names map, anything else is "Other". */
export function resolveSector(name: string, t: Taxonomy): string {
  let cur = t.sectors.find((s) => s.name === name) ?? t.sectors.find((s) => s.name === LEGACY_SECTORS[name]);
  for (let i = 0; cur && cur.status === "MERGED" && i < 5; i++) cur = t.sectors.find((s) => s.id === cur?.mergedInto);
  return cur && cur.status === "ACTIVE" ? cur.name : OTHER;
}

/**
 * The current sub-sector for a stored one, within its current sector: merged ones follow their target, retired ones
 * and names not on the list show as "Other in <sector>". Null stays null (not yet tagged).
 */
export function resolveSub(sector: string, sub: string | null, t: Taxonomy): string | null {
  if (!sub) return null;
  const sec = t.sectors.find((s) => s.name === sector);
  if (!sec) return otherSub(sector);
  const k = subKey(sub);
  let cur = t.subs.find((s) => s.sectorId === sec.id && subKey(s.name) === k) ?? t.subs.find((s) => subKey(s.name) === k && t.sectors.find((x) => x.id === s.sectorId)?.status === "MERGED");
  for (let i = 0; cur && cur.status === "MERGED" && i < 5; i++) cur = t.subs.find((s) => s.id === cur?.mergedInto);
  if (!cur || cur.status === "RETIRED" || cur.status === "MERGED") return otherSub(sector);
  return cur.sectorId === sec.id ? cur.name : otherSub(sector);
}

// ─── Tags from the model ───

export interface RawTags {
  sector: string;
  subSector?: string | null;
  businessModel?: string | null;
  hq?: string | null;
  indiaPull?: string | null;
  indiaNote?: string | null;
}
export interface Tags {
  sector: string;
  subSector: string;
  businessModel: BusinessModel | null;
  hq: string | null;
  indiaPull: IndiaPull | null;
  indiaNote: string | null;
}

/** An India note: at most 14 words and never a figure; anything else is dropped. */
export function cleanIndiaNote(s: string | null | undefined): string | null {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  if (!t || /\d/.test(t) || t.split(" ").length > 14) return null;
  return t.replace(/\s*[–—]\s*/g, ", ");
}

/**
 * The model's tags, checked: a sector or sub-sector not on the current list, a business model or India pull outside
 * its list, are refused (the sector becomes "Other", the sub-sector "Other in <sector>", the rest null), never guessed.
 */
export function cleanTags(raw: RawTags, t: Taxonomy, region: Region): Tags {
  const sec = activeSectors(t).find((s) => s.name === raw.sector.trim());
  const sector = sec ? sec.name : OTHER;
  const want = subKey(raw.subSector ?? "");
  const sub = want ? liveSubs(t, sector).find((s) => subKey(s.name) === want) : undefined;
  const bm = (BUSINESS_MODELS as readonly string[]).includes(raw.businessModel ?? "") ? (raw.businessModel as BusinessModel) : null;
  const us = region === "US";
  const pull = us && (INDIA_PULL as readonly string[]).includes(raw.indiaPull ?? "") ? (raw.indiaPull as IndiaPull) : null;
  const hq = us ? (raw.hq ?? "").replace(/\s+/g, " ").trim() : "";
  return { sector, subSector: sub ? sub.name : otherSub(sector), businessModel: bm, hq: hq && hq.length <= 60 ? hq : null, indiaPull: pull, indiaNote: us ? cleanIndiaNote(raw.indiaNote) : null };
}

// ─── Sorting ───

/** India relevance: HIGH 0, MEDIUM 1, LOW 2, none 3. */
export const indiaRank = (p: string | null | undefined) => (p === "HIGH" ? 0 : p === "MEDIUM" ? 1 : p === "LOW" ? 2 : 3);

export type SortMode = "india" | "largest" | "newest";
export const SORT_LABELS: Record<SortMode, string> = { india: "India relevance first", largest: "Largest first", newest: "Newest first" };
type Sortable = { amountUsdM: number | null; date: string; indiaPull?: string | null; company: string };
const byAmount = (a: Sortable, b: Sortable) => (a.amountUsdM == null ? 1 : 0) - (b.amountUsdM == null ? 1 : 0) || (b.amountUsdM ?? 0) - (a.amountUsdM ?? 0);
const byDate = (a: Sortable, b: Sortable) => b.date.localeCompare(a.date);
/** India relevance first: India pull, then amount (undisclosed last), then newest. */
export function sortRounds<T extends Sortable>(rows: T[], mode: SortMode): T[] {
  const cmp =
    mode === "india"
      ? (a: T, b: T) => indiaRank(a.indiaPull) - indiaRank(b.indiaPull) || byAmount(a, b) || byDate(a, b) || a.company.localeCompare(b.company)
      : mode === "largest"
        ? (a: T, b: T) => byAmount(a, b) || byDate(a, b) || a.company.localeCompare(b.company)
        : (a: T, b: T) => byDate(a, b) || byAmount(a, b) || a.company.localeCompare(b.company);
  return [...rows].sort(cmp);
}

// ─── The monthly review ───

export interface ReviewDeal {
  id: string;
  /** Current names (resolved) */
  sector: string;
  subSector: string;
  date: string;
  edited: boolean;
}
export type ReviewChange =
  | { kind: "SPLIT"; sector: string; sub: string; rounds: number; share: number }
  | { kind: "ADD"; sector: string; rounds: number }
  | { kind: "MERGE"; sector: string; from: string; into: string; counts: [number, number] }
  | { kind: "RETIRE"; sector: string; sub: string }
  | { kind: "SECTOR_PROPOSAL"; type: "SPLIT"; sector: string; shares: number[] }
  | { kind: "SECTOR_PROPOSAL"; type: "MERGE"; sector: string; shares: number[] }
  | { kind: "SECTOR_PROPOSAL"; type: "NEW"; sector: string; rounds: number; largest: number };

export const REVIEW = {
  splitMin: 12,
  splitShare: 0.35,
  addMin: 5,
  addDays: 60,
  mergeBelow: 3,
  minAgeDays: 60,
  bigShare: 0.3,
  smallShare: 0.02,
  minSectors: 10,
  maxSectors: 16,
  minSubs: 3,
  maxSubs: 6,
  maxChanges: 5,
  /** A month needs this many rounds before its sector shares mean anything */
  monthMin: 10,
} as const;

const monthOfISO = (d: string) => d.slice(0, 7);
function prevMonths(today: string, n: number): string[] {
  const out: string[] = [];
  let y = Number(today.slice(0, 4));
  let m = Number(today.slice(5, 7));
  for (let i = 0; i < n; i++) {
    m -= 1;
    if (m === 0) {
      m = 12;
      y -= 1;
    }
    out.push(`${y}-${String(m).padStart(2, "0")}`);
  }
  return out;
}
const pct1 = (x: number) => Math.round(x * 1000) / 10;

/**
 * What the monthly review would change, guardrails applied (SPEC §15.16.1). Splits and additions still need the
 * model to name the new sub-sectors; sector proposals are never applied here.
 */
export function reviewTaxonomy(t: Taxonomy, deals: ReviewDeal[], today: string): ReviewChange[] {
  const sectors = activeSectors(t);
  const since = (days: number) => addDays(today, -days);
  const in3 = deals.filter((d) => d.date >= since(91));
  const in6 = deals.filter((d) => d.date >= since(183));
  const in60 = deals.filter((d) => d.date >= since(REVIEW.addDays));
  const count = (list: ReviewDeal[], sector: string, sub?: string) => list.filter((d) => d.sector === sector && (sub === undefined || d.subSector === sub)).length;
  const age = (s: TaxSub) => daysBetween(s.firstSeen, today);

  const retire: ReviewChange[] = [];
  const merge: ReviewChange[] = [];
  const split: ReviewChange[] = [];
  const add: ReviewChange[] = [];
  for (const sec of sectors) {
    if (sec.locked && sec.name !== OTHER) continue;
    const named = liveSubs(t, sec.name).filter((s) => !isOtherSub(s.name));
    let size = named.length;
    // Retire: no round in 6 months (and around for at least 6 months).
    for (const s of named) {
      if (s.locked || age(s) < 183 || count(in6, sec.name, s.name) > 0) continue;
      if (size - 1 < REVIEW.minSubs) break;
      retire.push({ kind: "RETIRE", sector: sec.name, sub: s.name });
      size--;
    }
    const retired = new Set(retire.filter((c) => c.kind === "RETIRE" && c.sector === sec.name).map((c) => (c.kind === "RETIRE" ? c.sub : "")));
    // Merge: the two smallest that each had under 3 rounds in 6 months (one pair a sector a month).
    const small = named
      .filter((s) => !s.locked && !retired.has(s.name) && age(s) >= REVIEW.minAgeDays)
      .map((s) => ({ s, n: count(in6, sec.name, s.name) }))
      .filter((x) => x.n < REVIEW.mergeBelow)
      .sort((a, b) => a.n - b.n || a.s.name.localeCompare(b.s.name));
    let merged = false;
    if (small.length >= 2 && size - 1 >= REVIEW.minSubs) {
      const [a, b] = small;
      merge.push({ kind: "MERGE", sector: sec.name, from: a.s.name, into: b.s.name, counts: [a.n, b.n] });
      size--;
      merged = true;
    }
    // Split: at least 12 rounds in 3 months and over 35% of the sector's rounds (a merge first if at 6).
    const secRounds = count(in3, sec.name);
    for (const s of named) {
      if (s.locked || retired.has(s.name) || age(s) < REVIEW.minAgeDays) continue;
      const n = count(in3, sec.name, s.name);
      if (n < REVIEW.splitMin || !secRounds || n / secRounds <= REVIEW.splitShare) continue;
      if (size + 1 > REVIEW.maxSubs && !merged) continue;
      split.push({ kind: "SPLIT", sector: sec.name, sub: s.name, rounds: n, share: pct1(n / secRounds) });
      size++;
    }
    // Add: at least 5 rounds in 60 days in "Other in <sector>" (the model checks they share a theme).
    const inOther = count(in60, sec.name, otherSub(sec.name));
    if (sec.name !== OTHER && inOther >= REVIEW.addMin && size + 1 <= REVIEW.maxSubs) add.push({ kind: "ADD", sector: sec.name, rounds: inOther });
  }
  // At most 5 changes a month: retirements and merges first, then splits and additions.
  const changes = [...retire, ...merge, ...split, ...add].slice(0, REVIEW.maxChanges);

  // Sector proposals: never applied here.
  const proposals: ReviewChange[] = [];
  const share = (months: string[], sector: string) =>
    months.map((m) => {
      const all = deals.filter((d) => monthOfISO(d.date) === m);
      return all.length >= REVIEW.monthMin ? all.filter((d) => d.sector === sector).length / all.length : null;
    });
  const m3 = prevMonths(today, 3);
  const m6 = prevMonths(today, 6);
  for (const sec of sectors) {
    if (sec.locked || sec.name === OTHER) continue;
    const s3 = share(m3, sec.name);
    if (sectors.length < REVIEW.maxSectors && s3.every((x) => x != null && x > REVIEW.bigShare)) proposals.push({ kind: "SECTOR_PROPOSAL", type: "SPLIT", sector: sec.name, shares: s3.map((x) => pct1(x ?? 0)) });
    const s6 = share(m6, sec.name);
    if (sectors.length > REVIEW.minSectors && s6.every((x) => x != null && x < REVIEW.smallShare)) proposals.push({ kind: "SECTOR_PROPOSAL", type: "MERGE", sector: sec.name, shares: s6.map((x) => pct1(x ?? 0)) });
  }
  const otherN = count(in3, OTHER);
  const largest = Math.max(0, ...sectors.filter((s) => s.name !== OTHER).map((s) => count(in3, s.name)));
  if (sectors.length < REVIEW.maxSectors && otherN >= REVIEW.monthMin && otherN > largest) proposals.push({ kind: "SECTOR_PROPOSAL", type: "NEW", sector: OTHER, rounds: otherN, largest });
  return [...changes, ...proposals];
}

/** The reason line for a change, built from the numbers. */
export function reasonFor(c: ReviewChange): string {
  switch (c.kind) {
    case "SPLIT":
      return `${c.sub} had ${c.rounds} rounds in 3 months, ${c.share}% of ${c.sector}.`;
    case "ADD":
      return `${c.rounds} rounds in 60 days sat in ${otherSub(c.sector)}.`;
    case "MERGE":
      return `${c.from} and ${c.into} had ${c.counts[0]} and ${c.counts[1]} rounds in 6 months.`;
    case "RETIRE":
      return `${c.sub} had no round in 6 months.`;
    case "SECTOR_PROPOSAL":
      if (c.type === "SPLIT") return `${c.sector} held over 30% of rounds in each of the last 3 months (${c.shares.join("%, ")}%).`;
      if (c.type === "MERGE") return `${c.sector} held under 2% of rounds in each of the last 6 months.`;
      return `${c.rounds} rounds in 3 months sat in ${OTHER}, more than any sector (largest ${c.largest}).`;
  }
}

/**
 * New sub-sector names from the model, checked: each must pass `normSubSector`, not be an "Other" name, and not
 * repeat an existing name in the sector or another new one. Returns the cleaned names, or null if any fails.
 */
export function checkNewNames(names: string[], existing: string[]): string[] | null {
  const seen = new Set(existing.map(subKey));
  const out: string[] = [];
  for (const raw of names) {
    const n = normSubSector(raw);
    if (!n || isOtherSub(n) || /^other\b/i.test(n) || seen.has(subKey(n))) return null;
    seen.add(subKey(n));
    out.push(n);
  }
  return out;
}

/** Changes still allowed this month, given how many the review already applied. */
export const changesLeft = (appliedThisMonth: number) => Math.max(0, REVIEW.maxChanges - appliedThisMonth);
