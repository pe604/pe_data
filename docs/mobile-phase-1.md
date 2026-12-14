# Mobile Phase 1: files touched

The Pipeline and Rejected lists on phones, foldables and tablets (every layout but desk).

## New
- `src/components/phone/FoldBar.tsx`: once the ladder and PE chips scroll away, a slim fixed bar ("38 live · 6 in DD · 2 filters"); tap goes to the top.
- `tests/phone/pipeline.spec.ts`; `docs/mobile-phase-1.md`.

## Changed
- `src/components/bars/Bars.tsx`: phone stage ladder (one row of six bars, height 40px + 9px per step, count inside, short names below, full name in aria-label and title); PE chips (initials, first name, count; Manage and WhatsApp stay in the menu).
- `src/components/toolbar/Toolbar.tsx`: phone toolbar: full-width search, Filters (count) and Sort; one filter sheet with collapsible sections (Priority, Stage, Sector, Theme, Highlights, AI view, PE, Research, Via, OneDrive, Date), Clear and "Show N deals" in a sticky footer; active filters as removable chips; Sort sheet from `sortsForTab()`. Reuses the desktop's CheckList and setF.
- `src/components/table/DealTable.tsx`: dense rows (name + priority pill; AI view + stage rail + stage; next step clamped to 2 lines; days waiting, owner initials, files, Via); pill and rail open small priority and stage sheets; no native selects. Invested rows show amount and fund split; Rejected rows show date and stage at rejection, with the reason as the next step, 50 at a time (IntersectionObserver plus a Show more button).
- `src/components/Dashboard.tsx`: the fold bar.
- `src/app/globals.css`: Phase 1 block, gated by `#app[data-nav]` or classes only phones render.
- `tests/phone/shell.spec.ts`, `tests/phone/shots.spec.ts`: open filters with the Filters button.

## Notes
- AI view is a filter on desktop but missing from the prompt's list; it sits after Highlights.
- Rows keep the `dcard` class and the Via line, which existing tests use.
- Medium and expanded screens use the same rows and page scrolling until Phase 3 adds the two panes.
