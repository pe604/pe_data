import { describe, expect, it } from "vitest";
import { parseEventbrite, parseEventsEye, parseTradeIndia, usableListings, type ListingItem } from "@/lib/domain/eventListings";
import { eventSectorFor, eventSectorForDeal, fundingText, heldByDeals, hotThemes, keepFound, planHot, PRIORITY_SECTORS, rankSectors, sectorRegex, STARTER_SECTORS, updatedSector, vetProposals } from "@/lib/domain/eventSectors";
import { eventDateLabel, eventDigestText, eventReminderDue, eventReminderText, isSoon, eventNewsUrl, eventText, EVENT_KINDS, EVENT_SECTORS, groupEvents, isScanDue, looksLikeEvent, mentionsTracked, notOver, organiserSite, siteDateText, roundRobin, safeEventUrl, sameEvent, type EventItem } from "@/lib/domain/events";
import { EVENT_SEEDS } from "@/lib/domain/eventSeeds";

const ev = (p: Partial<EventItem>): EventItem => ({
  id: p.name ?? "x",
  name: "Test expo",
  kind: "SECTOR_EXPO",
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
  tier: "WORTH_A_LOOK",
  why: null,
  status: "NEW",
  attendees: [],
  notes: null,
  source: "SEED",
  assignee: null,
  ...p,
});

describe("coming-up messages to the PE Events group (SPEC §15.14)", () => {
  const e = { name: "Test expo", kind: "SECTOR_EXPO" as const, sector: null, tier: "TOP" as const, city: "Pune", venue: null, description: null, startDate: "2026-11-20", endDate: null, why: null, url: null };
  it("is due within 10 days, not before", () => {
    expect(isSoon("2026-11-20", "2026-11-09")).toBe(false);
    expect(isSoon("2026-11-20", "2026-11-10")).toBe(true);
    expect(isSoon("2026-11-20", "2026-11-20")).toBe(true);
    expect(isSoon("2026-11-20", "2026-11-21")).toBe(false);
    expect(isSoon(null, "2026-11-21")).toBe(false);
  });
  it("leads with the countdown, and a late find says both", () => {
    expect(eventText(e, false, "2026-11-12")).toMatch(/^⏳ \*COMING UP IN 8 DAYS\*\n\*Test expo\*/);
    expect(eventText(e, true, "2026-11-14")).toMatch(/^⏳ \*COMING UP IN 6 DAYS\* · \*NEW TOP EVENT\*/);
    expect(eventText(e, false, "2026-11-19")).toContain("COMING UP TOMORROW");
    expect(eventText(e, true, "2026-10-01")).toMatch(/^⭐ \*NEW TOP EVENT\*/);
    expect(eventText({ ...e, datesConfirmed: false }, true)).toContain("(check dates)");
    expect(eventText({ ...e, datesConfirmed: true, assignee: "Keyur" }, true)).not.toContain("(check dates)");
    expect(eventText({ ...e, assignee: "Keyur" }, true)).toContain("👤 Keyur");
  });
});

describe("event reminders to the owner (SPEC §15.14)", () => {
  it("reminds 7 days and 2 days before, catching up a missed one", () => {
    expect(eventReminderDue("2026-11-20", "2026-11-12", false, false)).toBeNull();
    expect(eventReminderDue("2026-11-20", "2026-11-13", false, false)).toBe("7");
    expect(eventReminderDue("2026-11-20", "2026-11-15", true, false)).toBeNull();
    expect(eventReminderDue("2026-11-20", "2026-11-15", false, false)).toBe("7"); // assigned late: sent now
    expect(eventReminderDue("2026-11-20", "2026-11-18", true, false)).toBe("2");
    expect(eventReminderDue("2026-11-20", "2026-11-20", true, false)).toBe("2");
    expect(eventReminderDue("2026-11-20", "2026-11-19", false, false)).toBe("2"); // within 2 days: only the 2-day one
    expect(eventReminderDue("2026-11-20", "2026-11-19", true, true)).toBeNull();
    expect(eventReminderDue("2026-11-20", "2026-11-21", false, false)).toBeNull();
    expect(eventReminderDue(null, "2026-11-21", false, false)).toBeNull();
  });
  it("writes the reminder", () => {
    const t = eventReminderText("Keyur Shah", { name: "Test expo", city: "Pune", venue: null, startDate: "2026-11-20", endDate: null, url: "https://example.com" }, "2026-11-18");
    expect(t).toContain("Hi Keyur, *Test expo* is in 2 days.");
    expect(t).toContain("🏙️ Pune");
    expect(eventReminderText("A", { name: "X", city: null, venue: null, startDate: "2026-11-20", endDate: null, url: null }, "2026-11-19")).toContain("is tomorrow");
  });
});

