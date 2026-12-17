import { describe, expect, it } from "vitest";
import { isCertain, isOwnCompanyDomain, localMatchesName, nameCandidates, readBankers } from "@/lib/domain/bankerRead";

// Made-up names, firms and numbers only.
const contactPage = `Thank you
For further information please contact
Madeup Advisory Services Pvt. Ltd.
Asha Kumari Vice President asha.kumari@madeupadv.com +91 98200 00001
Ravi Tester Associate rtester@madeupadv.com +91 98200 00002
deals@madeupadv.com`;

describe("bankerRead", () => {
  it("matches an email's local part to a printed name", () => {
    expect(localMatchesName("asha.kumari", "Asha Kumari")).toBe(true);
    expect(localMatchesName("rtester", "Ravi Tester")).toBe(true);
    expect(localMatchesName("asha", "Asha Kumari")).toBe(true);
    expect(localMatchesName("someoneelse", "Asha Kumari")).toBe(false);
  });

  it("finds name-like runs and drops title words", () => {
    const names = nameCandidates("Asha Kumari Vice President").map((n) => n.name);
    expect(names).toContain("Asha Kumari");
    expect(names).not.toContain("Vice President");
  });

  it("reads a firm and its people with titles and phones", () => {
    const r = readBankers(["Cover", contactPage], { company: "Widgetco Foods" });
    expect(r.firms).toHaveLength(1);
    const f = r.firms[0];
    expect(f.domain).toBe("madeupadv.com");
    expect(f.name).toBe("Madeup Advisory Services Pvt. Ltd");
    expect(f.email).toBe("deals@madeupadv.com");
    expect(f.people.map((p) => p.name)).toEqual(["Asha Kumari", "Ravi Tester"]);
    expect(f.people[0]).toMatchObject({ title: "Vice president", page: 2, confidence: "high" });
    expect(f.people[0].phone?.replace(/\D/g, "")).toBe("919820000001");
  });

  it("never reads ours, free mail or the company's own domain as a firm", () => {
    const page = "Asha Kumari asha@niveshaay.com\nRavi Tester ravi.tester@gmail.com\nCfo Person cfo@widgetco.in";
    expect(readBankers([page], { company: "Widgetco Foods" }).firms).toEqual([]);
    expect(isOwnCompanyDomain("widgetco.in", "Widgetco Foods")).toBe(true);
    expect(isOwnCompanyDomain("madeupadv.com", "Widgetco Foods")).toBe(false);
  });

  it("marks a name it couldn't tie to the email as a check", () => {
    const r = readBankers(["Asha Kumari Director x9@madeupadv.com"], { company: "Widgetco Foods" });
    expect(r.firms[0].people[0]).toMatchObject({ confidence: "check" });
  });

  it("never takes an address word or a short title as part of a name", () => {
    expect(nameCandidates("Near JB Towers").map((n) => n.name)).not.toContain("Near JB");
    expect(nameCandidates("Asha Kumari SVP").map((n) => n.name)).toEqual(["Asha Kumari"]);
  });

  it("drops a phone number that runs into an email", () => {
    const r = readBankers(["Asha Kumari +91 98200 00001asha@madeupadv.com"], { company: "Widgetco Foods" });
    expect(r.firms[0].people[0]).toMatchObject({ name: "Asha Kumari", email: "asha@madeupadv.com" });
  });

  it("is certain only with a matched name at a stored firm or one printed as an adviser", () => {
    const [f] = readBankers([contactPage], { company: "Widgetco Foods" }).firms;
    expect(isCertain(f.people[0], f, false)).toBe(true);
    expect(isCertain({ ...f.people[0], confidence: "check" }, f, true)).toBe(false);
    expect(isCertain({ ...f.people[0], name: "" }, f, true)).toBe(false);
    // Could be the company itself under a project name: waits unless the firm is already stored.
    const plain = { name: "Madeup Foods Private Limited", confidence: "high" as const };
    expect(isCertain(f.people[0], plain, false)).toBe(false);
    expect(isCertain(f.people[0], plain, true)).toBe(true);
    expect(isCertain(f.people[0], { name: "Madeupadv", confidence: "check" }, false)).toBe(false);
  });

  it("reads nothing from a scanned deck", () => {
    expect(readBankers(["", ""], { company: "Widgetco Foods" }).firms).toEqual([]);
  });
});
