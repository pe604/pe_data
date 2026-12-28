import { describe, expect, it } from "vitest";
import { assignmentText, filesToSend, fmtWhatsapp, headAlertText, MAX_SENT_FILES, newlyAdded, normaliseWhatsapp, reminderDue, reminderText } from "@/lib/domain/reminders";

describe("reminderDue (SPEC §15.7)", () => {
  it("waits 7 days from the last activity", () => {
    expect(reminderDue("2026-10-01", null, "2026-10-07")).toEqual({ due: false, idleDays: 6 });
    expect(reminderDue("2026-10-01", null, "2026-10-08")).toEqual({ due: true, idleDays: 7 });
  });

  it("then repeats every 3 days while nothing changes", () => {
    expect(reminderDue("2026-10-01", "2026-10-08", "2026-10-08").due).toBe(false); // already sent today
    expect(reminderDue("2026-10-01", "2026-10-08", "2026-10-10").due).toBe(false);
    expect(reminderDue("2026-10-01", "2026-10-08", "2026-10-11")).toEqual({ due: true, idleDays: 10 });
    expect(reminderDue("2026-10-01", "2026-10-11", "2026-10-14").due).toBe(true);
  });

  it("activity after a reminder resets to the 7-day rule", () => {
    expect(reminderDue("2026-10-09", "2026-10-08", "2026-10-12").due).toBe(false);
    expect(reminderDue("2026-10-09", "2026-10-08", "2026-10-16").due).toBe(true);
  });

  it("a send that went out on the activity day still counts as after it", () => {
    expect(reminderDue("2026-10-08", "2026-10-08", "2026-10-11").due).toBe(false); // only 3 idle days
    expect(reminderDue("2026-10-08", "2026-10-08", "2026-10-15").due).toBe(true);
  });
});

describe("WhatsApp numbers", () => {
  it("normalises to digits with country code", () => {
    expect(normaliseWhatsapp("98765 43210")).toBe("919876543210");
    expect(normaliseWhatsapp("+91 98765-43210")).toBe("919876543210");
    expect(normaliseWhatsapp("09876543210")).toBe("919876543210");
    expect(normaliseWhatsapp("+44 7700 900123")).toBe("447700900123");
    expect(normaliseWhatsapp("12345")).toBeNull();
    expect(normaliseWhatsapp("")).toBeNull();
  });

  it("formats for display", () => {
    expect(fmtWhatsapp("919876543210")).toBe("+91 98765 43210");
    expect(fmtWhatsapp("447700900123")).toBe("+447700900123");
    expect(fmtWhatsapp(null)).toBe("");
  });
});

describe("reminderText", () => {
  it("lists deals most idle first with stage", () => {
    const t = reminderText("Keyur Shah", [
      { company: "Zooto", stage: "CALL_PENDING", idleDays: 8 },
      { company: "ITUS", stage: "SCUTTLEBUTT", idleDays: 21 },
    ]);
    expect(t).toContain("Hi Keyur, 2 of your pipeline deals");
    expect(t.indexOf("ITUS")).toBeLessThan(t.indexOf("Zooto"));
    expect(t).toContain("• *ITUS*: 21 days (Scuttlebutt)");
  });

  it("uses the singular for one deal", () => {
    expect(reminderText("Riya", [{ company: "A", stage: "NOT_ASSIGNED", idleDays: 7 }])).toContain("one of your pipeline deals has");
  });
});

