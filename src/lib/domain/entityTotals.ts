// The result's P&L stands on the company's consolidated lines (entity "", SPEC §15.24, 2026-12-14): never on a sum of
// entities where the consolidated MIS gives the row. Only a standard row the consolidated lines lack is made from the
// entities: their sum, less any intercompany elimination, marked derived, with the entities each quarter covers.
// Pure: no React, no Prisma.
import { specRows, type PnlSpec } from "./pnlSpec";
import { quarterOfMonth, type StatementLine } from "./statements";

/** Entities that are a set of audited statements of the whole, not a part of the group: never summed. */
const STATEMENTS = /\b(statutory|standalone|consolidated)\b/i;
const ELIMINATION = /\binter-?company\b|\belimination\b/i;
const COST_SIDE = /\bcogs\b|cost of|material|purchase/i;

/** A quarter's key for a stored period: a month's quarter, a quarter itself; null for halves and years. */
function quarterKey(p: string): string | null {
  if (/^\d{4}-\d{2}$/.test(p)) return quarterOfMonth(p);
  return /^FY\d{2}-Q[1-4]$/.test(p) ? p : null;
}

/** "Home + Abroad − intercompany elimination" */
function describe(names: readonly string[], elim: boolean): string {
  return names.join(" + ") + (elim ? " − intercompany elimination" : "");
}

/**
 * The consolidated lines, plus a derived line for each standard row (std set, not a ratio) that the consolidated lines
 * don't have but the group's entities do. Each derived line carries `derivedFrom` (for the footnote) and `covers`
 * (quarter → the entities with a figure in it), so a quarter on fewer entities is shown and named, not blanked.
 */
export function withEntityTotals(lines: readonly StatementLine[]): StatementLine[] {
  const main = lines.filter((l) => l.entity === "");
  const parts = [...new Set(lines.map((l) => l.entity))].filter((e) => e !== "" && !STATEMENTS.test(e)).sort();
  if (!parts.length) return main;
  const have = new Set(main.filter((l) => l.std).map((l) => l.std));
  const elims = lines.filter((l) => (l.entity === "" || parts.includes(l.entity)) && !l.std && l.kind === "FLOW" && ELIMINATION.test(l.label));
  const out = [...main];
  const codes = [...new Set(lines.filter((l) => parts.includes(l.entity) && l.std && l.kind !== "RATIO").map((l) => l.std as string))];
  for (const std of codes) {
    if (have.has(std)) continue;
    const own = parts.map((e) => lines.find((l) => l.entity === e && l.std === std)).filter((l): l is StatementLine => !!l);
    const first = own[0];
    if (!first) continue;
    // An elimination takes away from revenue, or from the cost side when its label says so.
    const elim = std === "REV_OPS" ? elims.filter((l) => !COST_SIDE.test(l.label)) : std === "COGS" ? elims.filter((l) => COST_SIDE.test(l.label)) : [];
    const values: Record<string, number> = {};
    const covers: Record<string, string[]> = {};
    for (const l of own)
      for (const [p, v] of Object.entries(l.values)) {
        values[p] = (values[p] ?? 0) + v;
        const q = quarterKey(p);
        if (q && !(covers[q] ??= []).includes(l.entity)) covers[q].push(l.entity);
      }
    // Stored either way round (a negative row, or a positive amount to take away): always taken away.
    for (const e of elim) for (const [p, v] of Object.entries(e.values)) if (p in values) values[p] = (values[p] ?? 0) - Math.abs(v);
    for (const q of Object.keys(covers)) covers[q]?.sort();
    out.push({
      ...first,
      id: `ent-${std}`,
      entity: "",
      values,
      sources: undefined,
      files: undefined,
      readings: undefined,
      derivedFrom: describe(own.map((l) => l.entity), elim.some((e) => Object.values(e.values).some((v) => v !== 0))),
      covers,
    });
  }
  return out;
}

/** "Home" from a basis label like "Home entity (Abroad not in files)"; null when the label names no single entity. */
export function entityOfBasis(label: string): string | null {
  const m = /^(.+?)\s+entity\b/i.exec(label.trim());
  return m?.[1]?.trim() || null;
}

/**
 * Whether a P&L layout adds parts onto a standard consolidated line: a sum row with a standard line among its parts
 * ("Group revenue" = Revenue from operations + abroad revenue + elimination). The consolidated MIS line already holds
 * the group, so such a layout counts parts twice: the result reads the MIS's own layout instead (2026-12-14).
 */
export function addsOntoConsolidated(spec: PnlSpec, lines: readonly StatementLine[]): boolean {
  const std = new Set(lines.filter((l) => l.entity === "" && l.std).map((l) => l.id));
  const byId = new Map(specRows(spec.rows).map((r) => [r.id, r]));
  // A row with its own line shows that line (the sum is only its fallback): only a row that is nothing but a sum counts,
  // and only where a consolidated line is added to other parts (not a gap worked out from it: consolidated − entities).
  const stdSign = (x: { id: string; sign: 1 | -1 }) => { const part = byId.get(x.id); return part?.line && std.has(part.line) ? x.sign : null; };
  return specRows(spec.rows).some((r) => {
    const sum = r.sum ?? [];
    if (r.line || sum.length < 2) return false;
    return sum.some((x) => { const sg = stdSign(x); return sg !== null && sum.some((y) => y !== x && y.sign === sg); });
  });
}
