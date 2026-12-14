# Mobile Phase 2: files touched

The company file on phones, foldables and tablets (every layout but desk). The desktop drawer is unchanged.

## New
- `src/components/drawer/PhoneDrawer.tsx`: the company sheet. A band header (name in Jost 22px, a meta line "P2 · Internal Discussion · 10 days waiting · initials", the AI view chip), four tabs, and a sticky action bar: Stage ▾, Priority ▾, Comment, ⋯. Rejected shows Restore; Invested shows Numbers. The ⋯ sheet has Move to invested, Reject, Restore, Open OneDrive, Copy link, Rename, sector, theme, OneDrive link, date received and Delete. Also `ActivityTab`: comments and history in one list, newest first.
- `tests/phone/company.spec.ts`, `tests/unit/phone-tab.test.ts`; `docs/mobile-phase-2.md`.

## Changed
- `src/components/store.tsx`: `phoneTab()` maps every tab name to one of the four phone tabs (Pipeline/Rejected: Overview, Read, Activity, Files; Invested: Overview, Numbers, Updates, Files); `"activity"` added; `DRAWER_TABS`.
- `src/components/drawer/Drawer.tsx`: draws PhoneDrawer when the layout isn't desk; Back closes the company (`useBackClose`); the same `aside.drawer` on every layout (class `drawer-phone`), so a fold keeps it open.
- `src/components/ui/sheet.tsx`: the history-entry logic split into `useEntry`, shared by sheets and the company sheet (`useBackClose`).
- `src/components/drawer/ReadTab.tsx`: on phones the verdict and findings show; later sections fold behind a toggle.
- `src/components/drawer/MisSection.tsx`, `MisFigures.tsx`, `numbers/NumbersPage.tsx`: on a phone (compact), "Open PE Desk on a computer to upload or review MIS." and the figures read only (the line-item column already sticks); data issues show the same note.
- `src/components/Dashboard.tsx`: `?open=<id>&tab=<name>` opens a company (Copy link); old tab names land on the right tab.
- `src/app/globals.css`: Phase 2 block, only for `.drawer-phone` and classes only phones render.
- `tests/phone/pipeline.spec.ts`, `shell.spec.ts`: Delete is now under ⋯ on phones. `shots.spec.ts`: company screenshots.

## Notes
- Taps: open, Stage, pick = 3 taps to a new stage; Comment, type, Add comment = 2 more taps. The prompt's "≤4 taps" is read as each task; all three together are 5 taps plus typing.
- "Fit/Promise" in the key fields: no such field exists in the data, so Overview shows sector, theme, Via, received and OneDrive.
- Tablets get the full-screen sheet until Phase 3 puts it beside the list.
