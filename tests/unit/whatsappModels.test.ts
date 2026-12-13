import { describe, expect, it } from "vitest";
import { companyInCaption, companyInFileName, modelExtension, modelFileName, parseAddLines, parseModelFor } from "@/lib/domain/whatsapp";

// WhatsApp models and add by text (SPEC §14.1). Made-up company and people names only.

const cos = [
  { id: "a", name: "Zentora Looms" },
  { id: "b", name: "Quillmark Paper Pvt Ltd" },
  { id: "c", name: "Ion" },
];

describe("modelExtension", () => {
  it("knows Excel by extension or mimetype", () => {
    expect(modelExtension("Plan.xlsx", null)).toBe("xlsx");
    expect(modelExtension("plan.XLSM", null)).toBe("xlsm");
    expect(modelExtension("old.xls", null)).toBe("xls");
    expect(modelExtension("no-ext", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")).toBe("xlsx");
    expect(modelExtension("deck.pdf", "application/pdf")).toBeNull();
  });
  it("names the file with its extension", () => {
    expect(modelFileName("Plan", "xlsx")).toBe("Plan.xlsx");
    expect(modelFileName("Plan.xlsx", "xlsx")).toBe("Plan.xlsx");
    expect(modelFileName(null, "xls")).toBe("Model.xls");
  });
});

describe("parseAddLines", () => {
  it("takes add with or without the word company", () => {
    expect(parseAddLines("add Zentora Looms")).toEqual([{ name: "Zentora Looms", via: null }]);
    expect(parseAddLines("Add company Zentora Looms")).toEqual([{ name: "Zentora Looms", via: null }]);
    expect(parseAddLines("ADD: Zentora Looms.")).toEqual([{ name: "Zentora Looms", via: null }]);
  });
  it("splits off via, from or through", () => {
    expect(parseAddLines("add Zentora Looms via Tarun sir")).toEqual([{ name: "Zentora Looms", via: "Tarun sir" }]);
    expect(parseAddLines("add company Zentora from Nila")).toEqual([{ name: "Zentora", via: "Nila" }]);
  });
  it("title-cases an all lower-case name and keeps one typed with capitals", () => {
    expect(parseAddLines("add zentora looms")[0].name).toBe("Zentora Looms");
    expect(parseAddLines("add quillMARK")[0].name).toBe("quillMARK");
  });
  it("adds one company per add line", () => {
    expect(parseAddLines("add Zentora\nsome note\nadd Quillmark via Nila").map((a) => a.name)).toEqual(["Zentora", "Quillmark"]);
  });
  it("ignores a bare add, a long line and words that only start with add", () => {
    expect(parseAddLines("add")).toEqual([]);
    expect(parseAddLines("add company")).toEqual([]);
    expect(parseAddLines(`add ${"x".repeat(61)}`)).toEqual([]);
    expect(parseAddLines("Added *Zentora* to the pipeline")).toEqual([]);
    expect(parseAddLines("address this tomorrow")).toEqual([]);
  });
});

describe("parseModelFor", () => {
  it("reads model for and model of", () => {
    expect(parseModelFor("model for Zentora Looms")).toBe("Zentora Looms");
    expect(parseModelFor("Financial model of quillmark")).toBe("Quillmark");
  });
  it("ignores other texts, including the bot's own question", () => {
    expect(parseModelFor("Which company is this model (x.xlsx) for? Reply: model for <name>")).toBeNull();
    expect(parseModelFor("the model looks fine")).toBeNull();
  });
});

describe("companyInCaption", () => {
  it("finds the company a caption names", () => {
    expect(companyInCaption("model for Zentora Looms", cos)?.id).toBe("a");
    expect(companyInCaption("Zentora Looms model", cos)?.id).toBe("a");
    expect(companyInCaption("Quillmark Paper", cos)?.id).toBe("b");
  });
  it("is null for a caption naming none", () => {
    expect(companyInCaption("latest numbers", cos)).toBeNull();
    expect(companyInCaption("", cos)).toBeNull();
  });
});

describe("companyInFileName", () => {
  it("finds the longest company name in the file name", () => {
    expect(companyInFileName("Zentora_Looms_Model_FY27.xlsx", cos)?.id).toBe("a");
    expect(companyInFileName("QUILLMARK-PAPER fm.xlsx", cos)?.id).toBe("b");
  });
  it("skips names under 4 letters and files naming no company", () => {
    expect(companyInFileName("Ion model.xlsx", cos)).toBeNull();
    expect(companyInFileName("Business Plan.xlsx", cos)).toBeNull();
  });
});