describe("Research assignment messages (SPEC §15.8)", () => {
  it("invites them politely, with a short brief of the company, laid out for WhatsApp", () => {
    const brief = {
      subSector: "Snack brands",
      location: "Pune",
      round: "Series B",
      business: ["Makes healthy  snacks\nsold online.", null, "Sells through quick commerce.", "Exports to the Gulf.", "A fourth point is dropped."],
      differentiation: "Own factory and recipes.",
    };
    expect(assignmentText({ name: "Riya Shah", company: "Zooto", sector: "Consumer", pe: ["Keyur", "Arjun"], deck: true, brief })).toBe(
      [
        "Hi Riya,",
        "",
        "We've come across an interesting opportunity: *Zooto* (Consumer).",
        "Since you look at this space, we'd love to work on it together.",
        "",
        "*Quick brief*",
        "Snack brands · Pune · Series B",
        "",
        "• Makes healthy snacks sold online.",
        "• Sells through quick commerce.",
        "• Exports to the Gulf.",
        "",
        "*What sets it apart:* Own factory and recipes.",
        "",
        "Keyur and Arjun from the PE team will be working on it with you.",
        "The deck is attached below.",
        "",
        "Looking forward to your thoughts!",
      ].join("\n"),
    );
  });

  it("never says assigned; handles no brief, one PE, no PE, three PEs and no deck", () => {
    expect(assignmentText({ name: "Riya", company: "A", sector: null, pe: ["Keyur"], deck: false })).toBe(
      [
        "Hi Riya,",
        "",
        "We've come across an interesting opportunity: *A*.",
        "Since you look at this space, we'd love to work on it together.",
        "",
        "Keyur from the PE team will be working on it with you.",
        "We'll share the deck as soon as we have it.",
        "",
        "Looking forward to your thoughts!",
      ].join("\n"),
    );
    expect(assignmentText({ name: "Riya", company: "A", sector: null, pe: [], deck: true, brief: { business: [null, " "] } })).not.toContain("Quick brief");
    expect(assignmentText({ name: "Riya", company: "A", sector: null, pe: [], deck: true })).toContain("The PE team will be in touch with you on it.");
    expect(assignmentText({ name: "Riya", company: "A", sector: null, pe: ["A", "B", "C"], deck: true })).toContain("A, B and C from the PE team will be");
    expect(assignmentText({ name: "Riya", company: "A", sector: null, pe: [], deck: false }).toLowerCase()).not.toContain("assigned");
  });

  it("only newly added names get a message", () => {
    expect(newlyAdded(["Riya"], ["riya ", "Meet"])).toEqual(["Meet"]);
    expect(newlyAdded(["Riya", "Meet"], ["Meet"])).toEqual([]);
    expect(newlyAdded([], ["Riya"])).toEqual(["Riya"]);
  });
});
describe("team head alerts (SPEC §15.9)", () => {
  it("tells the head which member was assigned, with PE and deck", () => {
    expect(headAlertText({ head: "Rohit Shah", team: "SCUTTLEBUTT", members: ["Diya"], company: "Zooto", sector: "Consumer", pe: ["Keyur", "Arjun"], deck: true })).toBe(
      "Hi Rohit, Diya from the Scuttlebutt team has been assigned *Zooto* (Consumer) on the deal pipeline. PE: Keyur, Arjun. The deck is attached below.",
    );
  });

  it("handles several members, no PE and no deck", () => {
    expect(headAlertText({ head: "Rohit", team: "SCUTTLEBUTT", members: ["Diya", "Hardik"], company: "A", sector: null, pe: [], deck: false })).toBe(
      "Hi Rohit, Diya and Hardik from the Scuttlebutt team have been assigned *A* on the deal pipeline. No PE assigned yet.",
    );
  });
});
describe("all the files go with an assignment (SPEC §15.8, 2026-12-28)", () => {
  const at = (d: string) => new Date(`2026-12-${d}T10:00:00Z`);

  it("sends every deck, model and other file, decks first, newest first, and leaves quarterly files out", () => {
    const files = [
      { id: "o", kind: "OTHER", uploadedAt: at("20") },
      { id: "d-old", kind: "DECK", uploadedAt: at("18") },
      { id: "mis", kind: "MIS", uploadedAt: at("21") },
      { id: "m", kind: "MODEL", uploadedAt: at("19") },
      { id: "d-new", kind: "DECK", uploadedAt: new Date(at("18").getTime() + 1000) }, // same minute, a second later
      { id: "rn", kind: "RESULT_NOTE", uploadedAt: at("22") },
    ];
    expect(filesToSend(files).map((f) => f.id)).toEqual(["d-new", "d-old", "m", "o"]);
  });

  it("stops at the cap", () => {
    const many = Array.from({ length: MAX_SENT_FILES + 3 }, (_, i) => ({ id: String(i), kind: "DECK", uploadedAt: new Date(2026, 11, 1 + i) }));
    expect(filesToSend(many)).toHaveLength(MAX_SENT_FILES);
  });

  it("says what is attached: one deck, several files, files with no deck, or nothing yet", () => {
    const base = { name: "Riya", company: "A", sector: null, pe: [] as string[] };
    expect(assignmentText({ ...base, deck: true, files: 1 })).toContain("The deck is attached below.");
    expect(assignmentText({ ...base, deck: true, files: 3 })).toContain("The deck and the other files, 3 in all, are attached below.");
    expect(assignmentText({ ...base, deck: false, files: 1 })).toContain("We'll share the deck as soon as we have it. The file we have is attached below.");
    expect(assignmentText({ ...base, deck: false, files: 2 })).toContain("The 2 files we have are attached below.");
    expect(assignmentText({ ...base, deck: false, files: 0 })).toContain("We'll share the deck as soon as we have it.");
    expect(assignmentText({ ...base, deck: true })).toContain("The deck is attached below.");
  });

  it("tells the team head about every file too", () => {
    const base = { head: "Rohit", team: "SCUTTLEBUTT" as const, members: ["Diya"], company: "Zooto", sector: null, pe: [] as string[] };
    expect(headAlertText({ ...base, deck: true, files: 2 })).toMatch(/The deck and the other files, 2 in all, are attached below\.$/);
    expect(headAlertText({ ...base, deck: true, files: 1 })).toMatch(/The deck is attached below\.$/);
    expect(headAlertText({ ...base, deck: false, files: 0 })).not.toContain("attached");
  });
});
