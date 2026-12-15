import { describe, expect, it } from "vitest";
import {
  bingTarget,
  cacheHitRate,
  cleanAliases,
  fileWords,
  fundHost,
  fundPatterns,
  fundsForToday,
  fundsOnPage,
  istMonth,
  keepRadar,
  keySentences,
  logoCandidates,
  looksLikeGathering,
  matchFundLinks,
  matchFundsInText,
  namesEvent,
  pageBits,
  parseBingNewsRss,
  parseCsv,
  parseJsonLdEvents,
  parseWatchlistCsv,
  parseWpFeed,
  radarRelevant,
  radarTier,
  wpDayFeed,
  wpSearchFeed,
  type WatchFundLite,
} from "@/lib/domain/eventRadar";
import { eventText, fundsLine, newTopSoon, type EventItem } from "@/lib/domain/events";

// Made-up funds only (no real names in tests).
const FUNDS: WatchFundLite[] = [
  { id: "f1", name: "Qorvanta Ventures", aliases: ["Qorvanta", "Unicorn", "QVX"], star: false, source: "qorvanta.example", group: "Mid-size and seed VC" },
  { id: "f2", name: "Kestrel & Finch Capital", aliases: [], star: true, source: null, group: "Growth PE" },
  { id: "f3", name: "Brindavan Bank Ventures", aliases: ["Brindavan"], star: false, source: null, group: "Government and corporate" },
  { id: "f4", name: "Velmora Partners LLP", aliases: ["Velmora Fund"], star: false, source: "https://www.velmora.example/about", group: "Growth PE" },
  { id: "f5", name: "Ostrava Pi Capital", aliases: ["pi"], star: false, source: null, group: "Defence and deep tech" },
];
const PATS = FUNDS.flatMap(fundPatterns);
const ids = (hits: { fundId: string }[]) => hits.map((h) => h.fundId).sort();

describe("fund watchlist CSV (SPEC §15.14.1)", () => {
  it("reads quoted fields, stars and aliases", () => {
    const csv = [
      "name,aliases,group,tier,size,size_date,source,stage,sectors,why_good,flag",
      'Qorvanta Ventures,Qorvanta; QVX,Mid-size and seed VC,star,"$120M, fund II",Mar 2026,qorvanta.example,Seed,"Consumer, SaaS","Says ""hi""",',
      "Velmora Partners,,Growth PE,,,,,,,,size to confirm",
      "qorvanta ventures,dup,,,,,,,,,",
      ",no name,,,,,,,,,",
    ].join("\n");
    const rows = parseWatchlistCsv(csv);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ name: "Qorvanta Ventures", aliases: ["Qorvanta", "QVX"], star: true, size: "$120M, fund II", sectors: "Consumer, SaaS", whyGood: 'Says "hi"', flag: null });
    expect(rows[1]).toMatchObject({ name: "Velmora Partners", aliases: [], star: false, flag: "size to confirm" });
  });

  it("refuses a CSV with a missing column", () => {
    expect(() => parseWatchlistCsv("name,aliases\nX,Y")).toThrow(/Missing columns/);
  });

  it("parses CSV newlines inside quotes", () => {
    expect(parseCsv('a,"b\nc",d\r\n1,2,3')).toEqual([
      ["a", "b\nc", "d"],
      ["1", "2", "3"],
    ]);
  });

  it("cleans aliases: trimmed, no repeats, not the name itself", () => {
    expect(cleanAliases([" QVX ", "qvx", "", "Qorvanta Ventures", "Q  V"], "Qorvanta Ventures")).toEqual(["QVX", "Q V"]);
  });
});

