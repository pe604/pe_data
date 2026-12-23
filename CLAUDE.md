# Niveshaay Deal Pipeline

Internal, login-only deal tracker for Niveshaay's PE team (SEBI Cat II AIF). It replaces the Excel deck tracker. Decks are confidential (NDA).

- **`SPEC.md` is the source of truth.** Where it disagrees with anything else, the spec wins. New features go into SPEC.md first.
- `reference/niveshaay-deal-pipeline-v1.3.html` is the working prototype. Match its look and behaviour unless SPEC.md says otherwise. Its CSS tokens, copy and helper logic (`normCo`, `lev`, `rankNames`, `sorted`, `buildMd`, `exportCols`) are the reference implementation to port.
- `BUILD_PROMPTS.md` is the phase plan (Prompts 1–8). Build one phase at a time and commit at the end of each.

## Stack

| Layer | Choice |
|---|---|
| App | Next.js (App Router), TypeScript `strict`, React Server Components for reads, server actions for mutations, route handlers for files/export/jobs |
| DB | PostgreSQL on AWS RDS (`DB_*` in `.env`) + Prisma (`prisma/schema.prisma`). Connection settings built in `src/lib/db-config.ts` (shared by the app, `prisma.config.ts` and scripts); TLS verified against `certs/rds-ap-south-1-bundle.pem`. No local database |
| Auth | **Login by emailed code** (SPEC §3.1): `@niveshaay.com` people get a 6-digit code from the firm's Microsoft 365 mailbox (SMTP, `MAIL_*`, `src/lib/mail.ts`); a session that ends after 10 days without use (each use moves the stored end; the cookie itself lives 400 days; only its SHA-256 stored in `Session`). `src/lib/auth/session.ts`: `currentUser()`, `requireRole()`, `systemUser()` (the shared "Team" user, for jobs and scripts, never on the list). People are added with `scripts/users.mts`; anyone else at the firm gets Events and Funding only on first sign-in; a removed person (`canLogin` false) stays out; codes in `src/lib/auth/otp.ts`. No mail settings = nobody can sign in (never open access). `noindex` header + `robots.txt` keep it out of search engines |
| Files | `StorageDriver` backed by an S3-compatible bucket (`AWS_S3_*`), every object AES-256-GCM encrypted client-side with `STORAGE_ENCRYPTION_KEY` (the bucket is publicly readable, so it must only ever hold ciphertext). No local file storage |
| AI | **OpenRouter** chat completions (fetch, no SDK), server-only, behind `AiProvider` (`src/lib/ai/provider.ts`). Models by tier in `src/lib/ai/models.ts` (SPEC §15.22): DeepSeek 4.1 Flash for sorting and tagging, Gemini 3 Flash for MIS PDFs and images (Haiku 5.5 as backup), Claude Sonnet 5.5 for deck summaries, numbers, the funding column and Ask; deck summaries can be overridden with `OPENROUTER_SUMMARY_MODEL`. The analyst read (SPEC §17.5, schema 2) makes no AI call: it is researched outside the dashboard and loaded as JSON. It carries no score: its **AI view** is a stage in words (Very high to Unsure, Medium split into high and low) with a reason line, shown beside the team's priority, hidden until a priority is set, never a sort, and never changing a priority a person set (a Very high read sets P1 only where no priority is set, §17.9). Every request sets `provider.data_collection = "deny"`. The PDF's text layer (`unpdf`) goes with the PDF; `src/lib/summary/verify.ts` checks every financial figure against it, with one corrective retry (`src/lib/ai/summarise.ts`) |
| Connector and Ask | SPEC §18. One read-only query layer, `src/lib/ask/tools.ts` (a registry of zod-checked tools, allow-listed fields, 40 KB per result, `{ note, data }` wrapper), with two front doors: the **Claude connector** `/api/mcp` (MCP over Streamable HTTP, stateless, `@modelcontextprotocol/server`, one shared `MCP_TOKEN` as `Authorization: Bearer`, acts as `connectorUser()` "Claude (connector)", one `ConnectorCall` row per call; `get_file`, connector only, gives a file's text in pages, never its bytes; `get_page_images`, connector only, draws up to 4 pages as JPEGs with poppler's `pdftoppm`) and **Ask** (`/api/ask`, streamed answers from `askModel` = `OPENROUTER_ASK_MODEL`, default `anthropic/claude-sonnet-5.5`, threads in `AskThread`/`AskLog`, monthly cap `ASK_MONTHLY_CAP_USD` counted from `AskLog`) |
| PPTX | LibreOffice headless converts PPTX → PDF (installed in the Docker image); slide-text extraction is the fallback when it's missing (e.g. Windows dev) |
| Excel / zip | `exceljs` / `archiver`, in route handlers |
| Validation | `zod` on every input |
| Styling | `src/app/globals.css`: the prototype's stylesheet ported as-is (SPEC §11 tokens as CSS variables, same class names), plus a small "additions" block at the end. Marine Drive deco world (SPEC §11): Hanken Grotesk + Jost (+ Source Serif 4 for reading text) via `next/font/local` from `src/app/fonts/` (OFL, never fetched from Google at build time); phone cards for the lists below 760px |
| Tests | Vitest (unit), Playwright (E2E) |
| Deploy | `Dockerfile` on Easypanel (from GitHub, container port 3000), or `docker-compose.prod.yml` (app only) |

