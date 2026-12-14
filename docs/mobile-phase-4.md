# Mobile Phase 4: files touched

Invested on phones, foldables and tablets (every layout but desk). Nothing changes on a computer.

## New
- `tests/phone/invested.spec.ts`; `docs/mobile-phase-4.md`.

## Changed
- `src/components/bars/PortfolioBar.tsx`: phone summary: figures strip (invested, companies, secondary), the fund split as one bar with a 44px key per fund (tap to show that fund alone), rounds to confirm, and the sector allocation in a disclosure (amount, share and a bar per sector; the full chart one tap away).
- `src/components/Dashboard.tsx`: the Invested switcher sticks under the header and reads "Quarterly" on phones; the header's height is kept in `--top-h`.
- `src/components/portfolio/QuarterlyTracker.tsx`: phone list, one row per company with MIS, Result note and Other as chips (green with the date when received) that open the same files sheet; remarks below.
- `src/components/portfolio/MeetingsView.tsx`: the meeting form opens in a full sheet on phones (Invested → Meetings and the company's Updates tab); Back closes it. The list was already an agenda (Needs updating, Upcoming, Past).
- `src/components/results/ResultsView.tsx`: "Share image" on phones and tablets that can share: the result image goes to the share sheet (WhatsApp, mail); Download stays.
- `src/app/globals.css`: Phase 4 block; the statements' sticky line-item column is narrower on phones, and the MIS figures grid's line column sticks too.
- `tests/phone/shots.spec.ts`: Invested screenshots.

## Notes
- Numbers already showed key figures as a grid, the Quarterly/Annual/Monthly switch and a compare chart with metric picks on phones (SPEC §15.17), so Phase 4 only tightened the statements.
- Caught while checking screenshots: two new class names (`pf-split`, `pf-note`) already existed in desktop styles; renamed (`pf-fundbar`, `pf-fund-note`) so the desktop is untouched. Two sheet rules were narrowed to the company sheet's own form and hint.