describe("matching a fund in text (SPEC §15.14.1)", () => {
  it("matches the name, ignoring case and words like Capital, Partners, Ventures, LLP", () => {
    expect(ids(matchFundsInText("Investors at the summit include QORVANTA VENTURES and others.", PATS))).toEqual(["f1"]);
    expect(ids(matchFundsInText("Funds such as Velmora Partners will attend.", PATS))).toEqual(["f4"]);
    expect(ids(matchFundsInText("Speakers from Velmora Fund", PATS))).toEqual(["f4"]);
  });

  it("matches & and 'and' alike", () => {
    expect(ids(matchFundsInText("Kestrel and Finch Capital is a sponsor", PATS))).toEqual(["f2"]);
    expect(ids(matchFundsInText("Kestrel & Finch joins as investor partner", PATS))).toEqual(["f2"]);
  });

  it("counts a one-word name only near an investing word", () => {
    expect(ids(matchFundsInText("Qorvanta is among the investors meeting founders.", PATS))).toEqual(["f1"]);
    expect(matchFundsInText("The Qorvanta river runs past the hall where the dinner is served.", PATS)).toEqual([]);
  });

  it("never counts an ordinary word or a two-letter alias alone", () => {
    expect(matchFundsInText("A unicorn founder will speak to investors and funds.", PATS)).toEqual([]);
    expect(matchFundsInText("PI funds and investors will attend the pi session.", PATS)).toEqual([]);
    expect(ids(matchFundsInText("Ostrava Pi Capital and other investors", PATS))).toEqual(["f5"]);
  });

  it("counts a short alias only as written", () => {
    expect(ids(matchFundsInText("Funds: QVX, and more investors", PATS))).toEqual(["f1"]);
    expect(matchFundsInText("funds: qvx and more investors", PATS)).toEqual([]);
  });

  it("counts a corporate or government fund only by its full name, not its parent's", () => {
    expect(matchFundsInText("Brindavan estimates the credit gap for small funds at Rs 30 lakh crore.", PATS)).toEqual([]);
    expect(ids(matchFundsInText("Brindavan Bank Ventures will meet founders.", PATS))).toEqual(["f3"]);
  });

  it("marks a speaker's firm", () => {
    const hits = matchFundsInText("Asha Rao, Partner at Qorvanta Ventures, will speak on SME exits.", PATS);
    expect(hits).toEqual([expect.objectContaining({ fundId: "f1", how: "SPEAKER", evidence: "Qorvanta Ventures" })]);
    expect(matchFundsInText("Qorvanta Ventures is a sponsor. Later: Managing Director – Qorvanta Ventures", PATS)[0].how).toBe("SPEAKER");
  });

  it("finds a fund through a link to its own site", () => {
    expect(fundHost("https://www.velmora.example/about")).toBe("velmora.example");
    expect(fundHost("linkedin.com/company/x")).toBeNull();
    expect(ids(matchFundLinks(["velmora.example", "news.example"], FUNDS))).toEqual(["f4"]);
    expect(ids(matchFundLinks(["app.qorvanta.example"], FUNDS))).toEqual(["f1"]);
  });
});

describe("reading an event page (SPEC §15.14.1)", () => {
  const html = `<html><head><title>X</title><script>var t="Kestrel & Finch Capital";</script></head><body>
    <nav>Home</nav><h2>Our investors</h2>
    <img src="/img/qorvanta-ventures-logo@2x.png" alt="">
    <img src="https://cdn.example/brand.png" alt="Velmora Partners">
    <h2>Gallery</h2><img src="/g/hall-1.jpg" alt="Hall">
    <p>Join us on 12 December 2026.</p><a href="https://www.qorvanta.example/">site</a></body></html>`;

  it("reads text, image alt and file names, and linked hosts, not scripts", () => {
    const b = pageBits(html, "https://event.example/page");
    expect(b.text).toContain("Join us on 12 December 2026.");
    expect(b.text).not.toContain("Kestrel");
    expect(b.imageText).toContain("qorvanta ventures");
    expect(b.imageText).toContain("Velmora Partners");
    expect(b.hosts).toContain("qorvanta.example");
    expect(b.images.map((i) => i.logoish)).toEqual([true, true, false]);
    expect(b.images[0].src).toBe("https://event.example/img/qorvanta-ventures-logo@2x.png");
  });

  it("finds funds on the page from text, logos and links, one hit each", () => {
    const hits = fundsOnPage(pageBits(html, "https://event.example/page"), FUNDS, PATS, "https://event.example/page");
    expect(ids(hits)).toEqual(["f1", "f4"]);
  });

  it("reads a news page by its article body only", () => {
    const article = `<html><body><aside>Kestrel and Finch Capital fund ad</aside><script type="application/ld+json">${JSON.stringify({ "@type": "NewsArticle", articleBody: "Founders will meet investors including Velmora Partners at the summit. ".repeat(6) })}</script></body></html>`;
    const b = pageBits(article, "https://news.example/a");
    expect(b.text).toContain("Velmora Partners");
    expect(b.text).not.toContain("Kestrel");
    expect(b.images).toEqual([]);
  });

  it("turns a logo's file name into words", () => {
    expect(fileWords("https://x.example/wp-content/uploads/2026/11/kestrel_finch-capital-logo-white.png?v=2")).toBe("kestrel finch capital");
  });

  it("picks at most 10 logo-like images for the paid step", () => {
    const imgs = Array.from({ length: 14 }, (_, i) => ({ src: `https://x.example/logos/fund-${i}.png`, alt: "", logoish: true }));
    expect(logoCandidates([{ src: "https://x.example/favicon.png", alt: "", logoish: true }, { src: "https://x.example/a.svg", alt: "", logoish: true }, ...imgs])).toHaveLength(10);
    expect(logoCandidates([{ src: "https://x.example/a.png", alt: "", logoish: false }])).toEqual([]);
  });
});

