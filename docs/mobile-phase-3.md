# Mobile Phase 3: files touched

Unfolded foldables and tablets (medium and expanded layouts, not held sideways): the list and the open company side by side.

## New
- `src/components/phone/panes.ts`: `twoPanes(layout, short)`, `stepId()` for arrow keys, and the comment draft kept in sessionStorage (`readDraft`, `writeDraft`).
- `tests/phone/panes.spec.ts`, `tests/unit/panes.test.ts`; `docs/mobile-phase-3.md`.

## Changed
- `src/components/drawer/Drawer.tsx`: on two-pane layouts the company file gets `drawer-pane` (beside the list, no scrim); on medium it ends above the bottom bar. Still the same element on every layout, so a fold keeps the company and tab.
- `src/components/drawer/PhoneDrawer.tsx`: the comment draft lives in sessionStorage per company: kept across closing the composer, a fold, a rotation and a reload.
- `src/components/Dashboard.tsx`: `#app[data-pane]` while a company is open in two panes; Up and Down arrows step to the previous or next company (not while typing, in a sheet or in the file's body); Esc closes (as before).
- `src/components/table/DealTable.tsx`: rows carry `data-id`.
- `src/app/globals.css`: Phase 3 block. `--pane-w` is half the screen up to 600px (54% under 840px); on a dual-screen device (`horizontal-viewport-segments: 2`) the split sits on the hinge.
- `tests/phone/company.spec.ts`: the full-screen check expects the pane on two-pane sizes.

## Notes
- Two-pane sizes: Duo inner (both ways), Fold inner, iPad mini, iPad 11 (both), iPad 13 portrait, Android tablet. iPad 13 landscape is the desktop (1376px).
- The hinge rule can't be emulated in Playwright; it is CSS only and checked by reading.