describe("events (SPEC §15.14)", () => {
  it("writes date ranges", () => {
    expect(eventDateLabel({ startDate: "2026-11-17", endDate: "2026-11-19" })).toBe("17–19 Nov 2026");
    expect(eventDateLabel({ startDate: "2027-02-28", endDate: "2027-03-02" })).toBe("28 Feb 2027 – 2 Mar 2027");
    expect(eventDateLabel({ startDate: "2027-02-05", endDate: null })).toBe("5 Feb 2027");
    expect(eventDateLabel({ startDate: null, endDate: null })).toBe("Date to be confirmed");
  });

  it("groups by month, then undated with Top first, then past; a running event is still upcoming", () => {
    const g = groupEvents(
      [
        ev({ name: "Later", startDate: "2027-02-08" }),
        ev({ name: "Soon", startDate: "2026-11-17", endDate: "2026-11-19" }),
        ev({ name: "Running", startDate: "2026-11-01", endDate: "2026-11-03" }),
        ev({ name: "Old", startDate: "2026-09-07" }),
        ev({ name: "A no date" }),
        ev({ name: "Z no date", tier: "TOP" }),
      ],
      "2026-11-02",
    );
    expect(g.months.map((m) => m.label)).toEqual(["November 2026", "February 2027"]);
    expect(g.months[0].items.map((e) => e.name)).toEqual(["Running", "Soon"]);
    expect(g.undated.map((e) => e.name)).toEqual(["Z no date", "A no date"]);
    expect(g.past.map((e) => e.name)).toEqual(["Old"]);
  });

  it("matches the same event across years and editions, but not a different year", () => {
    expect(sameEvent({ name: "Aero India 2027", startDate: null }, { name: "16th edition Aero India", startDate: "2027-02-08" })).toBe(true);
    expect(sameEvent({ name: "Aero India 2027", startDate: null }, { name: "Aero India 2025", startDate: null })).toBe(false);
    expect(sameEvent({ name: "Bharat Defence Tech Show 2027", startDate: null }, { name: "Battery Show India 2027", startDate: null })).toBe(false);
  });

  it("keeps links to http and https", () => {
    expect(safeEventUrl("https://aeroindia.gov.in")).toBe("https://aeroindia.gov.in/");
    expect(safeEventUrl("javascript:alert(1)")).toBeNull();
    expect(safeEventUrl("not a link")).toBeNull();
  });

  it("the keyword check drops what isn't an upcoming event, before any AI", () => {
    expect(looksLikeEvent("Battery Show India to be held in October")).toBe(true);
    expect(looksLikeEvent("Family office conclave in Mumbai on 12 March")).toBe(true);
    expect(looksLikeEvent("Solar stocks rally as tender wins rise")).toBe(false);
    expect(looksLikeEvent("Summit reached on the trek")).toBe(false);
    // Conventions and W.Media's CDC series (2026-11-04)
    expect(looksLikeEvent("Mumbai Cloud and Datacenter Convention & Awards 2026, 27th November 2026")).toBe(true);
    expect(looksLikeEvent("Coming soon! Chennai CDC and Interconnect World 2026")).toBe(true);
  });

  it("keeps only the top expos and networking events; bank and family office events are their own category", () => {
    expect(keepFound({ kind: "SECTOR_EXPO", tier: "WORTH_A_LOOK" })).toBe(false);
    expect(keepFound({ kind: "SECTOR_EXPO", tier: "TOP" })).toBe(true);
    expect(keepFound({ kind: "NETWORKING", tier: "WORTH_A_LOOK" })).toBe(false);
    expect(keepFound({ kind: "BANKER", tier: "WORTH_A_LOOK" })).toBe(true);
    expect(keepFound({ kind: "FAMILY_OFFICE", tier: "WORTH_A_LOOK" })).toBe(true);
    // Every starting priority sector exists, so a typo can't silently demote one
    for (const p of PRIORITY_SECTORS) expect(STARTER_SECTORS.some((s) => s.name === p)).toBe(true);
  });

  it("keeps every major expo in a priority sector, not only the flagship (Raksha Expo, 2026-12-05)", () => {
    const raksha = { kind: "SECTOR_EXPO", tier: "WORTH_A_LOOK", sector: "Defence and aerospace" };
    expect(keepFound(raksha, PRIORITY_SECTORS)).toBe(true);
    expect(keepFound(raksha)).toBe(false); // no priority list given: old behaviour
    expect(keepFound({ ...raksha, sector: "Logistics" }, PRIORITY_SECTORS)).toBe(false);
    expect(keepFound({ kind: "NETWORKING", tier: "WORTH_A_LOOK", sector: "Defence and aerospace" }, PRIORITY_SECTORS)).toBe(false);
  });

  it("Raksha Expo headlines pass the free checks before the AI", () => {
    expect(looksLikeEvent("Telangana to host three-day Raksha Expo from December 7")).toBe(true);
    expect(looksLikeEvent("Hyderabad to host first integrated Raksha Expo in December")).toBe(true);
    const defence = STARTER_SECTORS.filter((s) => s.name === "Defence and aerospace");
    expect(sectorRegex(defence).test("Raksha Expo 2026, Bharat Future City")).toBe(true);
    expect(sectorRegex(defence).test("DRDO industry meet")).toBe(true);
  });

  it("updates live sector rows once: adds keywords, replaces only an unchanged starter search", () => {
    const old = { name: "Defence and aerospace", keywords: ["defence", "defense", "aero", "aviation", "drone", "uav"], query: "India defence aerospace expo OR show OR conclave drone" };
    const upd = updatedSector(old);
    expect(upd?.keywords).toContain("raksha");
    expect(upd?.keywords).toContain("defence");
    expect(upd?.query).toContain("raksha");
    // The team's own search is kept; keywords they added are kept
    const custom = updatedSector({ ...old, keywords: [...old.keywords, "armour"], query: "my own search" });
    expect(custom?.query).toBe("my own search");
    expect(custom?.keywords).toContain("armour");
    // Already up to date, or not a sector being updated: nothing to do
    expect(updatedSector({ ...old, ...upd! })).toBeNull();
    expect(updatedSector({ name: "Fintech", keywords: [], query: null })).toBeNull();
  });

  it("spends nothing on events already tracked with a date, and gives every search a turn", () => {
    const tracked = [{ name: "Bengaluru Tech Summit 2026", startDate: "2026-11-17" }, { name: "IVCA Conclave 2027", startDate: null }];
    expect(mentionsTracked("Bengaluru Tech Summit to focus on AI", tracked)).toBe(true);
    expect(mentionsTracked("IVCA Conclave dates announced", tracked)).toBe(false);
    expect(roundRobin([[1, 2, 3], [4], [5, 6]])).toEqual([1, 4, 5, 2, 6, 3]);
  });

  it("writes the PE Events message", () => {
    const e = ev({
      name: "Space Expo",
      tier: "TOP",
      sector: "Space",
      city: "Bengaluru",
      venue: "BIEC",
      description: "A trade show for space companies.",
      startDate: "2027-03-01",
      endDate: "2027-03-03",
      why: "Worth meeting founders.",
      url: "https://example.com/",
    });
    expect(eventText(e, true)).toBe(
      "⭐ *NEW TOP EVENT*\n*Space Expo*\n\n📅 1–3 Mar 2027 (check dates)\n🏙️ Bengaluru\n📍 BIEC\n\n🏷️ Sector expo · Space\n\nA trade show for space companies.\n\n💡 Worth meeting founders.\n\n🔗 https://example.com/",
    );
    expect(eventText(e, false).split("\n")[0]).toBe("🔄 *UPDATED EVENT*");
    expect(eventText(ev({ name: "No date" }), true)).toBe("🆕 *NEW EVENT*\n*No date*\n\n📅 Date to be confirmed\n\n🏷️ Sector expo");
  });

  it("sums up the first listing read in one message", () => {
    const text = eventDigestText([ev({ name: "B", tier: "TOP", startDate: "2027-02-01", city: "Pune" }), ev({ name: "A", tier: "TOP", startDate: "2027-01-01" }), ev({ name: "C", startDate: "2027-01-01" })]);
    expect(text).toBe("📅 *3 upcoming events added to the Events tab*\n\n⭐ 1 Jan 2027: A\n⭐ 1 Feb 2027: B, Pune\n\nFrom now on, only new events are posted here.");
  });

  it("reads EventsEye rows", () => {
    const html = `<tr><td><a href="f-solar-show-1-1.html"><b>SOLAR &amp; STORAGE SHOW</b><i>Solar and storage trade fair</i></a></td><td>every year</td>
      <td><a href="cy1_trade-shows-pune.html">Pune</a><a href="pl1_trade-shows_pune_1.html">Pune Centre</a></td><td>03/29/2027<br><i>4 days</i></td></tr><tr><td>header</td></tr>`;
    expect(parseEventsEye(html)).toEqual([
      {
        url: "https://www.eventseye.com/fairs/f-solar-show-1-1.html",
        site: "EventsEye",
        name: "SOLAR & STORAGE SHOW",
        description: "Solar and storage trade fair",
        city: "Pune",
        venue: "Pune Centre",
        startDate: "2027-03-29",
        endDate: "2027-04-01",
      },
    ]);
  });

  it("reads TradeIndia fairs, in India only", () => {
    const data = {
      props: {
        list: [
          { fair_name: "Water Expo 2027", fair_date: "Thu, 25 Feb, 2027 - Sat, 27 Feb, 2027", fair_url: "https://wwww.tradeindia.com/tradeshows/1/water.html", city: "Chennai", venue: "Trade Centre", country: "India", fair_categories: [{ category_name: "Machinery" }] },
          { fair_name: "Abroad Expo", fair_date: "Thu, 25 Feb, 2027", fair_url: "https://www.tradeindia.com/tradeshows/2/x.html", country: "China" },
        ],
      },
    };
    const got = parseTradeIndia(`<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(data)}</script>`);
    expect(got.map((g) => [g.name, g.startDate, g.endDate, g.url, g.description])).toEqual([["Water Expo 2027", "2027-02-25", "2027-02-27", "https://www.tradeindia.com/tradeshows/1/water.html", "Machinery"]]);
    expect(parseTradeIndia("<html>changed</html>")).toEqual([]);
  });

  it("reads Eventbrite, in person only", () => {
    const data = {
      search_data: {
        events: {
          results: [
            { name: "Founders meet", url: "https://www.eventbrite.com/e/1?aff=x", start_date: "2027-01-05", end_date: "2027-01-05", primary_venue: { name: "Hall", address: { city: "Mumbai" } } },
            { name: "Webinar", url: "https://www.eventbrite.com/e/2", start_date: "2027-01-05", is_online_event: true },
          ],
        },
      },
    };
    const got = parseEventbrite(`window.__SERVER_DATA__ = ${JSON.stringify(data)};\n`);
    expect(got.map((g) => [g.name, g.url, g.city, g.endDate])).toEqual([["Founders meet", "https://www.eventbrite.com/e/1", "Mumbai", null]]);
  });

  it("keeps listings that are upcoming, in our sectors and not listed twice", () => {
    const item = (name: string, startDate: string, url: string, description = ""): ListingItem => ({ name, startDate, url, description, site: "EventsEye", city: null, venue: null, endDate: null });
    const got = usableListings(
      [
        item("Solar Expo 2027", "2027-03-01", "https://a.example/1"),
        item("Solar Expo", "2027-03-02", "https://b.example/2"),
        item("Battery Show", "2027-01-01", "https://a.example/3"),
        item("Wedding Fair", "2027-01-01", "https://a.example/4"),
        item("Old Solar Fair", "2026-01-01", "https://a.example/5"),
        item("Far Solar Fair", "2030-01-01", "https://a.example/6"),
      ],
      "2026-11-02",
      sectorRegex(STARTER_SECTORS),
      (a, b) => sameEvent(a, b),
    );
    expect(got.map((g) => g.name)).toEqual(["Battery Show", "Solar Expo 2027"]);
  });

  it("matches sector keywords, and short ones only as whole words", () => {
    const re = sectorRegex([{ keywords: ["ev", "batter"] }]);
    expect(re.test("India EV Show")).toBe(true);
    expect(re.test("Battery Expo")).toBe(true);
    expect(re.test("Every Wedding Fair")).toBe(false);
    expect(sectorRegex([]).test("anything")).toBe(false);
  });

  it("only adds a sector with real headlines behind it that the fund could back and we don't already cover", () => {
    const keys = new Set(["H1", "H2", "H3", "H4", "H5"]);
    const p = (name: string, evidence_keys = ["H1", "H2", "H3", "H4"], keywords = ["kw " + name.toLowerCase().slice(0, 6)]) => ({ name, keywords, query: "India show expo", why: "Money is moving.", evidence_keys });
    const existing = [{ name: "Space", keywords: ["space"] }, { name: "Switched off sector", keywords: ["other"] }];
    expect(vetProposals([p("Agri lending")], existing, keys)).toEqual([]);
    expect(vetProposals([p("Real estate tech")], existing, keys)).toEqual([]);
    expect(vetProposals([p("Biofuels", ["H1", "H2", "H3"])], existing, keys)).toEqual([]);
    expect(vetProposals([p("Biofuels", ["H1", "H1", "H1", "H1"])], existing, keys)).toEqual([]);
    expect(vetProposals([p("Biofuels", ["H1", "H2", "H3", "H99"])], existing, keys)).toEqual([]);
    expect(vetProposals([p("Sector for switched things")], existing, keys)).toEqual([]);
    expect(vetProposals([p("Biofuels", undefined, ["space"])], existing, keys)).toEqual([]);
    expect(vetProposals([p("Biofuels", undefined, ["bio.*("])], existing, keys)).toEqual([]);
    expect(vetProposals([p("Biofuels"), p("Quantum sensing"), p("Critical minerals")], existing, keys).map((s) => s.name)).toEqual(["Biofuels", "Quantum sensing"]);
  });

  it("ranks sectors by deals with real headlines, and writes the monthly message", () => {
    const top = rankSectors([{ name: "A", keys: ["H1", "H1"] }, { name: "B", keys: ["H1", "H2"] }, { name: "Made up", keys: ["H9"] }], new Set(["H1", "H2"]));
    expect(top).toEqual([{ name: "B", deals: 2 }, { name: "A", deals: 1 }]);
    expect(fundingText({ summary: "AI led.", top, added: ["Biofuels"] })).toBe(
      "📈 *WHERE THE MONEY WENT*\nLast 30 days of funding headlines\n\nAI led.\n\n• B: 2 deals\n• A: 1 deal\n\n🆕 Now tracking events for: Biofuels. Switch off in the Events tab if not useful.",
    );
  });

  it("scans every day from 9 am (SPEC §15.14.1, was Monday and Thursday)", () => {
    expect(isScanDue("Mon", 8)).toBe(false);
    expect(isScanDue("Mon", 9)).toBe(true);
    expect(isScanDue("Thu", 9)).toBe(true);
    expect(isScanDue("Tue", 12)).toBe(true);
    expect(isScanDue("Sun", 23)).toBe(true);
  });

  it("builds the search with its time window", () => {
    expect(decodeURIComponent(eventNewsUrl("India space expo", 7))).toContain("India space expo when:7d");
  });

  it("the starting list is well formed, with no event already over", () => {
    expect(new Set(EVENT_SEEDS.map((s) => s.name)).size).toBe(EVENT_SEEDS.length);
    for (const s of EVENT_SEEDS) {
      expect(EVENT_KINDS).toContain(s.kind);
      expect(EVENT_SECTORS).toContain(s.sector);
      if (s.startDate) expect(s.startDate >= "2026-11-02").toBe(true);
      if (s.endDate) expect(s.endDate >= (s.startDate as string)).toBe(true);
      if (!s.startDate) expect(s.dateNote).toBeTruthy();
      if (s.datesConfirmed) expect(s.startDate).toBeTruthy();
    }
  });
});

