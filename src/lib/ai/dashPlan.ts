import "server-only";
import { planZ, PLAN_JSON_SCHEMA, type DashPlan } from "@/lib/domain/dashPlan";
import { periodLabel } from "@/lib/domain/misHistory";
import type { StatementLine } from "@/lib/domain/statements";
import { numbersModel } from "@/lib/env";
import { AiError, aiProvider } from "./provider";

// The dashboard plan (SPEC §15.17 phase 3). The model sees the company's line list (names, sections, units, kinds,
// how many periods each has): never a figure. Code checks every item it proposes (checkPlan). Data_collection deny
// (set by the provider). Never log the prompt or the answer.

const system = [
  "You design the numbers dashboard for one company in an Indian private equity fund's portfolio. The fund's analysts open it to see, in a minute, how the business is doing.",
  "From the company's list of figure lines (no figures are given), work out how it makes money, then choose what to show:",
  "- business: one plain sentence on how it makes money (e.g. 'Earns advisory fees on model portfolios sold to retail investors, mostly by subscription').",
  "- metrics: the 3 to 8 business KPIs that matter most for this business model, most important first. Revenue, EBITDA, margins, PAT, cash, borrowings and net worth are always shown already: do not pick them. Pick the company's own operating metrics and unit economics (for an investment platform: AUM, paid AUM, paid subscribers, revenue per subscriber; for a manufacturer: units sold, capacity use, realisation per unit; for a lender: AUM, disbursements, GNPA; for a brand: orders, average order value, share of revenue online). Prefer lines reported in many periods; skip lines that are mostly zero or reported once. A metric is a line as it is (as VALUE, with line), or one line divided by another (as PCT for a share of like units, TIMES for a ratio, PER_UNIT for rupees per unit: a ₹ Cr line divided by a count line, e.g. revenue per subscriber). Use a ratio only when both lines measure the same period and scope.",
  "- charts: a TREND for each metric worth seeing over time; a MIX where a total has parts worth comparing (revenue by product, AUM paid and free), with the total's line and 2 to 8 part lines in the same unit; one BRIDGE (revenue to PAT) when the P&L has revenue and PAT. 4 to 8 charts, most important first.",
  "Rules: use only line ids from the list, exactly as given. Prefer consolidated, frequently reported lines (more periods) over one-off ones. Never pick a percentage line as a numerator or denominator. Labels in sentence case, short. 'why' in a few words.",
].join("\n");

/** A plan proposed by the model for this line list (not yet checked against the lines). */
export async function proposePlan(company: { name: string; sector: string | null; subSector: string | null }, lines: StatementLine[]): Promise<DashPlan> {
  const periodsOf = (l: StatementLine) => Object.keys(l.values).sort();
  const prompt = [
    `Company: ${company.name}`,
    `Sector: ${[company.sector, company.subSector].filter(Boolean).join(", ") || "not given"}`,
    "",
    "Lines (id | section | label | unit | kind | standard line | periods with figures | latest):",
    ...lines.slice(0, 500).map((l) => {
      const ps = periodsOf(l);
      const unit = l.unit === "NUM" && l.unitLabel ? `NUM (${l.unitLabel})` : l.unit;
      return `${l.id} | ${l.section} | ${l.label} | ${unit} | ${l.kind} | ${l.std ?? "-"} | ${ps.length} | ${ps.length ? periodLabel(ps[ps.length - 1] ?? "") : "-"}`;
    }),
  ].join("\n");
  const raw = await aiProvider().generateJson({ system, prompt, jsonSchema: PLAN_JSON_SCHEMA, model: numbersModel, maxTokens: 32_000 });
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new AiError("failed", "The plan came back unreadable. Try again.");
  }
  const parsed = planZ.safeParse(json);
  if (!parsed.success) throw new AiError("failed", "The plan came back incomplete. Try again.");
  return parsed.data;
}
