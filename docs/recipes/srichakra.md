# SriChakra Polyplast — reading recipe (proved against the file, 9 Dec 2026)

Source: `MIS (YTD P&L & BS)_Aug 2026.xlsx` (dashboard, 28 Nov 2026). Links checked in Python.

## What this file is
- **Not a monthly MIS.** Two sheets, one column each: `PL YTD Aug26` = **Apr–Aug 2026 cumulative (5 months)**; `BS YTD Aug26 INR` = balance sheet **as at 31-Aug-26**.
- **Unit: ₹ lakhs** (BS states it; P&L figures prove it — Apr–Aug sales 15,315.91 lakhs = ₹153.16 Cr, in line with Q1 FY27 ₹91.63 Cr). ÷100 for ₹ Cr.
- Store the P&L as a **YTD period (Apr–Aug 26)**. Never as a quarter, never in TTM. If shown, label "Apr–Aug 26 (5 months, YTD)".
- Jul–Aug can be derived only as YTD Aug − Q1 FY27, and only if Q1 comes from the same basis (company MIS). Derived Jul–Aug = 2 of 3 months → partial column only.
- The BS is a point in time: it can feed balance tiles (Cash, Net debt) only for a quarter-end. 31-Aug is not one, so it goes in the partial column, not the Q2 tile.

## Links (all tie exactly)
| Line | = |
|---|---|
| Sales (r5) | Net Sales (r6) + Other Operating Revenue (r7) |
| Gross Profit (r11) | Sales − COGS (r9) |
| EBITDA (r16) | Gross Profit − SG&A (r14) |
| PBT (r22) | EBITDA − D&A (r19) − Finance costs (r20) + Other income (r21) |
| PAT (r27) | PBT − Tax (r25) (tax nil) |
| BS | Current assets (r12) = r7–r11; Non-current (r23) = WDV (r16 = Gross block r14 + Acc dep r15) + CWIP + Capital advance + Investments + Deposits + MAT + DTA; Total assets 45,392.59 = Total equity & liabilities 45,392.60; BS Net income (r37) = P&L PAT |
- Other income sits below EBITDA (as the file does).
- No segments, no KPIs, no months in this file → Revenue + has nothing to open; Business KPIs: none from this file.

## Figures (₹ Cr)
Apr–Aug 26 YTD: Sales 153.16 · Gross profit 16.32 (10.7%) · EBITDA 4.36 (2.8%) · D&A 6.16 · Finance 5.39 · PAT (6.98).
31-Aug-26: Cash 3.30 · WC loan 39.55 · Term loans 163.65 · Net debt ~199.9 · CWIP 110.35 · Capital advances 100.17 · Equity 178.50.
Derived Jul–Aug (YTD − dashboard Q1 FY27): Sales 61.53 · EBITDA 1.25 · PAT (3.49).

## Check against the dashboard (9 Dec)
Dashboard Q2 FY27 shows Revenue 91.89, EBITDA 1.13, PAT (7.41). These are **not** from this file (it has no Q2 column). Trace each to its source file and cell; if any part was built from this YTD file, remove it.

## IC flags (not reading issues)
- Margin collapse: EBITDA margin ~11% through FY26 → 3.4% (Q1 FY27) → 2.8% YTD Aug.
- Balance sheet stretched pre-IPO: net debt ~₹200 Cr vs YTD EBITDA ₹4.4 Cr; finance cost > EBITDA.
- **Capital advances ₹100 Cr + CWIP ₹110 Cr**: who received the advances (related party?), what is being built, when it commissions.
- Investments ₹9.24 Cr: in which entity (subsidiary / promoter-linked?).
- Ask the company for a **monthly MIS** (P&L by month, segment / product, volumes, realisation per tonne), not YTD snapshots.

## Applied (9 Dec 2026)
- Written: 16 P&L rows at Apr–Aug 26 (5 months, YTD) and 30 balance sheet rows at 31 Aug 26 (the file's 17 earlier readings replaced); all 16 proofs tie; links added as the team's. Nothing else was built from this file: no quarter, no TTM, no Q2 tile.
- Q2 FY27 Revenue 91.89, EBITDA 1.13, PAT (7.41) come from Result Snapshot_Q2FY27.jpeg (rows Revenue, EBITDA, PAT); Business Update_H1FY27.pdf gives the same (Sales, EBITDA, Profit after tax).
- No "as at 31 Aug" column (the team): Q2 FY27 is complete from the results, so 31 Aug shows at Aug 2026 in the monthly view only.
