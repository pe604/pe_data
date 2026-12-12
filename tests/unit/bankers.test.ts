import { describe, expect, it } from "vitest";
import {
  bankersFromQuery,
  bankersQuery,
  linkedInUrl,
  normFirmKey,
  normPersonKey,
  outcomeOf,
  reachedId,
  sortDeals,
  sortFirms,
  stageToday,
  statsOf,
  type BankerDeal,
  type FirmCard,
} from "@/lib/domain/bankers";

const deal = (p: Partial<BankerDeal>): BankerDeal => ({
  companyId: p.company ?? "x",
  company: "Made-up Co",
  status: "PIPELINE",
  stage: "NOT_ASSIGNED",
  exitStage: null,
  dateReceived: null,
  ...p,
});

describe("outcome and stage (SPEC §15.23)", () => {
  it("passed is rejected before Internal Discussion; rejected is at it or later", () => {
    expect(outcomeOf(deal({ status: "REJECTED", exitStage: "NOT_ASSIGNED" }))).toBe("passed");
    expect(outcomeOf(deal({ status: "REJECTED", exitStage: "CALL_PENDING" }))).toBe("passed");
    expect(outcomeOf(deal({ status: "REJECTED", exitStage: null }))).toBe("passed");
    expect(outcomeOf(deal({ status: "REJECTED", exitStage: "INTERNAL_DISCUSSION" }))).toBe("rejected");
    expect(outcomeOf(deal({ status: "REJECTED", exitStage: "DUE_DILIGENCE" }))).toBe("rejected");
    expect(outcomeOf(deal({ status: "INVESTED" }))).toBe("invested");
    expect(outcomeOf(deal({ status: "PIPELINE", stage: "DUE_DILIGENCE" }))).toBe("pipeline");
  });

  it("reached Internal Discussion counts stage today, stage at exit, and invested", () => {
    expect(reachedId(deal({ stage: "CALL_PENDING" }))).toBe(false);
    expect(reachedId(deal({ stage: "INTERNAL_DISCUSSION" }))).toBe(true);
    expect(reachedId(deal({ status: "REJECTED", stage: "DUE_DILIGENCE", exitStage: "CALL_PENDING" }))).toBe(false);
    expect(reachedId(deal({ status: "REJECTED", exitStage: "SCUTTLEBUTT" }))).toBe(true);
    expect(reachedId(deal({ status: "INVESTED", stage: "NOT_ASSIGNED" }))).toBe(true);
  });

  it("stage today reads as the deal stands", () => {
    expect(stageToday(deal({ stage: "ALLOCATION" }))).toBe("Allocation");
    expect(stageToday(deal({ status: "REJECTED", exitStage: "CALL_PENDING" }))).toBe("Rejected at Call Pending");
    expect(stageToday(deal({ status: "INVESTED" }))).toBe("Invested");
  });

  it("stats count each outcome and the last deal date", () => {
    const s = statsOf([
      deal({ dateReceived: "2026-03-01" }),
      deal({ status: "REJECTED", exitStage: "NOT_ASSIGNED", dateReceived: "2026-05-02" }),
      deal({ status: "REJECTED", exitStage: "ALLOCATION" }),
      deal({ status: "INVESTED", dateReceived: "2025-01-01" }),
    ]);
    expect(s).toEqual({ sent: 4, pipeline: 1, passed: 1, rejected: 1, invested: 1, reachedId: 2, lastDeal: "2026-05-02" });
    expect(statsOf([])).toEqual({ sent: 0, pipeline: 0, passed: 0, rejected: 0, invested: 0, reachedId: 0, lastDeal: null });
  });
});

describe("sorting", () => {
  it("deals: newest received first, undated last", () => {
    const out = sortDeals([deal({ company: "B" }), deal({ company: "A", dateReceived: "2026-01-01" }), deal({ company: "C", dateReceived: "2026-02-01" })]);
    expect(out.map((d) => d.company)).toEqual(["C", "A", "B"]);
  });

  it("firms by deals sent, invested or last deal", () => {
    const f = (name: string, sent: number, invested: number, lastDeal: string | null): FirmCard => ({
      id: name,
      name,
      people: 0,
      stats: { sent, invested, lastDeal, pipeline: 0, passed: 0, rejected: 0, reachedId: 0 },
    });
    const list = [f("Alpha", 2, 1, "2026-01-01"), f("Beta", 5, 0, null), f("Gamma", 1, 1, "2026-06-01")];
    expect(sortFirms(list, "sent").map((x) => x.name)).toEqual(["Beta", "Alpha", "Gamma"]);
    expect(sortFirms(list, "invested").map((x) => x.name)).toEqual(["Alpha", "Gamma", "Beta"]);
    expect(sortFirms(list, "last").map((x) => x.name)).toEqual(["Gamma", "Alpha", "Beta"]);
  });
});

describe("names", () => {
  it("firm spellings meet on one key", () => {
    const k = normFirmKey("Made Up Advisors Pvt. Ltd.");
    expect(k).toBe("madeup");
    expect(normFirmKey("MadeUp Advisory")).toBe(k);
    expect(normFirmKey("Made-Up Advisory Services Private Limited")).toBe(k);
    expect(normFirmKey("Made Up Capital LLP")).toBe(k);
  });

  it("a name made only of generic words keeps them", () => {
    expect(normFirmKey("Capital Partners")).toBe("capitalpartners");
  });

  it("person keys ignore case, dots and spaces", () => {
    expect(normPersonKey("  Asha  K. Testwala ")).toBe("asha k testwala");
  });
});

describe("LinkedIn addresses", () => {
  it("accepts linkedin.com only, as https", () => {
    expect(linkedInUrl("linkedin.com/in/made-up")).toBe("https://linkedin.com/in/made-up");
    expect(linkedInUrl("http://www.linkedin.com/in/made-up")).toBe("https://www.linkedin.com/in/made-up");
    expect(linkedInUrl("https://in.linkedin.com/in/x")).toBe("https://in.linkedin.com/in/x");
  });

  it("refuses anything else", () => {
    expect(linkedInUrl("javascript:alert(1)")).toBeNull();
    expect(linkedInUrl("https://linkedin.com.evil.example/in/x")).toBeNull();
    expect(linkedInUrl("https://example.com/linkedin.com")).toBeNull();
    expect(linkedInUrl("")).toBeNull();
  });
});

describe("URL state", () => {
  it("round-trips the list, its sort, and a page", () => {
    expect(bankersQuery(null)).toBe("?view=bankers");
    expect(bankersFromQuery(bankersQuery(null, "invested"))).toEqual({ page: null, sort: "invested" });
    expect(bankersFromQuery(bankersQuery({ kind: "firm", id: "abc123" }))).toEqual({ page: { kind: "firm", id: "abc123" }, sort: "sent" });
    expect(bankersFromQuery("?view=bankers&person=p1")?.page).toEqual({ kind: "person", id: "p1" });
  });

  it("ignores other views and odd ids", () => {
    expect(bankersFromQuery("?view=funding")).toBeNull();
    expect(bankersFromQuery("?view=bankers&firm=<x>")?.page).toBeNull();
  });
});
