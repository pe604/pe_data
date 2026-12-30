import { describe, expect, it } from "vitest";
import { checkDue, checkPlan, isThirdParty, NOTE_NO_DATE, NOTE_NOT_FOUND, NOTE_UNREADABLE, noteMonth, organiserLinks, organiserText, registrationLink, searchName, siteOf, type CheckedEvent } from "@/lib/domain/eventCheck";

// SPEC §15.14.2: dates and the link come only from the organiser's own site. Made-up events and sites only.

const ev = (over: Partial<CheckedEvent> = {}): CheckedEvent => ({
  name: "Example Deep Tech Summit 2027",
  tier: "TOP",
  status: "NEW",
  startDate: "2027-01-12",
  endDate: null,
  dateNote: null,
  datesConfirmed: true,
  url: "https://news.google.com/rss/articles/abc",
  city: "New Delhi",
  venue: null,
  ...over,
});
const today = "2026-12-28";
const found = (over: Record<string, unknown> = {}) => ({ kind: "FOUND" as const, read: { pageUrl: "https://examplesummit.in/", signupUrl: null, start: null, end: null, month: null, city: null, venue: null, ...over } });

describe("which sites are the organiser's", () => {
  it("never takes news, listings, social or search as the organiser", () => {
    for (const u of ["https://news.google.com/rss/articles/x", "https://www.tradeindia.com/tradeshows/1/x.html", "https://www.eventseye.com/fairs/f-x-1.html", "https://www.eventbrite.com/e/x-1", "https://allevents.in/mumbai/x", "https://luma.com/abc", "https://economictimes.indiatimes.com/x", "https://in.linkedin.com/company/x", "https://www.bing.com/search?q=x", "javascript:alert(1)"])
      expect(isThirdParty(u), u).toBe(true);
    expect(isThirdParty(null)).toBe(true);
    expect(isThirdParty("https://www.examplesummit.in/")).toBe(false);
  });
  it("knows a site from its subdomains", () => {
    expect(siteOf("visitor.examplesummit.co.in")).toBe("examplesummit.co.in");
    expect(siteOf("www.example.com")).toBe("example.com");
  });
  it("searches with a clean name", () => expect(searchName('Data & Cloud "Expo" 2027')).toBe("Data Cloud Expo 2027"));
});

describe("reading the organiser's page", () => {
  const html = `<html><head><title>EXPO 2027 | 11 - 13 January 2027 | Bengaluru</title><meta name="description" content="Data centre expo"><script>var d="1 Jan 2020"</script></head>
    <body><h1>Example Expo 2027</h1><p>11-12-13 JANUARY 2027, Bengaluru</p><p>Next summit: March, 2027 in New Delhi</p>
    <a href="exhibitor-registration.php">Book My Space</a><a href="pdf/registration.pdf">Download Registration Form</a>
    <a href="/visitor-registration/">Visitor Registration – entry free</a><a href="https://www.example-sponsor.com/">Sponsor</a>
    <a href="https://www.examplevenue.in/">Official website</a></body></html>`;
  it("gives the title, headings and the text around every date, month and year included", () => {
    const t = organiserText(html);
    expect(t).toContain("Page title: EXPO 2027 | 11 - 13 January 2027 | Bengaluru");
    expect(t).toContain("Headings: Example Expo 2027");
    expect(t).toContain("11-12-13 JANUARY 2027");
    expect(t).toContain("March, 2027");
    expect(t).not.toContain("1 Jan 2020");
  });
  it("finds the visitor sign-up, not exhibitor, sponsor or PDF links", () => {
    expect(registrationLink(html, "https://examplexpo.com/")).toBe("https://examplexpo.com/visitor-registration/");
    expect(registrationLink(`<a href="https://luma.com/abc">Register now</a>`, "https://examplexpo.com/")).toBe("https://luma.com/abc");
    expect(registrationLink(`<a href="https://unrelated.com/r">Register now</a>`, "https://examplexpo.com/")).toBeNull();
    expect(registrationLink(`<a href="#">Register</a><a href="mailto:a@b.c">Register</a>`, "https://examplexpo.com/")).toBeNull();
  });
  it("takes the organiser's site from a listing page", () => {
    const listing = `<script type="application/ld+json">{"@type":"Event","organizer":{"url":"https:\\/\\/www.examplexpo.com"}}</script>
      <a href="https://www.facebook.com/x">fb</a><a href="https://www.examplelisting.com/other">More fairs</a><a href="http://www.examplexpo.com">Website</a>`;
    expect(organiserLinks(listing, "https://www.examplelisting.com/fairs/x.html")).toEqual(["https://www.examplexpo.com/"]);
  });
});

