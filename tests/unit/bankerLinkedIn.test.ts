import { describe, expect, it } from "vitest";
import { normFirmKey } from "@/lib/domain/bankers";
import { parseCsv, planLinkedIn, sheetRows, type StoredFirm, type StoredPerson } from "@/lib/domain/bankerLinkedIn";

// Made-up firms, people and profiles only.
const HEAD = "Firm,Name,Title,Email,Phone,Status,LinkedIn,Note";
const firms: StoredFirm[] = [
  { id: "f1", name: "Madeup Advisory", nameKey: normFirmKey("Madeup Advisory"), domain: "madeup.example" },
  { id: "f2", name: "Other Bank", nameKey: normFirmKey("Other Bank"), domain: null },
];
const people: StoredPerson[] = [
  { id: "p1", name: "Asha Testname", nameKey: "asha testname", firmId: "f1", email: "asha@madeup.example", linkedinUrl: null },
  { id: "p2", name: "Ravi Example", nameKey: "ravi example", firmId: "f2", email: null, linkedinUrl: null },
  { id: "p3", name: "Kiran Sample", nameKey: "kiran sample", firmId: "f1", email: "kiran@madeup.example", linkedinUrl: "https://www.linkedin.com/in/kiran-sample" },
];
const plan = (body: string, opt?: { createNotFound?: string[] }) => planLinkedIn(sheetRows(`${HEAD}\n${body}`), firms, people, opt);

describe("bankerLinkedIn", () => {
  it("parses quoted fields with commas, quotes and a BOM", () => {
    expect(parseCsv('﻿a,"b, c","say ""hi"""\r\n1,2,3\n')).toEqual([["a", "b, c", 'say "hi"'], ["1", "2", "3"]]);
  });

  it("matches by email first, then by name at the firm; keeps /in/ACwAA links as they are", () => {
    const r = plan(
      [
        "Madeup Advisory,Asha Testname,VP,ASHA@madeup.example,,Matched,https://www.linkedin.com/in/ACwAAAbc-DEF_123,",
        "Other Bank,Ravi Example,,,,Matched,linkedin.com/in/ravi-example,",
      ].join("\n"),
    );
    expect(r.map((x) => [x.personId, x.matchedBy, x.action])).toEqual([
      ["p1", "email", "add link"],
      ["p2", "name + firm", "add link"],
    ]);
    expect(r[0].link).toBe("https://www.linkedin.com/in/ACwAAAbc-DEF_123");
    expect(r[1].link).toBe("https://linkedin.com/in/ravi-example");
  });

  it("To confirm becomes a check with the note; a link already stored is left alone or flagged as a replace", () => {
    const r = plan(
      [
        "Madeup Advisory,Asha Testname,,asha@madeup.example,,To confirm,https://www.linkedin.com/in/asha-t,surname hidden",
        "Madeup Advisory,Kiran Sample,,kiran@madeup.example,,Matched,https://www.linkedin.com/in/kiran-sample,",
        "Madeup Advisory,Kiran Sample,,kiran@madeup.example,,Matched,https://www.linkedin.com/in/kiran-other,",
      ].join("\n"),
    );
    expect(r.map((x) => x.action)).toEqual(["to confirm", "already has this link", "replace link"]);
    expect(r[0].note).toBe("surname hidden");
  });

  it("creates a person who isn't stored, once, under a new firm when none matches; never from a bad link", () => {
    const r = plan(
      [
        "New Firm Capital,Meera Newname,Director,meera@newfirm.example,,Matched,https://www.linkedin.com/in/meera,",
        "New Firm Capital,Meera Newname,Director,meera@newfirm.example,,Matched,https://www.linkedin.com/in/meera,",
        "Madeup Advisory,Dev Fresh,,dev@madeup.example,,Matched,https://www.linkedin.com/in/dev-fresh,",
        "Madeup Advisory,Bad Link,,bad@madeup.example,,Matched,https://example.com/in/bad,",
      ].join("\n"),
    );
    expect(r.map((x) => [x.matchedBy, x.action, x.newFirm, x.firmId])).toEqual([
      ["new", "create with link", true, null],
      [null, "skip", false, null],
      ["new", "create with link", false, "f1"],
      [null, "skip", false, null],
    ]);
    expect(r[1].why).toBe("same person as row 2");
  });

  it("skips Not found yet, unless its firm is named for creating (then without a link)", () => {
    const body = ["Far Bank,Lata Faraway,,lata@farbank.example,,Not found yet,,", "Madeup Advisory,Asha Testname,,asha@madeup.example,,Not found yet,,"].join("\n");
    expect(plan(body).map((x) => x.action)).toEqual(["skip", "skip"]);
    expect(plan(body, { createNotFound: ["Far Bank"] }).map((x) => x.action)).toEqual(["create, no link", "skip"]);
  });

  it("refuses a sheet without the expected columns", () => {
    expect(() => sheetRows("Name,Email\nA,b")).toThrow(/Columns/);
  });
});
