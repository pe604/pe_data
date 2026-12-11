import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { responseJsonSchema } from "@/lib/ai/schema";
import { nullableEnum } from "@/lib/ai/jsonSchema";

// Claude models reject an enum on a type list (400 "Enum value … does not match declared type"): 2026-12-11 every deck
// summary (Sonnet 5.5) and PDF MIS read (Haiku 5.5) failed on it.
type Node = Record<string, unknown>;
function badNodes(n: unknown, at = "$"): string[] {
  if (!n || typeof n !== "object") return [];
  const o = n as Node;
  const here = Array.isArray(o.type) && Array.isArray(o.enum) ? [at] : [];
  return [...here, ...Object.entries(o).flatMap(([k, v]) => badNodes(v, `${at}.${k}`))];
}

describe("JSON schemas sent to the models", () => {
  it("nullableEnum is anyOf of the values and null", () => {
    expect(nullableEnum(["A", "B"], "One of them")).toEqual({ anyOf: [{ type: "string", enum: ["A", "B"] }, { type: "null" }], description: "One of them" });
    expect(nullableEnum(["A"])).not.toHaveProperty("description");
  });

  it("the deck summary schema has no enum on a type list", () => {
    const s = responseJsonSchema(["Made-up sector", "Other"]);
    expect(badNodes(s)).toEqual([]);
    expect((s.properties.sector as Node).anyOf).toBeDefined();
  });

  it("no source file writes an enum next to a type list", () => {
    const dir = path.join(process.cwd(), "src");
    const files = (readdirSync(dir, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f));
    const code = (f: string) => readFileSync(path.join(dir, f), "utf8").split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");
    const hits = files.filter((f) => /type:\s*\[[^\]]*\]\s*,\s*enum:/.test(code(f)));
    expect(hits).toEqual([]);
  });
});
