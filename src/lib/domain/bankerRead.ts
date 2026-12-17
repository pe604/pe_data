// Reading bankers from a deck's text (SPEC §15.23). Pure and client-safe; no AI. The contact page of a banker's deck
// (usually the last or the cover) names the people, their titles, emails and phones. A person is only "high" when
// their email's local part matches a name printed beside it; everything else is a "check" for a person to confirm.
import { normFirmKey, normPersonKey } from "./bankers";

export type Confidence = "high" | "check";

export interface ReadPerson {
  name: string;
  title: string | null;
  email: string | null;
  phone: string | null;
  page: number;
  confidence: Confidence;
  /** Why it is a check (empty when high). */
  why: string[];
}

export interface ReadFirm {
  /** As printed (a legal name near the contacts), else made from the email domain. */
  name: string;
  /** normFirmKey(name) */
  key: string;
  domain: string | null;
  /** A generic mailbox or switchboard number, if printed. */
  email: string | null;
  phone: string | null;
  page: number;
  confidence: Confidence;
  why: string[];
  people: ReadPerson[];
}

export interface DeckRead {
  firms: ReadFirm[];
}

/** Domains that are never a banker's firm: ours, and free mail (a person there has no firm we can tell). */
export const OWN_DOMAINS = ["niveshaay.com", "niveshaay.in"];
export const FREE_MAIL = new Set(["gmail.com", "yahoo.com", "yahoo.co.in", "hotmail.com", "outlook.com", "live.com", "rediffmail.com", "icloud.com", "protonmail.com"]);
/** Mailboxes that name a firm or a deal, not a person. */
const GENERIC_LOCAL = /^(info|contact|contactus|ir|investors?|investor\.relations|cs|compliance|hello|enquir(y|ies)|mail|admin|office|team|deals?|project[._-]?\w*|(sme)?ipo|mumbai|delhi|bangalore|support|careers|hr|sales|marketing|media|pr)$/i;

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE_RE = /(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2,5}\)?[\s.-]?){2,5}\d{2,5}/g;
const TITLE_RE =
  /\b(founder|co-founder|managing director|executive director|joint managing director|director|senior vice president|sr\.? vice president|vice president|assistant vice president|associate vice president|avp|svp|evp|vp|principal|partner|managing partner|associate|senior associate|analyst|senior analyst|manager|head\b[^,|¦]*|ceo|cfo|coo|chief [a-z]+ officer|strategic advisor|advisor|investment banking)\b/i;
/** Words that end or rule out a name. */
const NOT_NAME = new Set(
  [
    "thank", "thanks", "you", "email", "e-mail", "mail", "mobile", "mob", "phone", "tel", "ph", "contact", "contacts", "us", "reach",
    "out", "for", "further", "information", "details", "queries", "please", "team", "deal", "the", "and", "of", "to", "at", "in",
    "director", "managing", "executive", "vice", "president", "associate", "analyst", "partner", "principal", "founder", "senior",
    "sr", "advisor", "strategic", "manager", "head", "chief", "officer", "assistant", "joint", "investment", "banking", "private",
    "limited", "ltd", "pvt", "llp", "advisors", "advisory", "capital", "securities", "partners", "services", "group", "corporate",
    "office", "registered", "floor", "tower", "road", "marg", "building", "house", "wing", "unit", "sector", "plot", "complex",
    "park", "mumbai", "delhi", "new", "bangalore", "bengaluru", "chennai", "hyderabad", "pune", "gurgaon", "gurugram", "noida",
    "india", "lower", "parel", "bandra", "kurla", "east", "west", "confidential", "strictly", "project", "name", "id", "website",
    "www", "near", "opp", "opposite", "behind", "street", "nagar", "lane", "svp", "avp", "evp", "vp", "ceo", "cfo", "coo", "disclaimer", "page", "fy", "cr", "mn", "inr", "usd", "rs", "let's", "lets", "connect", "presentation", "document",
  ].map((w) => w.toLowerCase()),
);
const FIRM_WORDS = /\b(advisors?|advisers?|advisory|capital|securities|partners|consultants|ventures|investment|banking|finance|financial|corporate)\b/i;
/** Words only an adviser's own name carries; a plain "Capital" or "Finance" could be the company itself. */
const ADVISER_WORDS = /\b(advisors?|advisers?|advisory|securities|merchant bank(ers?|ing)?|investment bank(ers?|ing)?)\b/i;
const LEGAL = /\b(pvt\.?|private|ltd\.?|limited|llp|llc|inc\.?)\b/i;

/**
 * Can this firm be stored and linked without anyone confirming? Only when its name is printed beside its email and says
 * it is an adviser. (Under a project code name the company's own firm can look like a bank, so any other new one waits.)
 */
export const isAdviserFirm = (f: Pick<ReadFirm, "name" | "confidence">): boolean => f.confidence === "high" && ADVISER_WORDS.test(f.name);

/** Can this person be stored under a stored firm without anyone confirming? Only when the email matches the printed name. */
export const isCertain = (p: Pick<ReadPerson, "confidence" | "name">): boolean => p.confidence === "high" && !!p.name;

