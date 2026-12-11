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
  "- pnl: the P&L between revenue and EBITDA in the shape analysts of this industry read it, from the company's own lines. Main rows in order (parent null): costs and the subtotals they lead to; each main row's own % line as pct when the files give one. Details (parent = a main row's line id) only show when that row is opened: the parts of a cost (performance marketing, brand marketing and incentives under Marketing; tech, rent and G&A under Fixed costs). Put every operating cost line the files give somewhere: as a main row or under one. Shapes by business:",
  "  * D2C / consumer brand: Direct costs (COGS, packaging, shipping, payment gateway, returns) → CM1 (+ CM1 %) → Marketing (performance, brand, influencer) → CM2 (+ CM2 %) → Fixed costs (employees, tech, rent, G&A) → EBITDA. Add CM3 if the files give it.",
  "  * Platform / fintech / marketplace: Direct costs (payment and processing, partner commissions) → Contribution (+ %) → Sales & marketing → Contribution after marketing (+ %) → Fixed costs (employees, technology, G&A) → EBITDA.",
  "  * SaaS: Cost of revenue → Gross profit (+ %) → Sales & marketing → R&D / technology → G&A → EBITDA.",
  "  * Manufacturer / industrial / EPC / defence: Materials → Gross margin (+ %) → Employee cost → Power & fuel, job work and other manufacturing → Other expenses → EBITDA.",
  "  * Lender / NBFC: Interest expense → Net interest income → Operating expenses → Pre-provision profit → Credit cost. Services / logistics: Direct (delivery, fleet) costs → Contribution → Fixed costs → EBITDA.",
  "  Never revenue, EBITDA, or anything below EBITDA (depreciation, finance cost, tax, PAT), never a revenue segment, each line once. Use standard lines (COGS, EMPLOYEE, OTHER_EXP, GROSS_PROFIT) where they fit the shape. [] if the files give only the standard P&L.",
  "- stdRatios and ratios: only the ratios this business is read by. stdRatios are worked out by code from the statements: debtor, inventory and payable days and the cash conversion cycle (ccc) only for businesses where goods and credit terms drive cash (manufacturers, distributors, EPC, brands selling to trade); leverage (net debt / EBITDA) where it borrows; roce and roe for most. ratios are its own, 0 to 6, built like metrics; a flow over a balance is annualised by code:",
  "  * Investment / wealth platform, AMC, broker: revenue yield on AUM (revenue PCT of AUM), cost to AUM (opex PCT of AUM), revenue per active user (PER_UNIT), marketing to revenue; roe. No debtor or inventory days.",
  "  * Lender / NBFC: NIM, cost to income, GNPA % and NNPA % (lines as given), credit cost to AUM, ROA, roe.",
  "  * D2C / consumer brand: gross margin, marketing to revenue, CM1 % and CM2 % if not in the P&L, AOV, repeat %; inventory days and ccc.",
  "  * Marketplace / platform: take rate (revenue PCT of GMV), marketing to revenue, contribution per order.",
  "  * SaaS: net revenue retention, gross margin, S&M to revenue, revenue per customer.",
  "  * Manufacturer / industrial / EPC / defence: all four working-capital days and ccc, roce, leverage, asset turns (revenue TIMES fixed assets), realisation per unit; order book to revenue (TIMES) where it has an order book.",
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
  const raw = await aiProvider().generateJson({ purpose: "numbers", system, prompt, jsonSchema: PLAN_JSON_SCHEMA, model: numbersModel, maxTokens: 32_000 });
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
