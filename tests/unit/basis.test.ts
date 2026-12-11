import { describe, expect, it } from "vitest";
import { basisCaptions, basisOf, parseBasis } from "@/lib/domain/basis";
import { checkPlan, MAX_KPIS, type DashPlanInput, type Metric } from "@/lib/domain/dashPlan";
import type { StatementLine } from "@/lib/domain/statements";

const setting = parseBasis(JSON.stringify({ rules: [{ to: "2025-03", label: "IGAAP standalone" }, { from: "2025-04", label: "Ind AS consolidated" }] }));

describe("column basis (SPEC §15.20)", () => {
  it("reads each column by its last month", () => {
    expect(basisOf(setting, "FY25")).toBe("IGAAP standalone");
    expect(basisOf(setting, "2025-03")).toBe("IGAAP standalone");
    expect(basisOf(setting, "FY26-Q1")).toBe("Ind AS consolidated");
    expect(basisOf(setting, "FY26")).toBe("Ind AS consolidated");
    expect(basisOf(setting, "YTD-2026-09")).toBe("Ind AS consolidated");
    expect(basisOf(null, "FY26")).toBeNull();
    expect(basisOf(setting, "not a period")).toBeNull();
  });

  it("captions a column only where the basis starts or changes", () => {
    expect(basisCaptions(setting, ["FY24", "FY25", "FY26", "FY27"])).toEqual(["IGAAP standalone", null, "Ind AS consolidated", null]);
    expect(basisCaptions(setting, ["FY26-Q3", "FY26-Q4", "FY27-Q1"])).toEqual(["Ind AS consolidated", null, null]);
    expect(basisCaptions(null, ["FY25", "FY26"])).toEqual([null, null]);
  });

  it("treats a malformed setting as none", () => {
    expect(parseBasis(null)).toBeNull();
    expect(parseBasis("{")).toBeNull();
    expect(parseBasis(JSON.stringify({ rules: [] }))).toBeNull();
    expect(parseBasis(JSON.stringify({ rules: [{ from: "2025-13", label: "x" }] }))).toBeNull();
  });
});

describe("business KPI cap", () => {
  it("keeps up to 8 metrics (SPEC §15.13: 3–8), so a KPI the team adds to a plan of six still shows", () => {
    expect(MAX_KPIS).toBe(8);
    const line = (id: string): StatementLine => ({ id, section: "Customers", label: id, unit: "NUM", kind: "FLOW", std: null, entity: "", unitLabel: null, sortOrder: 0, values: { "2026-04": 1 } });
    const lines = Array.from({ length: 10 }, (_, i) => line(`k${i}`));
    const metric = (id: string): Metric => ({ id, label: id, as: "VALUE", line: id, num: null, den: null, why: "" });
    const raw: DashPlanInput = { business: "", metrics: lines.map((l) => metric(l.id)), charts: [] } as unknown as DashPlanInput;
    const r = checkPlan(raw, lines);
    expect(r?.plan.metrics).toHaveLength(8);
    expect(r?.dropped).toBe(2);
  });
});
