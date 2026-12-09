# Kimbal — reading recipe (proved against the file, 9 Dec 2026)

Source: `Kimbal MIS Data_October'26.xlsx` (dashboard, 1 Dec 2026; tagged MIS). Links below checked cell by cell in Python. Apply them — do not rediscover with AI.

## How to read the file
- **Unit: ₹ mn** on every sheet (row 3 says "INR mn"). ÷10 for ₹ Cr. Units/qty rows are counts; price rows are ₹ per meter.
- Basis: **consolidated, Ind AS**. The file also gives EBITDA (IGAAP) = Ind AS EBITDA − Rent (Ind AS 116); show it as a line, not the headline.
- **Quarters come from `Quarterly P&L_as per financials`** (cols: FY27 Q1, FY27 Q2, Oct-26, FY27 YTD). **Months come from `P&L Statement_Indas`** (Apr-26 … Oct-26, then FY27 YTD).
  - The two sheets differ by ≤ ₹0.1 Cr on EBITDA/PAT (e.g. Q1 EBITDA −7.80 quarterly vs −7.76 sum of months). For a quarter, the quarterly sheet wins; never sum months into a quarter for this file.
- Skip `FY27 YTD` columns, `Growth mom %`, `% ` rows (margins), row 29 (PAT %).
- `Operational MIS`: 19 monthly columns Apr-25 → Oct-26 (cols C…U). **Header dates drift** (Feb-26's column is dated 2026-02-01, Mar-26's is 2026-03-03). Rule: read by position — column C = Apr-25, each next column +1 month. Never use the cell date. (The P&L sheet also dates Oct-26 as 2026-10-30.)
- Oct-26 is 1 of 3 months of Q3 FY27 → partial column only.

## P&L (both P&L sheets; subtotals bold)
| Line | = | Proved |
|---|---|---|
| Revenue-Goods (r10) | 1 Phase + 3 Phase + LT/CT + HT/CT + Others (r5–r9) | 7/7 months, 3/3 quarter cols |
| **Total revenue** (r12) | Goods + Services (r11) | 7/7, 3/3 |
| Material margin – goods only (r15) | Goods − Cost of material consumed (r14) | 7/7, 3/3 |
| **Consolidated EBITDA (Ind AS)** (r21) | Total revenue − COGS − Direct exp (r17) − Direct employee (r18) − Indirect employee (r19) − Indirect exp (r20) | 7/7, 3/3 |
| **PBT** (r26) | EBITDA + Other income (r23) − Depreciation (r24) − Interest net (r25) | 7/7, 3/3 |
| **PAT** (r28) | PBT − Tax (r27) | 7/7, 3/3 |
| Total comprehensive income (r31) | PAT + OCI (r30) | 7/7, 3/3 |
| EBITDA (IGAAP) (r37) | EBITDA Ind AS − Rent (r35) | 7/7, 3/3 |
| Other expenses (quarterly r48–r60) | Total (r58) = r48+r50+r51+r52…r57; Net (r60) = Total − Capitalised (r59) = Direct exp + Indirect exp (r17 + r20) | 3/3 |
- Below-the-line: Other income stays below EBITDA. Material margin is goods-only (services excluded): label it so; no "gross margin" on total revenue.
- "Employee & other expenses capitalised" (r33) is a memo line, not in any total.

## Revenue + (segments)
1 Phase, 3 Phase, LT/CT meters, HT/CT meters, Others (goods) + Services — r5–r9, r11. Proved above.

Other breakdowns (product-level, from Operational MIS r42–r71):
- Product revenue lines add to Total revenue (r72) in 19/19 months, and r72 = P&L Total revenue Apr–Oct 26, 7/7.
- 1 Phase (P&L r5) = op rows r42–r50 **+ Credit Note Reversal (r71)** — 7/7 (Sep-26 has −₹31.6 mn reversal booked against 1 Phase).
- 3 Phase = r51–r57; LT/CT = r58–r59; HT/CT = r60 — each 7/7.
- FY26 quarters: operational revenue differs from the FY26 P&L files by ≤ ₹2 Cr (e.g. Q2 FY26 608.65 vs 610.58). Keep P&L revenue from the P&L files; put the gap as "Unreconciled (operational vs P&L)" in the product split so it adds up. Don't change either file.

