// SEC Form D (SPEC §15.16.1): the EDGAR daily form index, a filing's primary_doc.xml, which filings are noise, and
// matching a filing to a news round. Pure: no network, so it can be unit-tested with made-up files.
import { fundingKey, sameCompany } from "./funding";

/** EDGAR's daily form index for a date: https://www.sec.gov/Archives/edgar/daily-index/2026/QTR4/form.20261202.idx */
export function formIndexUrl(dateISO: string): string {
  const y = dateISO.slice(0, 4);
  const q = Math.floor((Number(dateISO.slice(5, 7)) - 1) / 3) + 1;
  return `https://www.sec.gov/Archives/edgar/daily-index/${y}/QTR${q}/form.${dateISO.replace(/-/g, "")}.idx`;
}

/**
 * EDGAR's full form index for a date's quarter: every filing of the quarter so far, updated nightly. Used when the
 * daily index for a day is missing (2026-12-14: no daily index files were published after 4 Dec, while this one
 * listed every weekday's filings).
 */
export function fullIndexUrl(dateISO: string): string {
  const y = dateISO.slice(0, 4);
  const q = Math.floor((Number(dateISO.slice(5, 7)) - 1) / 3) + 1;
  return `https://www.sec.gov/Archives/edgar/full-index/${y}/QTR${q}/form.idx`;
}

export interface IndexEntry {
  form: string;
  company: string;
  cik: string;
  /** ISO date filed */
  date: string;
  /** 0001234567-26-000123 */
  accession: string;
}

/**
 * The rows of a daily or full form index. Columns are padded with spaces; company names may hold single spaces. The
 * daily index writes the date filed as 20261202, the full index as 2026-12-02.
 */