describe("what the check writes", () => {
  it("puts the organiser's dates and sign-up link in place of a listing's, and moves the old link to the sources", () => {
    const p = checkPlan(ev(), found({ start: "2027-03-10", end: "2027-03-11", signupUrl: "https://examplesummit.in/register" }), today);
    expect(p).toMatchObject({ startDate: "2027-03-10", endDate: "2027-03-11", datesConfirmed: true, url: "https://examplesummit.in/register", checkNote: null, datesChanged: true, oldLinkToSources: "https://news.google.com/rss/articles/abc" });
  });
  it("same dates: confirmed, nothing to tell", () => {
    const p = checkPlan(ev({ datesConfirmed: false }), found({ start: "2027-01-12" }), today);
    expect(p).toMatchObject({ datesConfirmed: true, datesChanged: false, url: "https://examplesummit.in/" });
  });
  it("a month only: the wrong day goes, the month is noted, not confirmed", () => {
    const p = checkPlan(ev(), found({ month: "2027-03" }), today);
    expect(p).toMatchObject({ startDate: null, endDate: null, datesConfirmed: false, dateNote: noteMonth("2027-03"), datesChanged: true });
    expect(noteMonth("2027-03")).toBe("The organiser's site gives March 2027, no exact dates yet");
    expect(checkPlan(ev({ startDate: "2027-03-04" }), found({ month: "2027-03" }), today)).toMatchObject({ startDate: "2027-03-04", datesConfirmed: false, datesChanged: false });
  });
  it("never takes a past edition or another year's", () => {
    expect(checkPlan(ev(), found({ start: "2026-03-10" }), today)).toMatchObject({ startDate: "2027-01-12", datesConfirmed: false, checkNote: NOTE_NO_DATE });
    expect(checkPlan(ev(), found({ start: "2028-03-10" }), today)).toMatchObject({ datesConfirmed: false, checkNote: NOTE_NO_DATE });
  });
  it("no organiser page: no link, not verified, the old link kept as a source", () => {
    expect(checkPlan(ev(), { kind: "NOT_FOUND" }, today)).toMatchObject({ url: null, datesConfirmed: false, checkNote: NOTE_NOT_FOUND, startDate: "2027-01-12", oldLinkToSources: "https://news.google.com/rss/articles/abc" });
  });
  it("the organiser's site down for a day: its link stays", () => {
    expect(checkPlan(ev({ url: "https://examplesummit.in/" }), { kind: "UNREADABLE" }, today)).toMatchObject({ url: "https://examplesummit.in/", datesConfirmed: false, checkNote: NOTE_UNREADABLE, oldLinkToSources: null });
  });
  it("checks weekly, daily in the last month", () => {
    expect(checkDue(null, null, today)).toBe(true);
    expect(checkDue("2026-12-25T10:00:00Z", "2027-06-01", today)).toBe(false);
    expect(checkDue("2026-12-21T10:00:00Z", "2027-06-01", today)).toBe(true);
    expect(checkDue("2026-12-27T10:00:00Z", "2027-01-11", today)).toBe(true);
  });
});

describe("a date must be on the page", () => {
  it("accepts the page's own wording, refuses a worked-out date", async () => {
    const { statedIn } = await import("@/lib/domain/eventCheck");
    expect(statedIn("held on 16th, 17th and 18th September 2027 at the expo centre", "2027-09-16")).toBe(true);
    expect(statedIn("Sep 16-18, 2027", "2027-09-18")).toBe(true);
    expect(statedIn("11 - 13 January 2027", "2027-01-12")).toBe(false);
    expect(statedIn("March, 2027 in New Delhi", "2027-03-10")).toBe(false);
    expect(statedIn("16 September 2026", "2027-09-16")).toBe(false);
  });
});