Package manager: npm.

## Commands

```bash
npm install
npx prisma migrate deploy       # apply migrations to the configured DB (it holds real deals: never `migrate reset`)
npm run dev                     # http://localhost:3000, uses the RDS database
npm run lint                    # ESLint
npm run typecheck               # tsc --noEmit
npm test                        # Vitest unit tests
npm run test:e2e                # Playwright on :3100 (or this folder's E2E_PORT) against E2E_DATABASE_URL (a disposable *_test or *_test_<n> DB, wiped each run); never real data
npx tsx scripts/e2e-slot.mts <n>   # e2e slot n for another working folder: creates halo_test_<n>, prints its .env lines
npx tsx scripts/db-data.mts export|import <file.json>   # move rows between databases
npx tsx --conditions=react-server scripts/users.mts list|add <email> "<Name>" [admin|editor]|remove <email>   # sign-in allow list
npm run verify:export           # checks the Excel export formatting
```

**Local test database (E2E).** The RDS user can't create databases, so `E2E_DATABASE_URL` points to a local Postgres (`embedded-postgres`, no admin rights) in `%LOCALAPPDATA%\halo-e2e-pg`, outside the repo. Start it before `npm run test:e2e` and leave it running: `node "$env:LOCALAPPDATA\halo-e2e-pg\start.mjs"` (Ctrl+C stops it). On first run it creates the UTF8 cluster, a random password in `password.txt` and `halo_test`. `.env` needs `E2E_DB_SSL=disable` for it.

**Running e2e from several folders.** Each run wipes its database and uses its own app port, mail-catcher port and bucket folder, so two folders (Claude, Claude Code, Antigravity) running e2e at once need different ones. Slot 0 is the default: a folder with none of the settings below uses `halo_test`, port 3100, mail port 2526 and bucket folder `e2e-tests`, as before. For a second folder, with the local test Postgres running, run `npx tsx scripts/e2e-slot.mts 1` (then 2, 3 … for more) and paste the four lines it prints (`E2E_DATABASE_URL` for `halo_test_1`, `E2E_PORT=3200`, `E2E_MAIL_PORT=2626`, `E2E_STORAGE_NAMESPACE=e2e-tests-1`) into that folder's `.env`. A run locks its database and ports (files in the OS temp folder, `halo-e2e-locks`); a second run on the same slot stops at once and names who holds it. A lock left by a process that has gone is cleared by the next run. The database must be named `*_test` or `*_test_<n>` and the bucket folder must start with `e2e-tests`; anything else is refused. Unit tests (`npm test`) need none of this.

On this Windows machine Node and Git are portable installs in `%LOCALAPPDATA%\Programs\nodejs` and `...\mingit\cmd`; prefix shell commands with `$env:Path="$env:LOCALAPPDATA\Programs\nodejs;$env:LOCALAPPDATA\Programs\mingit\cmd;$env:Path"` if they aren't found.

**Prisma 7:** generator `prisma-client` outputs to `src/generated/prisma` (git-ignored, regenerated on `npm install`); the DB URL lives in `prisma.config.ts`; the client uses the `@prisma/adapter-pg` driver adapter (`src/lib/db.ts`).

**Next 16:** read `node_modules/next/dist/docs/` before using unfamiliar APIs (see `AGENTS.md`). Middleware is now `proxy.ts`: `src/proxy.ts` sets the nonce-based CSP for pages; route `params`/`searchParams` are Promises.

## Folder structure