## Business KPIs
North Star: **Meters sold** (Operational r40).
| KPI | Row | Link (proved) |
|---|---|---|
| Meters sold | r40 | = product qty rows r17–r39 **excluding** Gateway (r36), K Mesh modules (r37), RF Only (r38) — those are modules, not meters |
| Revenue per meter (₹) | r96 | = Total revenue (r72) ÷ Meters sold (r40) — 7/7 FY27 months. Quarter = Σ revenue ÷ Σ meters |
| Meters produced | r15 | = r4–r14 excluding Gateway (r12) — 19/19 |
| Capacity utilisation | r15 ÷ r112 | quarter = Σ produced ÷ Σ capacity |
| Production capacity (lines) | r112 (r111) | as given |
| Cumulative meters installed | r138 | balance — latest month of the quarter; **from Apr-26 only** (the FY26 cells, 34,984 → 8,134 → 11,023…, are not cumulative; company reports from Apr-26). Not scaled. |
| Order wins | `New Order Wins` sheet | as already mapped |

## Check figures (₹ Cr, from the file)
| | Q1 FY26* | Q2 FY26* | Q3 FY26* | Q4 FY26* | Q1 FY27 | Q2 FY27 | Oct-26 (1 of 3) |
|---|---|---|---|---|---|---|---|
| Total revenue | — | — | — | — | 286.57 | 291.61 | 106.19 |
| 1 Phase | | | | | 200.25 | 223.59 | 82.45 |
| Material margin (goods) | | | | | 88.74 | 76.25 | 26.07** |
| EBITDA (Ind AS) | | | | | (7.80) | (9.95) | (7.87)** |
| EBITDA (IGAAP) | | | | | (12.80) | (14.95) | (9.57)** |
| PAT | | | | | (24.93) | (31.45) | (13.12)** |
| Operational revenue | 476.27 | 608.65 | 300.12 | 454.73 | 286.57 | 291.61 | 106.19 |
| Meters sold | 17,80,456 | 23,42,676 | 10,58,033 | 16,70,727 | 10,30,421 | 11,09,183 | 4,13,352 |
\* FY26 P&L comes from the FY26 files; only operational figures are in this file.
\*\* Month column = monthly sheet (the quarterly sheet's Oct column shows EBITDA (7.91), PAT (13.14), material margin 26.04, IGAAP EBITDA (9.61)). Months always come from the monthly sheet (the team, 9 Dec).

## What's wrong on the dashboard today (9 Dec)
1. **Q1 FY27 EBITDA shows (10.31)** — the Oct file restates it to **(7.80)**. Latest MIS wins.
2. **Q2 FY27 PAT shows (32.48)** — Oct file says **(31.45)**; EBITDA (9.94) → **(9.95)**.
3. Meters sold total must exclude Gateway / K Mesh / RF-only modules if any older file counted them.
4. 103 data issues open — re-check after this write; most should clear.

## Applied (9 Dec 2026)
- Written as above; all check cells within ₹0.01 Cr, counts exact. Data issues 103 → 55.
- Unit jump flags on proved product rows (24) dismissed: the rows add up to the file's own totals every month; the jump is the product mix.
- Old `Sales/Gateway` line keeps this file's rupee readings (older files filed quantities in it).
- Op revenue vs P&L revenue: Sep-26 off by ₹0.013 Cr; FY26 quarters carried by "Unreconciled (operational vs P&L)".

## IC flag (not a reading issue)
Royalty charges: ₹4.58 Cr in Q1 FY27, ₹1.72 Cr in Q2, ₹0.80 Cr in Oct (Quarterly sheet r48). Find out who receives it (group / promoter entity?) and on what terms.