const cap = (w: string) => (w.length <= 1 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1).toLowerCase());
/** "ASHA MADEUP" → "Asha Madeup"; mixed case kept. */
function tidyName(n: string): string {
  const words = n.trim().split(/\s+/);
  const allCaps = words.every((w) => w === w.toUpperCase());
  return words.map((w) => (allCaps ? cap(w) : w)).join(" ");
}

/** Sequences of 2–4 name-like words (each capitalised, letters, an initial allowed) in a stretch of text. */
export function nameCandidates(text: string): { name: string; at: number }[] {
  const out: { name: string; at: number }[] = [];
  const re = /\b([A-Z][a-zA-Z'’-]+|[A-Z]\.?)(?:\s+(?:[A-Z][a-zA-Z'’-]+|[A-Z]\.?)){1,3}/g;
  for (const m of text.matchAll(re)) {
    // Trim leading/trailing words that can't be part of a name.
    const words = m[0].split(/\s+/);
    let s = 0;
    let e = words.length;
    while (s < e && NOT_NAME.has(words[s].toLowerCase().replace(/[.:,]/g, ""))) s++;
    while (e > s && NOT_NAME.has(words[e - 1].toLowerCase().replace(/[.:,]/g, ""))) e--;
    // A name can't contain a NOT_NAME word in the middle either: split there and keep the parts.
    let run: string[] = [];
    const flush = () => {
      if (run.length >= 2 && run.some((w) => w.replace(/\./g, "").length > 1)) out.push({ name: tidyName(run.join(" ")), at: (m.index ?? 0) + m[0].indexOf(run[0]) });
      run = [];
    };
    for (const w of words.slice(s, e)) {
      if (NOT_NAME.has(w.toLowerCase().replace(/[.:,]/g, ""))) flush();
      else run.push(w);
    }
    flush();
  }
  return out;
}

/** Does an email's local part belong to this name? (asha, asha.madeup, amadeup, ashamadeup, asha_m, madeup.asha) */
export function localMatchesName(local: string, name: string): boolean {
  const l = local.toLowerCase().replace(/[^a-z]/g, "");
  const parts = normPersonKey(name).split(" ").filter((p) => p.length > 0).map((p) => p.replace(/[^a-z]/g, ""));
  if (!l || parts.length < 2) return false;
  const first = parts[0];
  const last = parts[parts.length - 1];
  const forms = new Set([
    first,
    first + last,
    last + first,
    first[0] + last,
    first + last[0],
    last + first[0],
    parts.map((p) => p[0]).join(""),
    parts.join(""),
  ]);
  if (first.length >= 3 && l === first) return true;
  if (forms.has(l)) return true;
  // Middle names: "asha" for "Asha K Madeup" is covered by first; "akmadeup" by initials + last.
  if (l === parts.slice(0, -1).map((p) => p[0]).join("") + last) return true;
  return false;
}

function phonesIn(text: string): string[] {
  return [...text.matchAll(PHONE_RE)].map((m) => m[0].trim()).filter((p) => {
    const d = p.replace(/\D/g, "");
    return d.length >= 10 && d.length <= 13;
  });
}

/** The label of a domain, "madeupadvisors" for "mail.madeupadvisors.co.in". */
function domainLabel(domain: string): string {
  const parts = domain.toLowerCase().split(".");
  const tld2 = parts.length > 2 && ["co", "com", "net", "org", "ac", "gov"].includes(parts[parts.length - 2]);
  return parts[parts.length - (tld2 ? 3 : 2)] ?? parts[0];
}

/** True when a domain looks like the company's own (its label shares the start of the company's name). */
export function isOwnCompanyDomain(domain: string, company: string): boolean {
  const label = domainLabel(domain).replace(/[^a-z0-9]/g, "");
  const co = company.toLowerCase().replace(/[^a-z0-9]/g, "");
  const co2 = normFirmKey(company);
  if (label.length < 3) return false;
  return co.startsWith(label.slice(0, 5)) || label.startsWith(co.slice(0, 5)) || (co2.length >= 4 && label.startsWith(co2.slice(0, 5)));
}

/** A printed firm name near a domain's contacts whose key matches the domain's label, e.g. "Made Up Advisors Pvt. Ltd.". */
function firmNameFor(domain: string, text: string): string | null {
  const label = domainLabel(domain).replace(/[^a-z0-9]/g, "");
  // One line at a time: a firm's name never runs into the next line's person.
  const re = /([A-Z][A-Za-z&.'-]*(?:[ \t]+[A-Z&][A-Za-z&.'-]*){0,5})/g;
  let best: string | null = null;
  for (const m of text.matchAll(re)) {
    const cand = m[1].trim().replace(/[.,]+$/, "");
    if (!FIRM_WORDS.test(cand) && !LEGAL.test(cand)) continue;
    const key = normFirmKey(cand);
    if (key.length < 3) continue;
    if (label.startsWith(key) || key.startsWith(label.slice(0, Math.max(4, key.length)))) {
      // Prefer the longest printed form (with its legal words).
      if (!best || cand.length > best.length) best = cand;
    }
  }
  return best ? tidyName(best).replace(/\b(Pvt|Ltd|Llp)\b/g, (w) => (w === "Llp" ? "LLP" : w)) : null;
}