```
.
├── CLAUDE.md  SPEC.md  BUILD_PROMPTS.md  README.md
├── reference/                      # v1.3 prototype (read only)
├── thesis/                         # git-ignored, confidential: thesis-seed.json (SPEC §17.1), reads-v2/ (analyst reads, schema 2, §17.11; reads/ holds the withdrawn scored ones), READ_BRIEF.md; never commit
├── prisma/                         # schema.prisma, migrations/, seed.ts  (+ prisma.config.ts at root)
├── certs/                          # public AWS RDS CA bundle (DB_SSL=verify-full)
├── scripts/                        # db-data.mts (export/import rows), check-storage.mts, verify-export.mjs, try-summary.mts,
│                                   # thesis-import.mts, theme-backfill.mts, read-import.mts (SPEC §17); banker-linkedin.mts, banker-read.mts, banker-add.mts (bankers, §15.23)
├── src/
│   ├── instrumentation.ts          # starts the summary job worker
│   ├── app/
│   │   ├── layout.tsx  page.tsx    # the single dashboard page (server loads everything)
│   │   ├── globals.css             # prototype CSS
│   │   └── api/
│   │       ├── auth/[...nextauth]/
│   │       ├── files/              # POST upload (staged or attached); [id] GET view/download
│   │       ├── companies/[id]/download-all/  # zip grouped Deck/ Model/ Other/
│   │       ├── reads/              # POST analyst reads (SPEC §17.11): same origin, JSON, 512 KB
│   │       ├── mcp/                # the Claude connector (SPEC §18.4): token-gated MCP endpoint
│   │       ├── ask/                # POST Ask (SPEC §18.5): streamed answer
│   │       └── export/             # Excel
│   ├── actions/                    # server actions: companies.ts, files.ts (files + summaries), misc.ts (comments, team, sectors), portfolio.ts (rounds, contacts), tracker.ts (quarterly tracker, meetings), mis.ts (MIS reader), thesis.ts, read.ts (SPEC §17)
│   ├── components/
│   │   ├── Dashboard.tsx store.tsx # client state, optimistic mutate() with rollback, URL sync
│   │   ├── shell/ bars/ toolbar/ table/ cells/ drawer/ add/ ui/
│   │   ├── thesis/                 # Thesis tab (How the AI view works, Second look) and theme pages (SPEC §17.3–17.4); drawer/ReadTab.tsx is the Read tab
│   │   ├── read/                   # AiView.tsx: the stage chip and the AI view cell (table, cards, theme pages)
│   │   ├── bankers/                # Pipeline → Bankers: list, firm and person pages, Via links, To confirm (SPEC §15.23); decks read for bankers without AI in lib/domain/bankerRead.ts + lib/server/bankerIntake.ts
│   │   ├── ask/                    # the Ask panel (SPEC §18.5): threads, streamed answer, Looked at
│   ├── generated/prisma/           # Prisma client (generated, git-ignored)
│   └── lib/
│       ├── auth/session.ts otp.ts  # currentUser(), requireRole(), systemUser(); sign-in codes (SPEC §3.1)
│       ├── db.ts  env.ts           # Prisma client; zod-validated env (the only reader of process.env)
│       ├── db-config.ts            # DB_* → connection URL + SSL/CA + schema (pure; also used by prisma.config.ts)
│       ├── storage/                # StorageDriver (S3 + encryption), crypto.ts, tmp.ts (OS temp dir for LibreOffice only)
│       ├── ask/                    # the query layer (tools.ts, SPEC §18.2) and Ask's loop (answer.ts)
│       ├── ai/                     # AiProvider (OpenRouter), prompt, JSON schema, deck prep (PDF/PPTX), DB-backed job worker
│       ├── summary/                # JSON → markdown builder, markdown → safe HTML renderer
│       ├── whatsapp/               # Evolution API client + intake poller (SPEC §14); idle reminders, assignment and team-head messages (§15.7–15.9)
│       ├── news/                   # portfolio news agent (§15.10): Google News + LinkedIn via Apify, AI filter (ai/news.ts), WhatsApp alerts; pure helpers in domain/news.ts
│       ├── events/                 # events tracker (§15.14): starting list, weekly scan (Google News, LinkedIn via Apify, listing sites; keyword check before AI); pure helpers in domain/events.ts and domain/eventListings.ts
│       ├── funding/                # funding tab (§15.16): news read twice a day, deals merged, Sonnet column and weekly note (v3, §15.16.3), WhatsApp (India only); us.ts (US news + SEC Form D, SEC_USER_AGENT), taxonomy.ts (sectors and sub-sectors in the DB, monthly review, §15.16.1); pure helpers in domain/funding.ts and domain/fundingTaxonomy.ts
│       ├── domain/                 # pure, client-safe: constants, dates, names, view (filter/sort/URL), onedrive, types, thesis.ts and read.ts (SPEC §17)
│       ├── server/                 # row loading/serialising, audit(), action wrapper, upload sniffing, HTTP errors; read.ts (loadRead, SPEC §17.11), summary.ts (load_summary, SPEC §9.8)
│       └── excel/                  # export workbook builder
├── tests/  unit/ e2e/ fixtures/    # fixtures are non-confidential only
├── Dockerfile  docker-compose.prod.yml
└── .env.example
```

