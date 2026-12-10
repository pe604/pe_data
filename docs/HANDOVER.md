# Handover: Niveshaay PE Desk (written 2026-12-10)

For a fresh Claude Code session on the new laptop. Private: lives in pe_data only, excluded from the public snapshot. **No secret values here, names only.**

Read first: `CLAUDE.md` (stack, rules), `SPEC.md` (source of truth), then this file. Numbers work: section 6.

---

## 1. Repos and branches

| Repo | Visibility | Role |
|---|---|---|
| `github.com/pe604/pe_data` | private | **Source of truth.** All work, PRs, history. GitHub account `pe604` (gh logged in on the old laptop). |
| `github.com/niveshaaylearning-EB/Private_equity` | **public** | **Deploy repo.** Snapshot commits only (no history). Easypanel auto-deploys its `main`. Never push history or private files there. |

State at handover:
- pe_data `main`: `d0207da` (PR #58). This file, `docs/numbers-fixes-2026-12-10.md`, `docs/numbers-reader-plan.md` and the six `docs/recipes/*.md` not yet on main were **not pushed** at handover (the push was blocked); they are in `handover-extras.zip` under `docs/`. Copy them into the clone; commit only with the user's go. The branch `handover-1211` exists only in the old laptop's scratch clone; it adds `docs/HANDOVER.md` and `docs/numbers-fixes-2026-12-10.md` to the snapshot's exclusions in `scripts/public-snapshot.mjs`. Make that change before committing either file.
- Private_equity `main`: `3e25858` = snapshot of pe_data `d0207da` (live build id `nQn3ffK1BgrAcIiOjXgzf`).

Open / unmerged branches on pe_data:

| Branch | State | Next step |
|---|---|---|
| `events-priority-expos` (PR #59) | Pushed at handover, not merged. Priority sectors keep every major expo; one-time 45-day backfill. | Needs the user's go: the first tick after deploy spends AI on the backfill. Then merge, snapshot. |
| `funding-us-3-months` (PR #38) | Open since 2026-12-04, 4 commits ahead. US rounds: 3 months, fill the window at once. | Rebase on main, run checks, ask the user, merge, snapshot. |
| `auto-read-parked` | Parked on purpose (automatic analyst read with Sonnet, SPEC §17.14). | Keep. Don't merge unasked. |
| every other `origin/*` branch | Already merged into main. | Safe to delete on GitHub if wanted (not needed). |

Local folders on the old laptop:

| Folder | What | Safe to delete? |
|---|---|---|
| `Desktop\Halo` | The original clone. Branch `smallcase-pnl`. Its working tree is **stale**: 18 modified files are older versions of code already merged; the one real change (events) is now PR #59. Holds git-ignored `backup/`, `thesis/`, `inbox/`, `.env*`. | After handover-extras.zip is copied: yes. **Don't commit its working tree.** |
| `Desktop\Halo` local `main` / `backup-before-redact` | 4 commits (thesis phases 9–12) from **before the history redaction**. Never pushed on purpose: pushing would restore what was redacted. The same phases are on main in redacted form. | A git bundle is in the zip; don't push it. |
| `Desktop\Halo-funding` | Worktree of `funding-us-3-months`, clean and pushed. | Yes. |
| `scratchpad\pe41` (Claude temp) | Working clone of pe_data, used for all December work. Clean. Its `thesis/` holds the one-off scripts (in the zip). | Yes, after the zip. |
| `scratchpad\pe41-cf` | `cash-flow-1210`, merged. | Yes. |
| `scratchpad\pub40`, `scratchpad\deploy\pub` | Clones of the public repo. Clean. | Yes. |

On the new laptop, use a **fresh clone of pe_data main**, not a copy of the old `Halo` folder.

## 2. Setup on a new machine

- Node **22** (the Docker image is `node:22-bookworm-slim`; old laptop: Node 22.23.3, npm 10.9.9). Git. GitHub CLI `gh`, logged in as `pe604` (`gh auth login`).
- Optional: LibreOffice (PPTX → PDF; without it, slide text is the fallback). Set `SOFFICE_PATH` if it isn't on PATH.
- Old laptop only: Node and Git were portable installs in `%LOCALAPPDATA%\Programs\nodejs` and `...\mingit\cmd`.

```bash
git clone https://github.com/pe604/pe_data.git && cd pe_data
# put .env in the repo root (never commit, print or log it)
npm ci                      # postinstall runs prisma generate
npx prisma generate         # if the client is missing (src/generated/prisma)
npm run lint                # eslint
npm run typecheck           # tsc --noEmit (git-ignored thesis/*.tmp.mts may error: ignore them)
npm test                    # vitest
npm run test:e2e            # Playwright on :3100 against E2E_DATABASE_URL (local DB only)
npm run verify:export
```

- **Never start the app against the live database** (it runs the jobs; with `JOBS=off` it is read-only for jobs, but still the live data). Never `prisma migrate reset` or `db push`. `npx prisma migrate deploy` only for a migration that is part of a merged PR.
- Scripts against the DB: `npx tsx --conditions=react-server scripts/<x>.mts`. With the .env outside the folder, set `DOTENV_CONFIG_PATH` (and `DOTENV_CONFIG_QUIET=true`).
- E2E database: local `embedded-postgres` in `%LOCALAPPDATA%\halo-e2e-pg`. Copy `start.mjs` from the zip there, `npm i embedded-postgres` in that folder, run `node start.mjs` (it makes the cluster, `password.txt` and `halo_test` on first run). `.env` needs `E2E_DB_SSL=disable`.

## 3. .env check (names only)

App (`src/lib/env.ts`, the only reader of `process.env`):

| Name | For |
|---|---|
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASS`, `DB_NAME` | RDS Postgres connection parts |
| `DB_SSL` | `verify-full` (default) / `require` / `disable` |
| `DB_SSL_CA` | CA bundle path (default `certs/rds-ap-south-1-bundle.pem`) |
| `DB_SCHEMA` | Postgres schema (optional) |
| `DATABASE_URL` | One URL instead of the `DB_*` parts (optional) |
| `OPENROUTER_API_KEY` | AI calls (summaries, MIS reading, events, news, funding). Unset = AI off |
| `OPENROUTER_MODEL` | Deck summaries model |
| `OPENROUTER_MIS_MODEL`, `OPENROUTER_MIS_PDF_MODEL` | MIS reading (Excel/images; PDFs) |
| `OPENROUTER_FUNDING_MODEL` | Funding column and weekly note |
| `OPENROUTER_NUMBERS_MODEL` | Numbers dashboard plan |
| `AWS_S3_ENDPOINT_URL`, `AWS_S3_BUCKET_NAME`, `AWS_S3_FOLDER`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION` | File bucket (S3-compatible) |
| `STORAGE_ENCRYPTION_KEY` | AES-256-GCM key, 32 bytes base64. **Must be the same key** or every stored file is unreadable |
| `STORAGE_NAMESPACE` | Key prefix in the bucket (default `files`) |
| `MAX_UPLOAD_MB` | Upload limit (default 50) |
| `SOFFICE_PATH` | LibreOffice binary (optional) |
| `EVOLUTION_API_URL`, `EVOLUTION_API_KEY`, `EVOLUTION_INSTANCE`, `EVOLUTION_Receiver` | WhatsApp via Evolution API (note the mixed-case `EVOLUTION_Receiver`) |
| `WHATSAPP_POLL_SECONDS` | Intake poll interval (default 60) |
| `APIFY_TOKEN` | LinkedIn posts (news, events) |
| `NEWS_WHATSAPP_GROUP`, `EVENTS_WHATSAPP_GROUP`, `FUNDING_WHATSAPP_GROUP` | WhatsApp groups per agent (unset = no messages) |
| `SEC_USER_AGENT` | SEC EDGAR Form D reader (unset = off) |
| `APP_URL` | Public address, for short news links |
| `APP_MODE` | `full` (default) / `funding` (funding-only deployment) |
| `JOBS` | `on` (default) / `off` (no background jobs: local preview) |
| `MAIL_SERVER`, `MAIL_PORT`, `MAIL_USE_TLS`, `MAIL_USERNAME`, `MAIL_PASSWORD`, `MAIL_DEFAULT_SENDER` | Sign-in codes via the Microsoft 365 mailbox. Unset = nobody can sign in. (Not in `.env.example`.) |
| `NODE_ENV` | Standard |
| `PERF_LOG` | `1` / `sql` timing logs (off when unset) |

Tooling only: `SHADOW_DATABASE_URL` (prisma migrate dev), `E2E_DATABASE_URL`, `E2E_DB_SSL`, `E2E_BASE_URL` (verify-export), `NEXT_DIST_DIR` (separate build dir), `SCREENS` (E2E screenshots), shell-only `DOTENV_CONFIG_PATH`, `DOTENV_CONFIG_QUIET`.

The old laptop also has `.env.production` and `.env.bak-20261204` in the Halo folder; neither is in the zip. Move them by hand if needed.

## 4. Deploy

Live: `https://self-created-dash-private-equity.jnvdv4.easypanel.host` (login only). Easypanel builds the `Dockerfile` from **Private_equity `main`** on push (auto-deploy, container port 3000). Easypanel admin: the account that set up the Private Equity project; not visible from this laptop, confirm with the team. The old host from pe_data (manual Deploy click) is retired.

Steps (only after the user's go):
1. Branch → PR on pe_data → lint, typecheck, unit tests pass → `gh pr merge N --repo pe604/pe_data --merge`. (The user wants Claude to merge its own PRs once checks pass.)
2. If the PR has a migration: back up, then `npx prisma migrate deploy` against the live DB **before** pushing the snapshot.
3. Clean clone of Private_equity: `node <pe_data clone>/scripts/public-snapshot.mjs <pe_data clone> <public clone> origin/main`. It must print "Check passed".
4. In the public clone: `git add -A`, review the diff, scan for company names, commit `Snapshot of pe_data main <sha>: <summary>`, push.
5. Confirm: the build id in `/login` HTML (regex `\"b\":\"([^\"]+)`) changes, about 1.5–3 min after the push.

The snapshot **excludes**: `docs/recipes/`, `docs/business-map-spec.md`, `docs/numbers-reader-plan.md`, `docs/numbers-fixes-2026-12-10.md`, `docs/HANDOVER.md`, `HANDOVER.md`, `scripts/public-snapshot.mjs`, `thesis/`, `backup/`, `*.tmp.mts`, `.env*` (except `.env.example`). It also fails on a list of real figures. Merging alone never deploys: "not live" usually means the snapshot step was missed.

Rollback: `git revert` the snapshot commit in Private_equity and push (auto-deploys the previous code), or redeploy an earlier build in Easypanel. Migrations are not undone by either; data written to the DB shows at once without a deploy.

## 5. Database

- AWS RDS Postgres (ap-south-1), TLS verified with `certs/rds-ap-south-1-bundle.pem`. Shared by live and every script: **there is no staging DB**.
- **Rule: backup before every write → dry run → show the user → wait for "go" → write → verify.**
- Backup: `npx tsx scripts/db-data.mts export backup/full-before-<what>-<date>.json` (about 50 MB, about 1 min).
- Backups on the old laptop: `Desktop\Halo\backup\`, 83 files, 1.36 GB (2026-09-30 → 2026-12-10). Full ones from 2026-12-10 are named `full-before-*.json`; earlier ones per company (`<company>-before-<what>-<date>.json`). The latest full one (2026-12-10 19:02, taken before the last write) is in the zip. Copy the folder by hand if older ones are needed.
- Restore:
  - Whole DB: `db-data.mts import` only writes into an **empty** database. Make a new database, `prisma migrate deploy`, import, then point `DB_NAME` at it.
  - One company or one table: a scratch script that reads the backup JSON and rewrites only those rows in one transaction, with a dry-run mode. The pattern is in the zip as `scripts/restore.tmp.mts`.
- Sign-in allow list: `npx tsx --conditions=react-server scripts/users.mts list|add|remove`.

## 6. Numbers section (portfolio MIS → P&L, balance sheet, cash flow)

Where the rules are:
- `SPEC.md` §15.11–15.19 (reading, settling, statements, business map).
- `docs/numbers-fixes-2026-12-10.md`: the latest decisions (A one EBITDA, C cash flow, D cross-company, E per company, G asks to companies, H missing figures, I balance sheet).
- `docs/recipes/<company>.md`: per-company reading recipes.
- `docs/numbers-reader-plan.md`: the reader plan.

Rules:
- **Which value shows (settle precedence):** a hand-typed figure → an **audited** statement → the MIS or result note that runs latest (MIS on a tie). Provisional statements don't beat the latest MIS. Every other reading stays stored (`MisReading`); `settleMany()` in `src/lib/mis/store.ts` recomputes shown values and issues. Pinned values survive later reads.
- **One EBITDA per company:** one line named EBITDA, on the basis of the latest MIS headline, other income always below it. Chip = tile = P&L cell = chart (checked by a chip check per company). Everything else becomes an ordinary line or a memo.
- **Balance sheet (§15.17):**
  - Each column is read from **one file only**: every line from that file's own reading, never another file's or the MIS's.
  - A column shows only if total liabilities = total assets **within 0.01**. Otherwise it is hidden with a note ("Mar 2026 hidden: off by 1.05").
  - The memo block (net worth, total debt, cash, net debt, NWC) feeds tiles per the company's stored setting `numbers:bs-map:<companyId>` (AppSetting; tiles on `current` / `memo` / `statement`).
  - No two memo rows share a name (a file's own line becomes "… (MIS)" or "… (as the file gives it)").
- **"Derived" provenance:** a figure filled by an allowed rule is marked derived. Allowed rules: Q4 = audited FY − Q1 − Q2 − Q3, all on one basis; a quarter = YTD difference. Never estimated, never scaled to force a match. A gap is classed (a) in a file, not read → fix the reading; (b) derivable → fill, mark derived; (c) not in any file → blank plus an ask.
- **Entity rule:** consolidated figures on the main entity (`entity ""`); a standalone statement's readings belong to the `Standalone` entity, even if that blanks a consolidated tile (decided 2026-12-10). A unit with its own MIS (e.g. a country unit) is read into its own entity via the reading profile.
- A quarter is judged by **its own lines adding up**, never by neighbouring quarters (profit lines swing).
- Files are the source of truth: fix only our reading errors. Dismissed issues stay dismissed. Never delete files.
- Open issues at handover: 298 (conflict 123, unit 71, sum 47, maybe-same 33, map 24). Chip check: 21/24 ✓. Three annual-only companies have no EBITDA in the files.

**One-off `--write` scripts: never re-run** (they are in the zip under `thesis-scripts/`; all ran once on 2026-12-10 against the live DB). Re-running would duplicate readings, re-pin values, recreate lines or reopen dismissed issues:
- `fix-<company>.tmp.mts` (per-company reading fixes), `fix-batch-followups`, `triage-unit-write`
- `derive-b` (class b derived fills), `issues-batch`, `write-cf-scans`
- `p1-*`, `p2-*` writes, `dec-1211`, `capex-label`
- `bs-read-write` (balance sheet reads), `conf-fix` (conflicts resolved/dismissed)
- `fix-1211b` (cash pin, borrowings move, statement conflicts), `<company>-sfs` (standalone move)
- `bs-dry --write` (stores balance sheet settings; also a DRY-RUN tool, safe without `--write`)
- `scripts/*.tmp.mts` in the old Halo folder (`bm-*`, `reread*`, `restore`)

Safe to re-run (read only): `bs-dry` without `--write`, `verify-live`, `chip-check`, `issue-count`, every `*-probe`.

## 7. Workstreams

| Workstream | State | Branch | Next step |
|---|---|---|---|
| Numbers (MIS, P&L, BS, CF) | Live, active. Last round closed 2026-12-10. | main | Wait for the company answers (section G asks); the user said "no further build items". |
| Funding tab, India | Done, live (news twice a day, monthly column, Monday weekly note). | main | None. |
| Funding tab, US VC | v2 live (US view, Form D, sub-sectors, radar). 3-month backfill pending. | PR #38 `funding-us-3-months` | Rebase, check, user's go, merge, snapshot. |
| Events | Live. Fix for priority-sector expos pending. | PR #59 `events-priority-expos` | User's go (AI backfill cost), merge, snapshot. |
| AI view (BUILD_PROMPTS 13 and 15; there is no 14) | Done, live: stage in words beside the priority, scores withdrawn, Very high sets P1 only when unset, shown on every deal. | main | Automatic read is parked on `auto-read-parked`. |
| Thesis and fit rating (prompts 9–12) | Done; the fit score was withdrawn by the analyst read (13) and the AI view (15). | main | None. |
| News agent | Done, live (09:00 and 18:00 IST checks, WhatsApp alerts). | main | None. |
| OneDrive | Done: a per-company OneDrive link (Phase 7). There is no sync job in the code. | main | None. |
| WhatsApp reminders | Done, live: idle-deal reminders after 10:00 IST, intake poller, research invitation, event reminders. | main | None. |

## 8. Scheduled jobs

All jobs run **inside the deployed container** (`src/instrumentation.ts`; not in `APP_MODE=funding` or `JOBS=off`):
- Summary job worker (3 s), MIS read worker (5 s)
- WhatsApp intake poller (`WHATSAPP_POLL_SECONDS`), idle reminders (10-min tick, sends after 10:00 IST)
- News (10-min tick, 09:00 and 18:00 IST)
- Events (30-min tick, scans Mon and Thu, messages 10 days before, owner reminders 7 and 2 days before)
- Funding (20-min tick, 08:00 and 18:00 reads, monthly column from the 3rd, weekly note Mondays from 10:00, monthly taxonomy check)

On the old laptop at handover: **nothing runs**. There are no Windows scheduled tasks for the project, no Claude crons, no background agents, no node or postgres processes. Taking it offline breaks nothing. (claude.ai cloud scheduled tasks were not checked from here.)

## 9. Standing rules for agents (the user's)

- Never write the live DB without the user's explicit "go". Backup → dry run → report → go → write → verify.
- Never delete folders or files (uploaded files especially). Git only inside the repo.
- State AI cost before any AI run; stay within the approved cap. Sonnet for reads.
- Short, factual reports. Bring any tile or figure change beyond what was decided back to the user.
- No real company names or figures in code, tests, commit messages or the public repo. No user email in files or requests.
- Never open, print or log `.env`. Never run a write that a classifier or agent was blocked from without the user's direct approval.
- Only an audited statement beats the latest MIS. Tax audit reports are never a source.

## 10. Known gotchas

- **Units:** MIS files mix ₹, ₹ hundreds, ₹ thousands, lakhs, ₹ mn and ₹ Cr, sometimes per row under a table heading. Money scale is decided by code (`moneyScale.ts`): the file's own unit words, kept only if the figures stay believable. A whole file 10×/100×/1000× off is a scale slip; a row 10,000× smaller is a misread.
- **Header-date drift:** a column header's month or year can be wrong or carried from an older template. Check the period against the file name, the data and the YTD.
- **YTD columns labelled as quarters**, and **H1 stored as Q2**: a "Q2" figure that equals H1 doubles the quarter. Judge the file on the whole period (the settle checks do).
- **Annual files' prior-year column** is the comparative and may be restated; the later year's restated comparative wins over the older audited file only if both are audited.
- **Tax audit reports (3CD) are never a source.**
- **Scanned PDFs:** some annual reports' statements are images. Reading them needs a vision model (AI cost); ask the company for a text PDF or Excel instead.
- Real figures must not reach the public repo: the snapshot script's list blocks the known ones; scan diffs anyway.