const fromLabel = (domain: string) => cap(domainLabel(domain));

export interface ReadOptions {
  company: string;
  /** Domains never to read as a firm, beyond ours and free mail (e.g. the company's own, when known). */
  skipDomains?: string[];
}

/**
 * Reads the firms and people on a deck's pages. Only the first two and last three pages, and any page with an email,
 * are looked at. One firm per email domain; a domain that is the company's own, ours or free mail is not a firm.
 */
export function readBankers(pages: string[], opt: ReadOptions): DeckRead {
  const skip = new Set([...OWN_DOMAINS, ...(opt.skipDomains ?? [])].map((d) => d.toLowerCase()));
  const firms = new Map<string, ReadFirm>();
  pages.forEach((raw, i) => {
    const text = raw.replace(/ /g, " ");
    const emails = [...text.matchAll(EMAIL_RE)];
    if (!emails.length) return;
    for (const m of emails) {
      // A phone number printed right before an email runs into it: "98200 00001asha@…".
      const email = m[0].toLowerCase().replace(/\.+$/, "").replace(/^\+?\d{5,}(?=[a-z])/, "");
      const [local, domain] = email.split("@");
      if (!domain || skip.has(domain) || FREE_MAIL.has(domain) || isOwnCompanyDomain(domain, opt.company)) continue;
      const at = m.index ?? 0;
      let f = firms.get(domain);
      if (!f) {
        const printed = firmNameFor(domain, text);
        f = {
          name: printed ?? fromLabel(domain),
          key: normFirmKey(printed ?? domainLabel(domain)),
          domain,
          email: null,
          phone: null,
          page: i + 1,
          confidence: printed ? "high" : "check",
          why: printed ? [] : ["firm name made from the email domain"],
          people: [],
        };
        firms.set(domain, f);
      }
      if (GENERIC_LOCAL.test(local)) {
        f.email ??= email;
        continue;
      }
      if (f.people.some((p) => p.email === email)) continue;
      // The name: a name-like run on this page that the email's local part belongs to; else the nearest one before it.
      const before = text.slice(Math.max(0, at - 260), at);
      const after = text.slice(at, at + 160);
      const all = nameCandidates(text);
      const matched = all.filter((c) => localMatchesName(local, c.name));
      const near = nameCandidates(before);
      let name: string | null = null;
      let confidence: Confidence = "high";
      const why: string[] = [];
      if (matched.length) {
        // The closest matching name to the email.
        matched.sort((a, b) => Math.abs(a.at - at) - Math.abs(b.at - at));
        name = matched[0].name;
      } else if (near.length) {
        name = near[near.length - 1].name;
        confidence = "check";
        why.push("name not matched to the email");
      }
      if (!name) {
        f.people.push({ name: "", title: null, email, phone: null, page: i + 1, confidence: "check", why: ["no name printed with the email"] });
        continue;
      }
      // Title: on the stretch between the name and the email, when it is short and reads as a title.
      const ni = text.lastIndexOf(name.split(" ").pop() ?? name, at);
      const between = ni >= 0 && at - ni < 140 ? text.slice(ni + (name.split(" ").pop() ?? "").length, at) : "";
      const t = TITLE_RE.exec(between);
      const title = t ? cap(t[0].replace(/^sr\.?/i, "Senior").trim()).replace(/\b(vp|avp|svp|evp|ceo|cfo|coo)\b/gi, (w) => w.toUpperCase()) : null;
      // Phone: the first one printed after the email (before the next email), else just before it on the same stretch.
      const rest = after.slice(m[0].length);
      const nextEmail = rest.search(EMAIL_RE);
      const tail = nextEmail >= 0 ? rest.slice(0, nextEmail) : rest;
      const phone = phonesIn(tail)[0] ?? phonesIn(between)[0] ?? null;
      f.people.push({ name, title, email, phone, page: i + 1, confidence, why });
    }
    // A switchboard number printed beside the firm's generic mailbox.
    for (const f of firms.values()) {
      if (f.page === i + 1 && f.email && !f.phone) {
        // Only on the mailbox's own line, and never one of its people's numbers.
        const line = text.split("\n").find((l) => l.toLowerCase().includes(f.email ?? "")) ?? "";
        const taken = new Set(f.people.map((p) => p.phone?.replace(/\D/g, "")));
        f.phone = phonesIn(line).find((ph) => !taken.has(ph.replace(/\D/g, ""))) ?? null;
      }
    }
  });
  // Two people with one name in this deck at different firms: both are checks.
  const byName = new Map<string, ReadPerson[]>();
  for (const f of firms.values()) for (const p of f.people) if (p.name) byName.set(normPersonKey(p.name), [...(byName.get(normPersonKey(p.name)) ?? []), p]);
  for (const list of byName.values())
    if (list.length > 1)
      for (const p of list) {
        p.confidence = "check";
        if (!p.why.includes("same name twice")) p.why.push("same name twice");
      }
  return { firms: [...firms.values()] };
}