## Coding rules

**Security (non-negotiable)**
- Every route handler and server action starts with `requireRole(...)` and parses its input with a zod schema. UI hiding is not enforcement. Roles are Admin and Editor; there is no Viewer role. Admin-only: adding sectors. Permanent delete is open to Editors (logged in `DeletionLog`). The only actions without `requireRole()` are the sign-in ones in `src/actions/login.ts` (zod-checked, rate-limited). Scripts and background jobs act as `systemUser()`, never `currentUser()` (there is no cookie outside a request). Never log an email address or a sign-in code. E2E sends codes to a local mail catcher (`tests/e2e/mail-sink.ts`), never a real mailbox.
- `StorageDriver` (`src/lib/storage`) is the only code that stores or reads files, and the only `fs` use (a temp dir for LibreOffice). Never upload unencrypted bytes, never link to bucket URLs; serve files only via the authorised routes.
- Uploads: check extension, sniff MIME from bytes, enforce `MAX_UPLOAD_MB`, store under a random key. Serve only through the authorised file routes with `Content-Disposition`.
- OneDrive URLs: only `http:`/`https:`, validated on write and again before rendering. Never render a `javascript:` URL.
- Never log deck text, prompts or AI output. Log ids and error codes only.
- The connector token is a secret: environment only, never logged, never in a URL.
- File text leaves only through the connector's `get_file`, and page images only through its `get_page_images` (SPEC §18.3): never give either to Ask, never log or store them.
- Reads carry deck figures: never log one, never use a real one as a fixture.
- No number from a read appears anywhere in the app. Scores were withdrawn on 2026-11-28: a schema 1 read is refused on load, and a stored one is shown without its scores (`shownRead`). A read never changes a priority a person set; its one write to `Company.priority` is §17.9's rule (a Very high read loaded for an unprioritised Pipeline company sets P1, via `autoPriority`).
- Read env only through `src/lib/env.ts`. Never print, log or commit `.env`.
- AI calls are server-only (`import "server-only"`). Paid OpenRouter key, `data_collection: "deny"`, never `:free` models. A script run stops at `AI_RUN_CAP_USD` (US$2 unless set, SPEC §15.21): before a bulk run, say its likely cost, then raise the cap for that run only. Try the prompt on a local deck with `npx tsx --conditions=react-server scripts/try-summary.mts <deck>`.
- Rendered markdown (summaries) goes through a renderer with raw HTML disabled.
- Claude connector write tools (SPEC §18.4.2) are owner-only (`MCP_WRITE_OWNERS`), checked on the server against the signed-in person's own user row; never trust what the client says about who it is. Every other caller stays read only.
- No company names or figures in PR descriptions or commit messages (the repo is public). Use made-up names in tests and fixtures.

**Data**
- No live database write without a dry run first and the owner's approval of what it would change.
- Every field change, status change, file upload/remove and summary generate/edit writes an `AuditLog` row in the same transaction (`audit()` in `src/lib/server/company.ts`).
- Server actions return `ActionResult` via `run()` (`src/lib/server/action.ts`); throw `UserError` for messages the user should see. The client applies changes through `store.mutate()` so failures roll back with a toast.
- "Today" and day counts use the Asia/Kolkata calendar date, not the server's timezone. Date maths lives in `src/lib/domain/dates.ts` and is unit-tested.
- Days = today − dateReceived, frozen at exitAt for Rejected/Invested, "–" when no date.
- Auto stage rule (SPEC §7.5) is applied server-side whenever PE/Research changes.

**TypeScript**
- `strict: true`, no `any`, no non-null `!` without a comment saying why.
- Share types from Prisma and zod (`z.infer`); don't hand-write duplicates.
- Pure domain logic in `src/lib/domain` with no React or Prisma imports, so it can be unit-tested.

**UI**
- Sentence case everywhere. No em dashes in UI copy (use a comma, colon or en dash in ranges like "FY24–26").
- Colours only via the CSS variables from SPEC §11. Light and dark via `prefers-color-scheme`.
- Tabular numerals for figures. 16px gutters on phones. Respect `prefers-reduced-motion`. Visible keyboard focus.
- Optimistic updates with rollback and a toast on failure.
- Copy for messages and empty states: reuse the prototype's wording where it exists.

**Process**
- One phase per prompt, commit at the end of each phase. Don't start the next phase unasked.
- If the spec is ambiguous, check the prototype. If still unclear, ask rather than guess.
- Before npm run test:e2e, use this folder's own e2e slot (its own test database and ports, see 'Running e2e from several folders'). If the run says another one holds the lock, wait for it; never delete the lock by hand while that process is alive.
