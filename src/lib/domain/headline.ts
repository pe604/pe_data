// The one revenue and the one EBITDA series of a company (SPEC §15.20, 2026-12-10, D1): the key-figure tile, the chip
// under the EBITDA chart, the chart, Compare's first view and the P&L's cell all read these. Pure.
import { figure, type StatementLine } from "./statements";
import { specHeadlines, specRowLine, type PnlSpec } from "./pnlSpec";
import { marginPct } from "./numbersRules";

export interface Headline {
  revenue?: StatementLine;
  ebitda?: StatementLine;
}

/**
 * The headline revenue and EBITDA as lines: the P&L spec's own headline rows where the page has a spec P&L (main view),
 * else the standard lines (REV_OPS, EBITDA; a worked-out EBITDA counts). A spec without a headline row falls back to the
 * standard line for that one.
 */
export function headlineLines(lines: readonly StatementLine[], spec: PnlSpec | null, entity = ""): Headline {
  const std = (code: string) => lines.find((l) => l.std === code && l.kind !== "RATIO" && l.entity === entity);
  if (spec && entity === "") {
    const h = specHeadlines(spec, lines);
    const revenue = h.revenue ? specRowLine(spec, h.revenue, lines, "REV_OPS") : std("REV_OPS");
    const ebitda = h.ebitda ? specRowLine(spec, h.ebitda, lines, "EBITDA") : std("EBITDA");
    return { ...(revenue ? { revenue } : {}), ...(ebitda ? { ebitda } : {}) };
  }
  const revenue = std("REV_OPS");
  const ebitda = std("EBITDA");
  return { ...(revenue ? { revenue } : {}), ...(ebitda ? { ebitda } : {}) };
}

/** The chip under the EBITDA chart for a period: EBITDA, and its margin over the headline revenue of the same period ("nm" where it means nothing). */
export function ebitdaChip(h: Headline, period: string): { ebitda: number; margin: number | "nm" | null } | null {
  const e = h.ebitda ? figure(h.ebitda, period)?.value : undefined;
  if (e === undefined) return null;
  return { ebitda: e, margin: marginPct(e, h.revenue ? figure(h.revenue, period)?.value : undefined) };
}