describe("events under way, organiser sites (SPEC §15.14, 2026-12-11)", () => {
  it("keeps an event until it has ended", () => {
    expect(notOver("2026-12-09", "2026-12-13", "2026-12-11")).toBe(true); // under way
    expect(notOver("2026-12-09", "2026-12-10", "2026-12-11")).toBe(false);
    expect(notOver("2026-12-09", null, "2026-12-11")).toBe(true); // no end stated: 3 days of grace
    expect(notOver("2026-12-07", null, "2026-12-11")).toBe(false);
    expect(notOver(null, null, "2026-12-11")).toBe(true);
  });

  it("reads only an organiser's own site, never news or listing links", () => {
    expect(organiserSite("https://www.ivcaconclave.com/")).toBe("https://www.ivcaconclave.com/");
    expect(organiserSite("https://news.google.com/rss/articles/abc")).toBeNull();
    expect(organiserSite("https://www.eventbrite.com/e/x-123")).toBeNull();
    expect(organiserSite("https://www.tradeindia.com/tradeshows/1/x.html")).toBeNull();
    expect(organiserSite("javascript:alert(1)")).toBeNull();
    expect(organiserSite(null)).toBeNull();
  });

  it("takes the title and the text around each date from a page", () => {
    const html = `<html><head><title>Example Conclave 2027 - 18-19 Feb, Mumbai</title><script>var x="1 Jan 2020"</script></head>
      <body><h1>Example Conclave</h1><p>The 16th edition: 18 and 19 February 2027, Mumbai.</p><p>Last year: 10 and 11 March 2026.</p>
      <p>Defence show 3rd &ndash; 4th February 2027 at the convention centre</p></body></html>`;
    const t = siteDateText(html);
    expect(t).toContain("Page title: Example Conclave 2027 - 18-19 Feb, Mumbai");
    expect(t).toContain("18 and 19 February 2027");
    expect(t).toContain("10 and 11 March 2026");
    expect(t).toContain("3rd – 4th February 2027");
    expect(t).not.toContain("1 Jan 2020"); // scripts are not read
  });

  it("spends nothing on a page with no date", () => {
    expect(siteDateText("<html><title>Home</title><body>Investment banking and advisory</body></html>")).toBe("");
  });
});

