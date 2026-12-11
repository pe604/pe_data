// Pieces of the JSON Schemas sent as response_format (strict structured output). Pure.

/**
 * A field that is one of `values` or null. Written as anyOf, never as `{ type: ["string", "null"], enum: [..., null] }`:
 * Claude models (Sonnet 5.5, Haiku 5.5) reject an enum on a type list with a 400 ("Enum value … does not match
 * declared type"), which failed every deck summary and PDF MIS read once they moved to Claude (2026-12-11).
 */
export function nullableEnum(values: readonly string[], description?: string) {
  return { anyOf: [{ type: "string", enum: [...values] }, { type: "null" }], ...(description ? { description } : {}) };
}
