# Phone, foldable and tablet version: progress

One phase at a time; each on its own branch `mobile/phase-N`, committed, not merged or deployed (the owner does that).
Resuming after a restart: read this file and `AGENTS.md`, then start at the first phase not marked DONE.

Working folder: `~/Desktop/Halo/halo-mobile` (moved there with the other worktrees on 2026-12-14) (a git worktree of pe_data), e2e slot 5 (`halo_test_5`, port 3600).

| Phase | Title | Status | Branch | Summary |
|---|---|---|---|---|
| 0 | Foundation: phone shell, sheets, back button | DONE | `mobile/phase-0` | useLayout (compact/medium/expanded/desk + touch, short); bottom bar or rail with Funding as a tab; top-bar menu; every Popover and Modal is a sheet on phones, closed by back. Sign-in fits a Duo cover screen; 16 test projects in tests/phone. |
| 1 | Pipeline: stage ladder, filter sheet, deal rows | DONE | `mobile/phase-1` | One-row stage ladder rising by step, PE chips, slim fold bar; one filter sheet with removable chips and a sort sheet. Dense rows with priority and stage quick sheets (2 taps); Rejected 50 at a time. |
| 2 | Company sheet: 9 tabs become 4, plus an action bar | DONE | `mobile/phase-2` | Full-screen company sheet with band header and meta line; Overview, Read, Activity (comments + history), Files (Invested: Overview, Numbers, Updates, Files); sticky Stage, Priority, Comment, ⋯ bar; Back closes; old tab links map; MIS read only on phones. |
| 3 | Unfolded and tablets: list and company side by side | DONE | `mobile/phase-3` | Medium and expanded show the list with the company beside it (no scrim); split on the hinge for dual screens; arrow keys step through companies, Esc closes; folding keeps company, tab and comment draft (sessionStorage). |
| 4 | Invested: portfolio, numbers, results to WhatsApp | DONE | `mobile/phase-4` | Phone portfolio summary (figures strip, fund bar, sector allocation disclosure); sticky switcher ("Quarterly"); quarterly tracker as rows with file chips; meeting form in a sheet; Share image to WhatsApp via the share sheet; narrower sticky statement column. |
| 5 | Events, Funding, Thesis, Add company | DONE | `mobile/phase-5` | Events: segmented filter, agenda rows, RSVP in 2 taps through a sheet, form in a sheet; Funding periods on one swipeable line; Thesis tables as stacked rows; Add company as a full sheet. |
| 6 | Today screen and polish | DONE | `mobile/phase-6` | Today as the phone landing (your deals, P1, waiting longest, new this week, events in two weeks); refresh on return to the app; pull to refresh; offline banner; loading skeletons; opt-in visual snapshots at 390×844, 382×618, 984×1092. |

Decided 2026-12-13: tablets under 840px wide in portrait stay medium (bottom bar), by the width rule.