describe("cyber security sector (SPEC §15.15, 2026-12-11)", () => {
  const cyber = STARTER_SECTORS.filter((s) => s.name === "Cybersecurity");
  it("is a priority sector with its own search", () => {
    expect(cyber).toHaveLength(1);
    expect(PRIORITY_SECTORS.has("Cybersecurity")).toBe(true);
    expect(cyber[0].query).toMatch(/cybersecurity/i);
  });
  it("lets cyber events through the free check, not fire safety fairs", () => {
    const re = sectorRegex(cyber);
    expect(re.test("Nullcon Goa 2027")).toBe(true);
    expect(re.test("CyberSec India Expo and Conference")).toBe(true);
    expect(re.test("HOMELAND SECURITY EXPO - INDIA")).toBe(true);
    expect(re.test("Fire Safety Security Expo 2026")).toBe(false);
  });
});

describe("hot funding themes on the events radar (SPEC §15.15, 2026-12-11)", () => {
  it("maps Funding tab sectors and sub-sectors to events sectors", () => {
    expect(eventSectorFor("AI and enterprise software", "Cybersecurity")).toBe("Cybersecurity");
    expect(eventSectorFor("Defence and aerospace", "Space and satellites")).toBe("Space");
    expect(eventSectorFor("Deep tech and semiconductors", "Robotics and physical AI")).toBe("Robotics and deep tech");
    expect(eventSectorFor("Energy and power", "Batteries and storage")).toBe("Batteries and storage");
    expect(eventSectorFor("Consumer tech and commerce", "Consumer apps and media")).toBe("Consumer");
    expect(eventSectorFor("Real estate and construction", "Proptech")).toBeNull();
    expect(eventSectorFor("Climate adaptation", null)).toBe("Climate adaptation"); // a new funding sector counts by its own name
  });

  it("calls a theme hot on deals or on money", () => {
    const hot = hotThemes([
      { sector: "Fintech", subSector: "Lending", deals: 6, usdM: 100 },
      { sector: "Fintech", subSector: "Payments", deals: 5, usdM: 20 },
      { sector: "Mobility and EV", subSector: "EV makers", deals: 3, usdM: 400 },
      { sector: "Logistics and B2B commerce", subSector: null, deals: 4, usdM: 20 },
      { sector: "Real estate and construction", subSector: null, deals: 40, usdM: 900 },
    ]);
    expect(hot.map((h) => h.name)).toEqual(["Fintech", "Mobility and auto components"]);
    expect(hot[0]).toEqual({ name: "Fintech", deals: 11, usdM: 120 });
  });

  it("sets priority, takes back only its own, and never undoes the team", () => {
    const hot = [{ name: "Fintech", deals: 30, usdM: 500 }, { name: "Education and skilling", deals: 12, usdM: 80 }, { name: "Water", deals: 10, usdM: 10 }, { name: "Space", deals: 10, usdM: 10 }];
    const rows = [
      { name: "Fintech", enabled: true, priority: false },
      { name: "Water", enabled: false, priority: false }, // switched off by the team
      { name: "Space", enabled: true, priority: true }, // already priority
      { name: "Consumer", enabled: true, priority: true }, // set by the tracker, now cooled
      { name: "Logistics", enabled: true, priority: false }, // set by the tracker, then switched off by the team
    ];
    const p = planHot(hot, rows, { auto: ["Consumer", "Logistics"], off: [] });
    expect(p.on).toEqual(["Fintech", "Education and skilling"]);
    expect(p.create).toEqual(["Education and skilling"]);
    expect(p.cool).toEqual(["Consumer"]);
    expect(p.auto).toEqual(["Fintech", "Education and skilling"]);
    expect(p.off).toEqual(["Logistics"]);
    expect(planHot([{ name: "Logistics", deals: 50, usdM: 0 }], rows, p).on).toEqual([]);
  });
});

