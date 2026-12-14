# Mobile Phase 6: files touched

The Today screen and polish on phones, foldables and tablets. Nothing changes on a computer.

## New
- `src/lib/domain/today.ts`: Today's lists from the dashboard's rows (pure): your deals, Priority 1, waiting longest (over 30 days, top five), new this week.
- `src/components/phone/TodayView.tsx`: the Today screen, plus events in the next two weeks (`listEvents`); every row opens the company sheet.
- `src/components/phone/PhoneStatus.tsx`: the offline banner, and pull to refresh from the top of the page (touch only).
- `tests/phone/today.spec.ts`, `tests/phone/visual.spec.ts` (+ baselines in `visual.spec.ts-snapshots/`), `tests/phone/fixture.ts`, `tests/unit/today.test.ts`; `docs/mobile-phase-6.md`.

## Changed
- `src/components/Dashboard.tsx`: a touch phone opens on Today on the first load in a browser tab (a plain link only); a reload, a link to a view or company, tablets and computers open where they always did. Coming back to the app (`visibilitychange`) fetches what changed. Offline banner and pull to refresh on phones.
- `src/components/drawer/PhoneDrawer.tsx`: a skeleton while the company loads.
- `src/app/globals.css`: Phase 6 block (Today, skeletons, offline bar, pull indicator; skeleton shimmer off with reduced motion).
- `tests/phone/*.spec.ts`: import `test` from `./fixture`, which starts on the pipeline (as a reload would), so the list tests keep testing the list; `shell.spec.ts` expects the Today screen behind the Today tab.

## Notes
- Visual snapshots are opt-in (`VISUAL=1`): baselines are per machine and per day of data, so they don't run in the normal suite. Day counts and dates are masked. Make baselines: `VISUAL=1 npx playwright test tests/phone/visual.spec.ts --update-snapshots`.
