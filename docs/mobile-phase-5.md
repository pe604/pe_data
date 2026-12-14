# Mobile Phase 5: files touched

Events, Funding, Thesis and Add company on phones, foldables and tablets. Nothing changes on a computer.

## New
- `src/components/phone/useCellLabels.ts`: gives each table cell its column's name (`data-label`), so Thesis tables can be stacked rows on phones.
- `tests/phone/sections.spec.ts`; `docs/mobile-phase-5.md`.

## Changed
- `src/components/events/EventsView.tsx`: on phones a segmented control (Upcoming, Going, Interested, Top) replaces the status list and the Top checkbox; each event's status and owner are buttons that open a sheet, so going is 2 taps (status, Going); the event form opens in a full sheet. Months stay as the agenda's headings and stick while scrolling.
- `src/components/ui/sheet.tsx`: `SheetOnPhone` (a full sheet on phones, in the page on a computer); used by Events and Meetings.
- `src/components/portfolio/MeetingsView.tsx`: uses `SheetOnPhone`.
- `src/components/ui/overlay.tsx`, `src/components/add/AddCompanyModal.tsx`: Add company opens as a full-height sheet on phones (`phoneFull`).
- `src/components/Dashboard.tsx`: labels Thesis table cells on phones.
- `src/app/globals.css`: Phase 5 block: event rows as an agenda (date column, actions below), Funding's period choices on one swipeable line, a tighter article, Thesis tables as stacked rows and theme rows as cards.
- `tests/phone/shots.spec.ts`: events, thesis and add company screenshots.

## Notes
- Funding already had its article layout (SPEC §15.16); Phase 5 only fits it to the phone.
- The Events test adds one made-up event per test and deletes it after; the e2e database has none of its own.
