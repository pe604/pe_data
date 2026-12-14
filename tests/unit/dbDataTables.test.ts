import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ORDER, SKIP, unknownMessage, unknownTables } from "../../scripts/db-data-tables.mjs";

// Every table in the schema must be on a list in scripts/db-data-tables.mts, or the backup script refuses to run.
// This test catches a new model when it is added, not on the day a backup is needed (2026-12-14: 7 tables missed).
const models = [...readFileSync("prisma/schema.prisma", "utf8").matchAll(/^model (\w+) \{/gm)].map((m) => m[1] ?? "");

describe("db-data.mts tables", () => {
  it("knows every model in prisma/schema.prisma", () => {
    expect(models.length).toBeGreaterThan(60);
    expect(unknownTables(models)).toEqual([]);
  });

  it("lists no table twice and nothing that isn't a model", () => {
    expect(new Set([...ORDER, ...SKIP]).size).toBe(ORDER.length + SKIP.length);
    expect([...ORDER, ...SKIP].filter((t) => !models.includes(t))).toEqual([]);
  });

  it("includes the results v2 and WhatsApp tables of 14 Dec", () => {
    for (const t of ["ResultFormatDefault", "ResultQuarterFormat", "WaUnknown", "WaGroup", "WaLog", "WaMessage", "WaReview"]) expect(ORDER).toContain(t);
  });

  it("names each unknown table and where to add it", () => {
    expect(unknownTables(["Company", "_prisma_migrations", "Zeta", "Alpha", "Session"])).toEqual(["Alpha", "Zeta"]);
    const msg = unknownMessage(["Alpha", "Zeta"]);
    expect(msg).toContain("doesn't know 2 tables");
    expect(msg).toContain("  - Alpha\n  - Zeta");
    expect(msg).toContain("scripts/db-data-tables.mts");
  });
});