export function parseFormIndex(text: string): IndexEntry[] {
  const out: IndexEntry[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^(.+?)\s{2,}(.+?)\s+(\d{1,10})\s+(\d{8}|\d{4}-\d{2}-\d{2})\s+(edgar\/data\/\S+?\/([\d-]{20})\.txt)\s*$/.exec(line);
    if (!m) continue;
    const d = m[4].replace(/-/g, "");
    out.push({ form: m[1].trim(), company: m[2].trim(), cik: String(Number(m[3])), date: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`, accession: m[6] });
  }
  return out;
}
/**
 * One day's rows from a quarter's full index. "none": later days are listed but not this one (a US holiday, nothing
 * filed). "waiting": the index doesn't reach this day yet (read it again later; never mark it done).
 */
export function dayFromFullIndex(rows: IndexEntry[], date: string): IndexEntry[] | "none" | "waiting" {
  const day = rows.filter((r) => r.date === date);
  if (day.length) return day;
  return rows.some((r) => r.date > date) ? "none" : "waiting";
}

/** New Form D filings only (amendments, D/A, are skipped). */
export const formDsOnly = (rows: IndexEntry[]) => rows.filter((r) => r.form === "D");

export const primaryDocUrl = (cik: string, accession: string) => `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replace(/-/g, "")}/primary_doc.xml`;

export interface FormD {
  name: string;
  city: string | null;
  state: string | null;
  industryGroup: string | null;
  isAmendment: boolean;
  pooledFund: boolean;
  equity: boolean;
  debt: boolean;
  /** US$; null when "Indefinite" */
  totalOffering: number | null;
  totalSold: number | null;
  /** ISO date, null when yet to occur */
  firstSale: string | null;
}

const decode = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, "&")
    .trim();
const tag = (xml: string, name: string): string | null => {
  const m = new RegExp(`<(?:\\w+:)?${name}>([^<]*)</(?:\\w+:)?${name}>`).exec(xml);
  return m ? decode(m[1]) : null;
};
const block = (xml: string, name: string): string => {
  const m = new RegExp(`<(?:\\w+:)?${name}>([\\s\\S]*?)</(?:\\w+:)?${name}>`).exec(xml);
  return m ? m[1] : "";
};
const num = (s: string | null) => {
  if (!s) return null;
  const n = Number(s.replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? n : null;
};

/** Reads a Form D primary_doc.xml; null when it names no issuer. */
export function parseFormD(xml: string): FormD | null {
  const issuer = block(xml, "primaryIssuer") || xml;
  const name = tag(issuer, "entityName");
  if (!name) return null;
  const offering = block(xml, "offeringData") || xml;
  const filing = block(offering, "typeOfFiling");
  const sale = block(filing, "dateOfFirstSale");
  const securities = block(offering, "typesOfSecuritiesOffered");
  const amounts = block(offering, "offeringSalesAmounts");
  const firstSale = tag(sale, "value");
  return {
    name,
    city: tag(issuer, "city"),
    state: tag(issuer, "stateOrCountry"),
    industryGroup: tag(block(offering, "industryGroup"), "industryGroupType"),
    isAmendment: tag(filing, "isAmendment") === "true",
    pooledFund: tag(securities, "isPooledInvestmentFundType") === "true",
    equity: tag(securities, "isEquityType") === "true",
    debt: tag(securities, "isDebtType") === "true",
    totalOffering: num(tag(amounts, "totalOfferingAmount")),
    totalSold: num(tag(amounts, "totalAmountSold")),
    firstSale: firstSale && /^\d{4}-\d{2}-\d{2}$/.test(firstSale) ? firstSale : null,
  };
}

const norm = (s: string | null) => (s ?? "").toLowerCase().replace(/&/g, " and ").replace(/\s+/g, " ").trim();

/**
 * The seed sector for a Form D industry group (shown under the current sector it resolves to). Groups with no clear
 * sector go to "Other".
 */
export function formDSector(industryGroup: string | null): string {
  const g = norm(industryGroup);
  if (["biotechnology", "pharmaceuticals", "hospitals and physicians", "other health care"].includes(g)) return "Healthcare and life sciences";
  if (g === "manufacturing") return "Manufacturing and industrials";
  if (["retailing", "restaurants"].includes(g)) return "Consumer brands";
  if (["other technology", "computers"].includes(g)) return "AI and enterprise software";
  if (["energy conservation", "environmental services", "electric utilities", "other energy"].includes(g)) return "Energy and power";
  if (g === "agriculture") return "Agri and food systems";
  if (["airlines and airports", "lodging and conventions", "tourism and travel services", "other travel"].includes(g)) return "Consumer tech and commerce";
  return "Other";
}

const NOISE_GROUPS = new Set([
  "pooled investment fund",
  "reits and finance",
  "residential",
  "commercial",
  "construction",
  "other real estate",
  "commercial banking",
  "insurance",
  "health insurance",
  "investing",
  "investment banking",
  "other banking and financial services",
]);
const US_STATES = new Set("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" "));
export const isUsState = (s: string | null) => !!s && US_STATES.has(s.toUpperCase());
/** Minimum sold for a filing to count, US$. */
export const FORM_D_MIN_SOLD = 1_000_000;

/** Pooled funds, REITs and real estate, banking and insurance issuers, and filings with under US$1M sold. */
export function isNoiseFormD(f: Pick<FormD, "industryGroup" | "pooledFund" | "totalSold">): boolean {
  if (f.pooledFund || NOISE_GROUPS.has(norm(f.industryGroup))) return true;
  return f.totalSold == null || f.totalSold < FORM_D_MIN_SOLD;
}

/** "ACME ROBOTICS, INC." → "Acme Robotics": legal suffixes off, shouting case softened. */
export function issuerName(raw: string): string {
  let n = raw.replace(/\s+/g, " ").trim();
  for (let i = 0; i < 2; i++) n = n.replace(/,?\s+(inc|llc|l\.l\.c|corp|corporation|co|ltd|lp|l\.p|pbc)\.?$/i, "").trim();
  if (n === n.toUpperCase()) n = n.toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase());
  return n.slice(0, 80);
}

/** "Austin, TX" */
export function formDHq(f: Pick<FormD, "city" | "state">): string | null {
  if (!f.state) return null;
  const city = f.city ? (f.city === f.city.toUpperCase() ? f.city.toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase()) : f.city) : "";
  return city ? `${city}, ${f.state.toUpperCase()}` : f.state.toUpperCase();
}

const gapDays = (a: string, b: string) => Math.abs(Date.parse(a + "T00:00:00Z") - Date.parse(b + "T00:00:00Z")) / 86_400_000;
/** Days within which a Form D filing and a news round are the same deal. */
export const FORM_D_MATCH_DAYS = 45;
/** A Form D filing and a news round are the same deal: same company, dates at most 45 days apart. */
export const formDMatch = (a: { key: string; date: string; company?: string }, b: { key: string; date: string; company?: string }) => sameCompany(a.key, b.key, a.company, b.company) && gapDays(a.date, b.date) <= FORM_D_MATCH_DAYS;
export const formDKey = (name: string) => fundingKey(issuerName(name));

/** What a Form D-only round shows as. */
export const FILED_ROUND = "Filed, not announced";
