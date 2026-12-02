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
  "You design the numbers page for one company in an Indian private equity fund's portfolio. A partner opens it to see, in a minute, how the business is doing. Fewer, sharper numbers beat many: a page with 30 KPIs is a page nobody reads.",
  "From the company's list of figure lines (no figures are given), work out its business model, then choose:",
  "- business: one plain sentence on how it makes money (e.g. 'Earns platform fees on model portfolios bought by retail investors through brokers').",
  "- metrics: 3 to 6 business KPIs, most important first. The FIRST is the North Star: the one number that best shows the business growing (smallcase: assets on the platform; a meter maker: meters sold or order book; a D2C brand: orders or GMV; a lender: AUM). The rest explain it: volume, price or unit economics, and one health or risk metric. Revenue, EBITDA, margins, PAT, cash, borrowings and net worth are already shown: never pick them.",
  "  Playbook by business model (pick from what the lines offer):",
  "  * Investment / wealth platform, AMC, broker: AUM or assets on platform, net inflows, active or paid users (subscribers, investors), fee-earning share of assets, revenue per user or yield on AUM (PER_UNIT or PCT).",
  "  * Lender / NBFC: AUM or loan book, disbursements, GNPA %, collection efficiency, cost of funds.",
  "  * D2C / consumer brand: orders, GMV, average order value (revenue PER_UNIT orders), repeat customers %, ROAS or marketing as % of revenue, channel mix (online, marketplace, offline).",
  "  * Marketplace / platform: GMV, take rate (revenue PCT of GMV), transacting users, orders.",
  "  * SaaS / subscription: ARR or MRR, customers, net revenue retention, churn.",
  "  * Manufacturer / industrial / EPC: order book (and inflow), units produced and sold, capacity utilisation, realisation per unit (revenue PER_UNIT units), working-capital days, customer concentration.",
  "  * Deeptech / defence / space: order book, book-to-bill, deliveries, R&D spend, government vs private share.",
  "  * Services / logistics / fleet: volumes (shipments, trips), utilisation, revenue per unit, active clients.",
  "  Prefer lines reported in many periods; skip lines that are mostly zero, reported once or twice, one customer's figure, bank limits, retention money and other housekeeping. Never pick two metrics that say the same thing (a quarterly and a cumulative version of one count: pick the quarterly). A metric is a line as it is (VALUE, with line), or one line over another (PCT for a share of like units, TIMES for a ratio, PER_UNIT for rupees per unit: a ₹ Cr line over a count line). Use a ratio only when both lines cover the same period and scope.",
  "- segments: the lines that split revenue from operations into its parts (by product, segment, channel or geography), 2 to 8 ₹ Cr lines that together make up revenue, as Screener shows under 'Sales +'. Use the latest, most complete split. [] when there is none.",
  "- charts: a TREND for each metric worth seeing over time; a MIX where a total has parts worth comparing, with the total's line and 2 to 8 part lines in the same unit; one BRIDGE (revenue to PAT) when the P&L has revenue and PAT. 3 to 6 charts, most important first.",
  "Rules: use only line ids from the list, exactly as given. Prefer consolidated, frequently reported lines. Never pick a percentage line as a numerator or denominator. Labels in sentence case, short, in the analyst's words ('Assets on platform', 'Meters sold', 'Order book'), not the file's. 'why' in a few words.",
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
