import { describe, expect, it } from "vitest";
import { movesToCallPending, startingStage } from "@/lib/domain/stageRule";

describe("auto stage rule, PE only (SPEC §7.5, 2026-12-16)", () => {
  const notAssigned = { status: "PIPELINE", stage: "NOT_ASSIGNED" } as const;

  it("moves a Not Assigned Pipeline deal once someone is in PE", () => {
    expect(movesToCallPending(notAssigned, ["Made-up Analyst"])).toBe(true);
  });

  it("leaves it Not Assigned while PE is empty, whoever is in Research", () => {
    expect(movesToCallPending(notAssigned, [])).toBe(false);
  });

  it("never touches a deal past Not Assigned, or one that isn't in the Pipeline", () => {
    expect(movesToCallPending({ status: "PIPELINE", stage: "INTERNAL_DISCUSSION" }, ["Made-up Analyst"])).toBe(false);
    expect(movesToCallPending({ status: "REJECTED", stage: "NOT_ASSIGNED" }, ["Made-up Analyst"])).toBe(false);
    expect(movesToCallPending({ status: "INVESTED", stage: null }, ["Made-up Analyst"])).toBe(false);
  });

  it("starts a new deal at Call Pending only with someone in PE", () => {
    expect(startingStage(["Made-up Analyst"])).toBe("CALL_PENDING");
    expect(startingStage([])).toBe("NOT_ASSIGNED");
  });
});
