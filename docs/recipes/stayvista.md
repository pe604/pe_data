# StayVista — reading recipe (proved against the file, 9 Dec 2026)

Source: `2. StayVista_Villa MIS_Cluster level_FY22 to FY27-Jul '26.xlsx` (Raghav, 7 Dec 2026; tagged MIS).
Every link below was checked cell by cell in Python: 64/64 months tie (Apr-21 to Jul-26). Apply these links — do not rediscover them with AI.

## How to read the file
- Sheet `Consol Villa` = the company. 11 other sheets = clusters (Alibaug, Lonavala, Pune, Nashik, Karjat, Goa, Hi-Po, Ooty-Coorg, North-West, Himachal, Uttarakhand).
- **Unit: rupees** (not lakhs/Cr). Divide by 1e7 for ₹ Cr.
- Row 5 = period (month-end dates); row 4 = "Actual". Monthly columns only.
- **Skip** the FY total columns (labels `FY22`, `FY25`, `FY 26`, `FY-27`) and blank spacer columns.
- Months from Aug-26 onward are labelled Actual but are zero/blank → not data. Latest month = Jul-26.
- **Partial quarter rule:** Q2 FY27 has Jul-26 only. Show it as "Jul-26 (1 of 3 months)" — never as a quarter, never in QoQ/YoY or TTM.
- Basis: MIS, villa business. "Total Revenue" here is the guest booking value (stay + F&B); owner payouts sit inside Gross Margin. Label: "Revenue (MIS, booking value)". Do not convert.
- Ratio rows (`% Stay Revenue`, `% Total Revenue`, `% occupancy`, `INR per night`, per-property, per-employee) are KPIs/margins, not P&L lines.

## P&L (subtotals in bold; "+" opens the lines under each)
| P&L line | = | Proved |
|---|---|---|
| **Total Revenue** (r34) | Stay Revenue (r29) + F&B & Experiences Revenue (r31) | 64/64 |
| Gross Margin (Others) (r58) | Damage Cover + Service Charge + Guest Service Fee + Fixed Fee + Cancellation Sale + Refund Waiver + Photoshoot Recovery (r44,46,48,50,52,54,56) | 64/64 |
| **Total Gross Margin** (r61) | GM Stay (r37) + GM F&B & Exp (r40) + GM Others (r58) | 64/64 |
| Total Direct Expenses (r89) | Channel cost OTA + RM Discounts + Direct performance cost + Damage Cover usage + Refund Waiver usage + Sales incentive + Payment Gateway (r70,76,77,81,83,86,88) | 64/64 |
| **Property EBITDA (CM)** (r91) | Total GM − Total Direct Expenses | 64/64 |
| Overall cluster expenses (r114) | Total employee expenses (r98 = r99 + r100) + Total other expenses (r113 = r103..r111) | 64/64 |
| **Cluster EBITDA** (r116) | CM − Overall cluster expenses | 64/64 |
| Total Central Expenses (r149) | r122,123,124,130,133,137,139,140,142–148 | 64/64 |
| **EBITDA** = Central EBITDA (r151) | Cluster EBITDA − Total Central Expenses | 64/64 |

- **Key figures EBITDA tile = Central EBITDA (r151)**, not CM. CM and Cluster EBITDA are contribution levels (like smallcase CM2/CM3).
- Margins: GM, CM, Cluster, EBITDA as % of Total Revenue.

## Revenue + (segments)
- By line: Stay Revenue, F&B & Experiences Revenue (proved above).
- Other breakdowns (not Revenue +): by cluster — the 11 cluster sheets' Total Revenue add up to Consol in 62/64 months. Sep-24 and Oct-24: Consol carries exactly ₹0.90 Cr and ₹1.00 Cr more Stay Revenue than the clusters (GM/CM tie). Keep that as "Unallocated (consolidated)" so the cluster split adds up. Don't adjust the file.
- GM, CM, Cluster EBITDA, closing villas and nights also add up across clusters 64/64. Central EBITDA exists only on Consol.

## Business KPIs
North Star: **Nights sold** (r22).
| KPI | Row | Link (proved) |
|---|---|---|
| Nights sold | r22 | = OTA nights (r67) + direct nights (r73), 64/64 |
| ADR (₹ per night) | r28 | Stay Revenue = Nights × ADR, 64/64 |
| Closing villas | r14 | = Opening (r8) + Additions (r10) − Churn (r12), 64/64 |
| Occupancy % | r26 (months, as given) | quarter = Σ nights (r22) ÷ Σ villa-nights available (villas billed r17 × days in the month); ties r26 61/64, the other 3 are the file's (below) |
| Direct booking % | r75 | = r73 / r22 |
| Cluster EBITDA per night | r118 (months, as given) | quarter = Σ Cluster EBITDA (r116) ÷ Σ nights (r22); ties r118 64/64 |

**Ratio KPIs: a quarter is the ratio of its sums, never an average of the months' %** (team, 9 Dec 2026). Q1 FY27 occupancy = 27,552 ÷ 87,407 = 31.52% (the months' average would be 31.39%); cluster EBITDA per night = ₹14.34 Cr ÷ 27,552 = ₹5,204. "Villa-nights available" is a line of its own (r17 × calendar days, monthly). The file's r26 is `r25 / DAY(header date)`: Feb-24's header is 28 Feb in a leap year (19.43% where 29 days give 18.76%), and Jan-25 (20%) and Feb-25 (22%) are typed round figures. The dashboard uses calendar days: Q4 FY24 20.31% (20.51% on the file's months), Q4 FY25 21.22% (21.32%).

Unit blocks (full breakup): villa build-up (r8–r18), room-level (r9, r11, r13, r15, r23, r24, r27 ARR), channel mix (r67–r75), headcount (r96, r121).

## Check figures (₹ Cr, from the file)
| | Q2 FY25 | Q3 FY25 | Q4 FY25 | Q1 FY26 | Q2 FY26 | Q3 FY26 | Q4 FY26 | Q1 FY27 | Jul-26 |
|---|---|---|---|---|---|---|---|---|---|
| Total Revenue | 38.12 | 50.05 | 38.81 | 55.84 | 49.94 | 67.19 | 48.45 | 74.21 | 23.65 |
| Total GM | 12.17 | 16.75 | 11.41 | 17.75 | 16.12 | 23.29 | 14.61 | 25.85 | 7.85 |
| CM | 9.52 | 13.09 | 8.36 | 13.74 | 12.49 | 17.97 | 10.68 | 19.49 | 5.84 |
| Cluster EBITDA | 5.94 | 9.09 | 3.95 | 8.87 | 7.51 | 12.67 | 5.18 | 14.34 | 3.89 |
| EBITDA (Central) | (0.03) | 3.05 | (2.14) | 2.18 | 0.06 | 5.71 | (2.06) | 6.67 | 1.27 |
| Nights | 12,051 | 15,492 | 14,486 | 20,594 | 16,602 | 23,004 | 19,125 | 27,552 | 7,679 |
| Closing villas | 877 | 944 | 1,041 | 1,067 | 1,120 | 1,193 | 1,194 | 1,200 | 1,212 |

## What's wrong on the dashboard today (9 Dec)
1. Data stops at Q3 FY25 — Q4 FY25 to Q1 FY27 and Jul-26 missing (reader likely stopped at the `FY25` total column).
2. EBITDA tile shows 13.09 (= CM) for Q3 FY25; should be 3.05 (Central EBITDA).
3. Expense lines (Direct, cluster, central) not under their subtotals.
