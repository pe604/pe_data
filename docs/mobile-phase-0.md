# Mobile Phase 0: files touched

The phone foundation: layout detection, the phone shell, sheets and the back button, sign-in on phones.

## New
- `src/components/phone/useLayout.ts`: `useLayout()` (compact, medium, expanded, desk; short; touch) over matchMedia, server snapshot "desk"; `usePhone()`; `layoutFor()` (pure, unit-tested).
- `src/components/phone/PhoneNav.tsx`: bottom tab bar (compact, medium) or left rail (expanded, or a phone held sideways): Today, Pipeline, Portfolio, Funding, Events.
- `src/components/phone/PhoneMenu.tsx`: the top-bar menu sheet: Rejected (count), Thesis, Add company, Export to Excel, PE team, WhatsApp reminders, Running costs, Sign out (asks "Sign out of PE Desk?"). Each item shows only to the logins that see it today.
- `src/components/phone/TapTips.tsx`: on touch screens, tapping an element whose title carries information shows it.
- `src/components/ui/sheet.tsx`: the Sheet: bottom sheet (drag handle, about 55% and full, backdrop, focus trap, Esc, overscroll contained, sticky footer, stays above the keyboard) on compact; a centred panel on medium and expanded. Each sheet adds a history entry; back closes the top one; nested sheets stack.
- `src/components/ui/exportExcel.ts`: the Excel download, moved out of the header so the menu can use it.
- `tests/phone/shell.spec.ts`, `tests/unit/layout.test.ts`.
- `docs/mobile-progress.md`, this file.

## Changed
- `src/components/Dashboard.tsx`: `data-layout`, `data-short`, `data-touch`, `data-nav` on `#app`; PhoneNav, PhoneMenu and TapTips; the header's phone buttons; the URL is written again after a sheet's history entry is left; the Numbers back/forward handler ignores a back that doesn't change the page.
- `src/components/shell/Header.tsx`: on phone layouts, Ask (PE team only, as before), Search, Add company and Menu as 40px icon buttons, in place of Costs, Export and Sign out (now in the menu); export uses the shared helper. Desktop unchanged.
- `src/components/ui/overlay.tsx`: Popover and Modal render through Sheet when `usePhone()`; same props, so no caller changed.
- `src/components/ui/icons.tsx`: `IconMenu`.
- `src/components/ask/AskPanel.tsx`: `AskButton` takes `icon` for the phone header.
- `src/components/drawer/Drawer.tsx`: Esc leaves the company open while a sheet is open.
- `src/components/login/LoginForm.tsx`: the code field takes focus when it appears; the button is brought above the keyboard (visualViewport). Codes are generated, sent and checked as before (`actions/login.ts`, `otp.ts`, `session.ts` untouched).
- `src/app/globals.css`: two blocks at the end, every rule gated by `max-width:760px`, `#app[data-layout|data-nav|data-touch]`, a sheet class or `pointer:coarse`.
- `src/app/manifest.ts`: `background_color` is the band (#0F3B3A).
- `next.config.ts`: the dev-only route badge is hidden when `E2E_NO_DEV_BADGE=1` (it covered the phone tab bar in tests).
- `playwright.config.ts`: 14 touch projects and 2 desktop-mouse projects, all running `tests/phone` only.

## Notes
- `src/app/layout.tsx` already had the apple-touch-icon, `apple-mobile-web-app-capable` and the black-translucent status bar (through `metadata.icons` and `appleWebApp`); unchanged.
- Session length (`src/lib/domain/login.ts`): a session ends after 10 days without use; every use moves the end (at most once every 10 minutes); the cookie lives 400 days. Phones and home-screen installs follow the same rule as desktop. Unchanged.
- After sign-in everyone lands on `/` (Pipeline); a phone shows Pipeline selected in the bottom bar.