describe("advanced manufacturing sector (SPEC §15.15, 2026-12-11)", () => {
  const adv = STARTER_SECTORS.filter((s) => s.name === "Advanced manufacturing");
  it("is priority, and only its advanced parts pass the free check", () => {
    expect(PRIORITY_SECTORS.has("Advanced manufacturing")).toBe(true);
    expect(PRIORITY_SECTORS.has("Industrials and manufacturing")).toBe(false);
    const re = sectorRegex(adv);
    expect(re.test("India Additive Manufacturing Summit")).toBe(true);
    expect(re.test("Specialty Chemicals World Expo")).toBe(true);
    expect(re.test("Precision Engineering Expo")).toBe(true);
    expect(re.test("ENGIEXPO Industrial Machinery & Engineering Expo")).toBe(false);
    expect(re.test("Fastener Fair India")).toBe(false);
  });
  it("takes the advanced funding sub-sectors, leaves the rest to industrials", () => {
    expect(eventSectorFor("Manufacturing and industrials", "Precision engineering and components")).toBe("Advanced manufacturing");
    expect(eventSectorFor("Manufacturing and industrials", "Specialty chemicals and materials")).toBe("Advanced manufacturing");
    expect(eventSectorFor("Manufacturing and industrials", "Industrial automation")).toBe("Advanced manufacturing");
    expect(eventSectorFor("Deep tech and semiconductors", "Advanced materials")).toBe("Advanced manufacturing");
    expect(eventSectorFor("Manufacturing and industrials", "Packaging and plastics")).toBe("Industrials and manufacturing");
    expect(eventSectorFor("Deep tech and semiconductors", "Robotics and physical AI")).toBe("Robotics and deep tech");
  });
});

