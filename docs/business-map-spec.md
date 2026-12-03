# Business map: how each company's numbers connect (pilot: smallcase, 2026-12-03)

## Why
Numbers are shown in isolation. smallcase's Numbers page dumps 119 KPI lines under "All lines from the files", and nothing links Assets, Active investors or Tickertape to the revenue they drive. A partner reads a business as a tree: revenue = sum of business units; each unit = volume × price; costs = sum of buckets; KPIs roll up (Non-fee assets = 1P + 3P + UGC). The dashboard should hold that tree, prove it with arithmetic, and use it for drill-downs and data checks.

## Pilot: smallcase (CASE Platforms MIS till Sep 2026, Summary / Financials / BU-wise sheets)
Every relation below comes from the workbook's own formulas, and was re-checked on Q1 FY27 and Q2 FY27.

**Revenue (₹ Cr, Q2 FY27)**
- Group gross revenue 74.2 = smallcases 55.9 + AMC 10.8 + Secured credit 1.7 + Others 5.8 (formula)
  - smallcases gross 55.9 = Subscription gross 52.9 + Transaction 3.0 (ties to 0.01)
    - Subscription net 23.2 = Subscription gross 52.9 × CASE take rate 43.8% (formula; the rest is paid to creators)
    - Driver: Fee-based assets 11,481 → subscription yield 1.84% annualised (1.62% in Q1)
  - AMC gross (TER) 10.8. Driver: AUM 18,003 → 0.24% annualised; Funds live 22; AMC investors 1,257k
  - Credit 1.7. Driver: Net loan book 582 (Enabled 51 + Sourced 531) → 1.2% annualised; Disbursed 326
  - Tools 3.4 ≈ Tickertape revenue 3.6 (close but not equal: flag as "related", not a sum). Drivers: Pro subscriptions 70.0k → ₹514 per sub per quarter; MAUs 15.3 lakh; registered users 74.3 lakh
  - Global equities 0.36. Drivers: assets held 141, transacting users 12.8k
- Group net revenue 42.5. CASE net 33.7 = Investment products 26.9 + Tools 3.4 + Credit 1.7 + Others 1.7 (formula)
  - Investment products 26.9 = Indian equities 26.2 + Global 0.4 + Other investments 0.3
  - Indian equities 26.2 = Subscription net 23.2 + Transaction 3.0 (ties to 0.01)

**Costs to EBITDA (CASE, formulas)**
- CM1 = Net revenue − Direct costs (Payment & handling + Referral commissions)
- CM2 = CM1 − Sales & marketing (Performance + Brand & others + Sales incentives)
- EBITDA = CM2 − Fixed costs (People + Technology & infra + Rent & admin)
- Group EBITDA −23.7 = CASE −25.1 + AMC +1.4 (ties)

**KPI roll-ups (formulas)**
- Active investors 3,521k = smallcases 2,186k + AMC 1,257k + Credit 14k + Others 63k
- Assets in products 57,628 = smallcases 39,146 + AMC 18,003 + Credit + Others
  - Assets in smallcases 39,146 = Non-fee 27,665 (1P + 3P + UGC) + Fee-based 11,481 (1P + 3P)
- Net inflows and gross revenue split the same four ways

**What the tree catches on today's dashboard**
- Assets in smallcases, Non-fee assets, Non-fee 1P, Fee-based assets and Amounts transacted are 10× too low in older quarters (3,380 vs 33,811; 954 vs 9,544; 1,226 vs 12,259), while their parts (3P, UGC, Fee 1P/3P) are right. The sum check (parent ≠ sum of parts, off by exactly 10×) flags these with the cause.
- Active investors 32.3 in Q4 FY26 is the group figure in lakhs (3,230k), not smallcase-only in thousands, so Revenue per active investor shows ₹10,031. With the tree, "Active investors" is the group line and "smallcases investors" a child, so the definition change (2,086k → 3,426k) can't be mistaken for 75% growth.
- Gross vs net: platform revenue is 74 gross / 42 net. The tree shows both and the take rate between them.

## Design (for all companies)
1. **Links table.** `LineLink(companyId, parentId, childId, op, sign, source, verifiedPeriods, worstGap)`. `op` is one of: SUM (children add up, with sign for "less"), RATIO (parent = a / b: take rate, margin), DRIVER (volume or base behind a revenue or cost line, shown with an implied rate). `source` is FORMULA, LAYOUT, AI or MANUAL.
2. **Where links come from, best first.**
   - **Excel formulas:** the reader keeps each row's formula. `=D16+D17+D18` is a SUM, `=D25/D24` a RATIO, `='BU-wise'!K14` ties a summary line to its unit line.
   - **Layout:** indentation, "–", "Less:", and "x – y" labels.
   - **AI business map:** the model lists revenue streams, cost buckets and KPI drivers per business unit from the line list and the sector.
   - **Manual:** a person links or unlinks lines in the UI.
3. **Code proves every SUM and RATIO.** A link is kept when it ties within 2% in at least 75% of shared periods (minimum 2). A link that ties in most periods but breaks in some raises a Data issue naming the likely cause (10×, lakh vs thousand, a missing part, a definition change). DRIVER links don't have to tie; they show the implied rate (yield, revenue per user, take rate) per period.
4. **Drill-downs everywhere.** Any line with SUM children gets a +, in the P&L, the balance sheet and the KPIs. Revenue + opens business units; each unit + opens its revenue parts and its drivers, with the implied rate. The Business KPIs tab becomes one block per business unit (volume → base → revenue), not a flat list. "All lines from the files" keeps only lines with no link.
5. **Derived metrics from links.** Take rate, yield on AUM, revenue per subscriber and loan yield are computed from linked lines, so they always agree with the figures shown.

## Source file
OneDrive: Common Data - Private Equity/Valuations/Q2 - 2027 Sept'26/Smallcase/CASE Platforms - MIS & Metrics (till Sep 2026).xlsx (sheets Summary, Financials, BU-wise hold the formulas above).