describe("radar sources (SPEC §15.14.1)", () => {
  it("reads Bing News RSS with the publisher's own link", () => {
    const xml = `<rss><channel><item><title>Summit to connect SMEs with funds</title><link>https://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;aid=&amp;tid=1&amp;url=https%3a%2f%2fnews.example%2fsme-summit&amp;c=1</link><description>Founders meet &amp; funds</description><pubDate>Mon, 23 Nov 2026 09:43:00 GMT</pubDate><News:Source>News Example</News:Source></item></channel></rss>`;
    expect(parseBingNewsRss(xml)).toEqual([{ title: "Summit to connect SMEs with funds", url: "https://news.example/sme-summit", publishedAt: "2026-11-23T09:43:00.000Z", outlet: "News Example", text: "Founders meet & funds" }]);
    expect(bingTarget("https://www.bing.com/x?url=javascript%3aalert(1)")).toBeNull();
  });

  it("reads a WordPress feed with the post's text", () => {
    const xml = `<rss><channel><title>Example Startups</title><item><title><![CDATA[Growth Summit 2026: funds meet founders]]></title><link>https://site.example/post/</link><pubDate>Wed, 18 Nov 2026 10:00:00 +0000</pubDate><description><![CDATA[Short]]></description><content:encoded><![CDATA[<p>On 12 December 2026, <b>Qorvanta Ventures</b> and others meet founders.</p>]]></content:encoded></item></channel></rss>`;
    const [p] = parseWpFeed(xml);
    expect(p).toMatchObject({ title: "Growth Summit 2026: funds meet founders", url: "https://site.example/post/", outlet: "Example Startups", publishedAt: "2026-11-18T10:00:00.000Z" });
    expect(p.text).toBe("On 12 December 2026, Qorvanta Ventures and others meet founders.");
    expect(wpSearchFeed("https://site.example/feed/", "SME Summit")).toBe("https://site.example/?s=SME%20Summit&feed=rss2");
    expect(wpDayFeed("https://site.example/feed/", "2026-11-18")).toBe("https://site.example/2026/11/18/feed/");
  });

  it("reads schema.org events: in person, India, with organiser", () => {
    const ld = {
      "@context": "https://schema.org",
      "@graph": [
        { "@type": "Event", name: "Founders &amp; Funds Breakfast", url: "https://lu.example/abc?ref=x", startDate: "2027-01-15T09:00:00+05:30", endDate: "2027-01-15T12:00:00+05:30", eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode", location: { "@type": "Place", name: "Exchange Hall", address: { addressLocality: "Mumbai", addressCountry: "IN" } }, organizer: [{ "@type": "Organization", name: "Example Org" }] },
        { "@type": "Event", name: "Online only", url: "https://lu.example/on", startDate: "2027-01-16", eventAttendanceMode: "https://schema.org/OnlineEventAttendanceMode" },
        { "@type": "Event", name: "Abroad", url: "https://lu.example/ab", startDate: "2027-01-17", location: { address: { addressCountry: "SG" } } },
      ],
    };
    const items = parseJsonLdEvents(`<script type="application/ld+json">${JSON.stringify(ld)}</script><script type="application/ld+json">{broken</script>`, "Luma");
    expect(items).toEqual([{ url: "https://lu.example/abc", site: "Luma", name: "Founders & Funds Breakfast", description: "Organiser: Example Org", city: "Mumbai", venue: "Exchange Hall", startDate: "2027-01-15", endDate: null }]);
  });

  it("lets capital markets and investor listings through the free check", () => {
    const re = radarRelevant(/\b(solar)/i);
    expect(re.test("SME IPO investors meet")).toBe(true);
    expect(re.test("Solar expo")).toBe(true);
    expect(re.test("Wedding fair")).toBe(false);
  });

  it("lets news of a gathering of investors through, without an event word or date", () => {
    expect(looksLikeGathering("Bridging the gap: organiser to connect SMEs with 50-plus investment funds")).toBe(true);
    expect(looksLikeGathering("Cabinet approves a growth fund for SMEs")).toBe(false);
  });

  it("keeps the sentences that say what, when and where", () => {
    const t = "India's SMEs are the new startups. To connect them with capital, the firm will host the Capital Breakfast on 12 December 2026 at the exchange in Mumbai. Over 50 funds will attend. Margins are thin.";
    const k = keySentences(t);
    expect(k.startsWith("To connect them")).toBe(true);
    expect(k).toContain("Over 50 funds will attend.");
    expect(k).not.toContain("Margins");
  });

  it("takes a search result as about the event only when it names it in full", () => {
    expect(namesEvent("SME Growth Summit 2026: funds meet founders", "SME Growth Summit '26")).toBe(true);
    expect(namesEvent("Growth stocks and the summit of the market", "SME Growth Summit '26")).toBe(false);
    expect(namesEvent("Expo", "Expo 2026")).toBe(false);
  });

  it("searches 12 watchlist funds a day in turn, starred first", () => {
    const funds = Array.from({ length: 30 }, (_, i) => ({ name: `Fund ${String(i).padStart(2, "0")}`, star: i >= 28 }));
    const day0 = fundsForToday(funds, 0);
    expect(day0).toHaveLength(12);
    expect(day0.slice(0, 2).map((f) => f.name)).toEqual(["Fund 28", "Fund 29"]);
    const seen = new Set([0, 1, 2].flatMap((d) => fundsForToday(funds, d).map((f) => f.name)));
    expect(seen.size).toBe(30);
    expect(fundsForToday([], 3)).toEqual([]);
  });
});

describe("the score (SPEC §15.14.1)", () => {
  const base = { kind: "NETWORKING", tier: "WORTH_A_LOOK", text: "A summit in Mumbai", funds: [] as { star: boolean }[] };
  it("is Top with 3+ watchlist funds, any starred fund, or a capital markets event at NSE or BSE", () => {
    expect(radarTier({ ...base, funds: [{ star: false }, { star: false }, { star: false }] })).toBe("TOP");
    expect(radarTier({ ...base, funds: [{ star: true }] })).toBe("TOP");
    expect(radarTier({ ...base, kind: "CAPITAL_MARKETS", text: "At NSE Exchange Plaza, BKC" })).toBe("TOP");
    expect(radarTier({ ...base, kind: "CAPITAL_MARKETS", text: "At a hotel" })).toBe("WORTH_A_LOOK");
    expect(radarTier({ ...base, text: "Held at BSE" })).toBe("WORTH_A_LOOK"); // only capital markets events
    expect(radarTier({ ...base, funds: [{ star: false }, { star: false }] })).toBe("WORTH_A_LOOK");
  });

  it("never scores lower than the AI", () => {
    expect(radarTier({ ...base, tier: "TOP" })).toBe("TOP");
  });

  it("keeps the kinds that are a signal in themselves, anything with a fund, Top, and priority sector expos", () => {
    const prio = new Set(["Space"]);
    expect(keepRadar({ kind: "NETWORKING", tier: "WORTH_A_LOOK" }, 0, prio)).toBe(false);
    expect(keepRadar({ kind: "NETWORKING", tier: "WORTH_A_LOOK" }, 1, prio)).toBe(true);
    expect(keepRadar({ kind: "POLICY", tier: "WORTH_A_LOOK" }, 0, prio)).toBe(false);
    expect(keepRadar({ kind: "POLICY", tier: "TOP" }, 0, prio)).toBe(true);
    expect(keepRadar({ kind: "CAPITAL_MARKETS", tier: "WORTH_A_LOOK" }, 0, prio)).toBe(true);
    expect(keepRadar({ kind: "BANKER", tier: "WORTH_A_LOOK" }, 0, prio)).toBe(true);
    expect(keepRadar({ kind: "SECTOR_EXPO", tier: "WORTH_A_LOOK", sector: "Space" }, 0, prio)).toBe(true);
    expect(keepRadar({ kind: "SECTOR_EXPO", tier: "WORTH_A_LOOK", sector: "Logistics" }, 0, prio)).toBe(false);
  });
});

describe("new top events in the next 30 days (SPEC §15.14.1)", () => {
  const ev = (p: Partial<EventItem>): EventItem => ({
    id: p.name ?? "x",
    name: "x",
    kind: "CAPITAL_MARKETS",
    sector: null,
    organiser: null,
    city: null,
    venue: null,
    description: null,
    startDate: null,
    endDate: null,
    dateNote: null,
    datesConfirmed: false,
    url: null,
    tier: "TOP",
    why: null,
    status: "NEW",
    attendees: [],
    notes: null,
    source: "NEWS",
    assignee: null,
    ...p,
  });
  it("lists Top events still New, under way or starting within 30 days, soonest first", () => {
    const list = [
      ev({ name: "later", startDate: "2027-01-10" }),
      ev({ name: "soon", startDate: "2026-12-20" }),
      ev({ name: "under way", startDate: "2026-12-14", endDate: "2026-12-16" }),
      ev({ name: "over", startDate: "2026-12-10" }),
      ev({ name: "too far", startDate: "2027-01-30" }),
      ev({ name: "watch", startDate: "2026-12-20", tier: "WORTH_A_LOOK" }),
      ev({ name: "going", startDate: "2026-12-20", status: "GOING" }),
      ev({ name: "undated" }),
    ];
    expect(newTopSoon(list, "2026-12-15").map((e) => e.name)).toEqual(["under way", "soon", "later"]);
  });
});

describe("the image step's month (SPEC §15.14.1)", () => {
  it("works out the cache hit rate", () => {
    expect(cacheHitRate({ imagesSent: 3, cacheHits: 1 })).toBe(0.25);
    expect(cacheHitRate({ imagesSent: 0, cacheHits: 0 })).toBeNull();
  });
  it("uses the IST month", () => {
    expect(istMonth(new Date("2026-11-30T19:00:00Z"))).toBe("2026-12");
    expect(istMonth(new Date("2026-11-30T18:00:00Z"))).toBe("2026-11");
  });
});

describe("funds in the PE Events group message (SPEC §15.14.1)", () => {
  it("names up to 6 watchlist funds, starred first", () => {
    const funds = ["Fund A", "Fund B", "Fund C", "Fund D", "Fund E", "Fund F", "Fund G"].map((name) => ({ name, star: name === "Fund G" }));
    expect(fundsLine(funds)).toBe("🏦 Watchlist funds: ★ Fund G, Fund A, Fund B, Fund C, Fund D, Fund E and 1 more");
    expect(fundsLine([])).toBe("");
    const text = eventText({ name: "Growth Summit", kind: "CAPITAL_MARKETS", sector: null, tier: "TOP", city: "Mumbai", venue: null, description: null, startDate: "2026-12-12", endDate: null, why: null, url: "https://x.example", funds: [{ name: "Fund A", star: false }] }, true);
    expect(text).toContain("🏷️ Capital markets");
    expect(text).toContain("🏦 Watchlist funds: Fund A\n\n🔗 https://x.example");
  });
});