describe("our own deals hold a sector (SPEC §15.15, 2026-12-12)", () => {
  it("maps pipeline sectors, advanced industrial sub-sectors only", () => {
    expect(eventSectorForDeal("EV & Charging", "Electric two-wheelers")).toBe("Mobility and auto components");
    expect(eventSectorForDeal("Technology & SaaS", "Quantum-safe cybersecurity")).toBe("Cybersecurity");
    expect(eventSectorForDeal("Technology & SaaS", "Data Centre Cooling Solutions")).toBe("Data centres and digital infrastructure");
    expect(eventSectorForDeal("Industrial Products", "Water-positive industrial cooling")).toBe("Advanced manufacturing");
    expect(eventSectorForDeal("Energy Transition", "Power quality equipment manufacturing")).toBe("Advanced manufacturing");
    expect(eventSectorForDeal("Defence, Aerospace & Drones", "Precision components for defence & space")).toBe("Advanced manufacturing");
    expect(eventSectorForDeal("Industrial Products", "Valves")).toBeNull();
    expect(eventSectorForDeal("Real Estate & Hospitality", null)).toBeNull();
    expect(eventSectorForDeal(null, null)).toBeNull();
  });

  it("holds a sector at 2 P1 deals or 2 portfolio companies", () => {
    const held = heldByDeals([
      { sector: "EV & Charging", subSector: null, p1: true, invested: false },
      { sector: "EV & Charging", subSector: null, p1: true, invested: false },
      { sector: "Space Tech", subSector: null, p1: false, invested: true },
      { sector: "Space Tech", subSector: null, p1: false, invested: true },
      { sector: "Recycling", subSector: null, p1: false, invested: true },
      { sector: "Fintech", subSector: null, p1: true, invested: false },
    ]);
    expect(held).toEqual([
      { name: "Mobility and auto components", p1: 2, invested: 0 },
      { name: "Space", p1: 0, invested: 2 },
    ]);
  });
});
