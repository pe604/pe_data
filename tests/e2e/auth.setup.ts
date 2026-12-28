import { expect, test as setup } from "@playwright/test";
import { execSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { Client } from "pg";
import { E2E_DB, E2E_DB_ENV, SLOT } from "../../playwright.config";
import { dbConfig, pgSsl } from "../../src/lib/db-config";
import { weekOf } from "../../src/lib/domain/funding";
import { isOtherSub, otherSub, SEED_TAXONOMY } from "../../src/lib/domain/fundingTaxonomy";
import { madeUpRead, madeUpReadV1, type Stage } from "./madeUpRead";
import { testDbName } from "./slot";

// Fresh test database for every run: migrate, wipe, and add the fixtures the tests use.
async function resetTestDb() {
  // Only a *_test or *_test_<n> database, never the real one (tests/e2e/slot.ts).
  testDbName(E2E_DB, { host: process.env.DB_HOST, name: process.env.DB_NAME });

  execSync("npx prisma migrate deploy", { env: { ...process.env, ...E2E_DB_ENV }, stdio: "ignore" });

  const cfg = dbConfig(E2E_DB_ENV);
  const db = new Client({ connectionString: cfg.url, ssl: pgSsl(cfg) });
  await db.connect();
  // Production (RDS) is UTF8; a WIN1252/LATIN1 test DB can't store "₹" and fails in misleading ways.
  const enc = (await db.query("select pg_encoding_to_char(encoding) e from pg_database where datname = current_database()")).rows[0].e;
  if (enc !== "UTF8") {
    await db.end();
    throw new Error(`The E2E database must be UTF8 (it is ${enc}). Create it with: CREATE DATABASE x_test ENCODING 'UTF8' TEMPLATE template0`);
  }
  const tables = (await db.query(`select tablename from pg_tables where schemaname = 'public' and tablename <> '_prisma_migrations'`)).rows
    .map((r) => `"${r.tablename}"`)
    .join(", ");
  await db.query(`truncate ${tables} cascade`);
  const sectors = ["Defence, Aerospace & Drones", "Agri & Food", "Consumer", "Energy Transition", "Technology & SaaS", "Other"];
  for (const s of sectors) await db.query(`insert into "Sector"(id, name, "sortOrder") values (gen_random_uuid()::text, $1, $2)`, [s, s === "Other" ? 1000 : 0]);
  const team = [["Keyur", 0], ["Arjun", 1], ["Arvind Sir", 2]] as const;
  for (const [n, rank] of team) await db.query(`insert into "TeamMember"(id, name, "nameKey", "peRank", "inPe") values (gen_random_uuid()::text, $1, lower($1), $2, true)`, [n, rank]);
  await db.query(`insert into "TeamMember"(id, name, "nameKey", "inResearch") values (gen_random_uuid()::text, 'Riya', 'riya', true)`);
  const user = (await db.query(`insert into "User"(id, name, email, role) values ('e2e-seed', 'Seed', 'seed@e2e.invalid', 'EDITOR') returning id`)).rows[0].id;
  const power = (await db.query(`select id from "Sector" where name = 'Energy Transition'`)).rows[0].id;
  // Fixtures referenced by the tests: a pipeline company to search for, an investment to duplicate.
  await db.query(
    `insert into "Company"(id, name, "sectorId", stage, priority, status, "dateReceived", "createdById", "updatedAt")
     values ('e2e-voltaris', 'Voltaris Grid Systems', $1, 'INTERNAL_DISCUSSION', 1, 'PIPELINE', current_date - 42, $2, now()),
            ('e2e-mokobara', 'Mokobara', null, 'NOT_ASSIGNED', null, 'INVESTED', null, $2, now()),
            ('e2e-kestrel', 'Kestrel Foods', null, 'INTERNAL_DISCUSSION', 2, 'PIPELINE', current_date - 10, $2, now())`,
    [power, user],
  );
  await db.query(`update "Company" set "directInvested" = true where id = 'e2e-mokobara'`);
  // Rounds (SPEC §15.1): a made-up portfolio company with a round entered before types existed (type not confirmed).
  await db.query(
    `insert into "Company"(id, name, status, stage, "directInvested", "createdById", "updatedAt")
     values ('e2e-orrin', 'Orrin Looms', 'INVESTED', 'NOT_ASSIGNED', true, $1, now())`,
    [user],
  );
  await db.query(
    `insert into "InvestmentRound"(id, "companyId", date, round, fund, amount, "preMoney", "createdById")
     values ('e2e-orrin-r1', 'e2e-orrin', '2023-08-01', 'Seed', 'Hedgehogs', 3, 27, $1)`,
    [user],
  );
  // A news item with a short link code (SPEC §15.10), pointing at a local page so the redirect can be followed offline.
  await db.query(
    `insert into "NewsItem"(id, "companyId", source, url, title, verdict, code) values ('e2e-news', 'e2e-mokobara', 'NEWS', $1, 'Test', 'MATERIAL', 'E2eTst1')`,
    [`http://127.0.0.1:${SLOT.port}/robots.txt`],
  );
  // Funding tab (SPEC §15.16): made-up rounds last month, one by a company in our pipeline, and a written column.
  const last = new Date();
  last.setUTCDate(1);
  last.setUTCMonth(last.getUTCMonth() - 1);
  const month = last.toISOString().slice(0, 7);
  const deals: [string, string, number | null, string, string, string, string][] = [
    ["Zentrix Robotics", "zentrixrobotics", 40, "Series B", "GROWTH", "Deep tech and space", "Fund Alpha"],
    ["Kiran Foods", "kiranfoods", 12, "Series A", "EARLY", "Consumer", "Fund Beta"],
    ["Voltaris Grid Systems", "voltarisgridsystems", 8, "Series A", "EARLY", "Energy transition", "Fund Alpha"],
    ["Hush Labs", "hush", null, "Seed", "SEED", "Consumer", ""],
  ];
  for (const [i, [company, key, amt, round, stage, sector, lead]] of deals.entries()) {
    await db.query(
      `insert into "FundingDeal"(id, company, key, "amountUsdM", round, stage, kind, sector, lead, investors, date, sources, "updatedAt")
       values ($1, $2, $3, $4, $5, $6, 'EQUITY', $7, $8, '{}', $9::date, $10, now())`,
      [`e2e-fd-${i}`, company, key, amt, round, stage, sector, lead || null, `${month}-1${i}`, JSON.stringify([{ outlet: "Inc42", url: "https://example.com/" + key }])],
    );
  }
  const column = {
    headline: "Robots lead a quiet month",
    standfirst: "Fewer rounds, but [[Zentrix Robotics]] raised the largest.",
    body: ["[[Zentrix Robotics]] raised $40M.", "[[Kiran Foods]] raised $12M."],
    takeaways: ["Watch robotics.", "Consumer is cheap.", "Energy is quiet."],
    watch: ["More robots.", "Fewer seeds."],
    sectors: [{ name: "Consumer", headline: "Food leads consumer", text: "[[Kiran Foods]] took $12M." }],
  };
  await db.query(`insert into "FundingNote"(period, kind, data, model, unchecked) values ($1, 'MONTH', $2, 'anthropic/claude-opus-5.5', '{}')`, [month, JSON.stringify(column)]);
  // Letters v3 (SPEC §15.16.3), made up: a round held out of the figures, and a stored v3 weekly note.
  await db.query(
    `insert into "FundingDeal"(id, company, key, "amountUsdM", round, stage, kind, sector, lead, investors, date, sources, held, "updatedAt")
     values ('e2e-fd-held', 'Orbix Fabrication', 'orbixfabrication', 900, 'Seed', 'SEED', 'EQUITY', 'Other', 'Fund Beta', '{}', $1::date, $2, 'Size does not fit the round: $900M for a Seed', now())`,
    // Two months back, so clearing it ("Looks right") never changes the figures other tests check on last month.
    [`${(() => { const d = new Date(last); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); })()}-12`, JSON.stringify([{ outlet: "Inc42", url: "https://example.com/orbix" }])],
  );
  // An ordinary round in that month too: a month whose only round is held shows as empty.
  await db.query(
    `insert into "FundingDeal"(id, company, key, "amountUsdM", round, stage, kind, sector, lead, investors, date, sources, "updatedAt")
     values ('e2e-fd-plain', 'Tessaro Mills', 'tessaromills', 2, 'Seed', 'SEED', 'EQUITY', 'Other', 'Fund Beta', '{}', $1::date, $2, now())`,
    [`${(() => { const d = new Date(last); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); })()}-13`, JSON.stringify([{ outlet: "Inc42", url: "https://example.com/tessaro" }])],
  );
  // Prompt 19.1, made up: two pairs of near-identical names in one week, three months back (away from the held round's
  // month): one pair is merged in the test, the other marked "Not the same".
  {
    const d3 = (() => { const d = new Date(last); d.setUTCMonth(d.getUTCMonth() - 2); return d.toISOString().slice(0, 7); })();
    const twin = (id: string, company: string, amount: number) =>
      db.query(
        `insert into "FundingDeal"(id, company, key, "amountUsdM", round, stage, kind, sector, lead, investors, date, sources, "updatedAt")
         values ($1, $2, $3, $4, 'Seed', 'SEED', 'EQUITY', 'Other', 'Fund Beta', '{}', $5::date, $6, now())`,
        [id, company, company.toLowerCase().replace(/[^a-z0-9]/g, ""), amount, `${d3}-10`, JSON.stringify([{ outlet: "Inc42", url: `https://example.com/${id}` }])],
      );
    await twin("e2e-tw-a1", "Velorant Gears", 3);
    await twin("e2e-tw-a2", "Velorant Gear", 3);
    await twin("e2e-tw-b1", "Quillary Foods", 1);
    await twin("e2e-tw-b2", "Quillara Foods", 2);
  }
  // Last week: the tab's week picker offers recent weeks only.
  const week = weekOf(new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10));
  const row = (id: string, company: string, amount: string) => ({ id, company, what: "", round: "Series B", amount, lead: "Fund Alpha", sector: "Deep tech and semiconductors", slug: "dt", icon: "microchip", domain: null, kind: "EQUITY", url: "https://example.com/" + id, date: `${month}-11`, flag: null });
  const v3 = {
    v: 3, kind: "WEEK", period: week, label: "Week 1, a made-up week", footer: "weekly funding note, week 1", shared: false,
    headline: "Robots take the week, and [[Zentrix Robotics]] leads", standfirst: "An ordinary week by size.",
    tiles: [{ icon: "flag", label: "India equity", value: "$60M", note: "3 rounds; median $12M" }],
    argument: ["[[Zentrix Robotics]] raised the most."], forUs: [{ label: "Pipeline", text: "Look at robotics decks." }],
    picks: [{ row: row("e2e-fd-0", "Zentrix Robotics", "$40M"), price: "Valuation not disclosed", previous: { text: "none on record", source: "none" }, why: "The largest round." }],
    passed: [], pipeline: [], signals: [], cheques: [], trend: [], avg4: null, trendLabel: "Equity in rounds of $10M or more", dots: [], median: 12, dotsTitle: "Round sizes",
    bars: [{ name: "Deep tech and semiconductors", slug: "dt", icon: "microchip", count: 1, amount: 40, share: 67 }],
    sectors: [], everythingElse: null, themes: [], us: null, indiaTrend6: null,
    held: [{ company: "Orbix Fabrication", amount: "$900M", region: "India", reason: "Size does not fit the round: $900M for a Seed" }],
    checks: [], watch: ["More robots."], appendix: "Appendix: A, B, C, D.", unchecked: [], writer: "anthropic/claude-sonnet-5.5", writtenAt: "2026-12-22",
    links: { "Zentrix Robotics": "https://example.com/zentrixrobotics" },
  };
  await db.query(`insert into "FundingNote"(period, kind, data, model, unchecked) values ($1, 'WEEK', $2, 'anthropic/claude-sonnet-5.5', '{}')`, [week, JSON.stringify({ v: 3, view: v3, template: {}, figures: {} })]);
  // One round in that week, so the tab shows the week (a week with no rounds shows its empty state).
  await db.query(
    `insert into "FundingDeal"(id, company, key, "amountUsdM", round, stage, kind, sector, lead, investors, date, sources, "updatedAt")
     values ('e2e-fd-lastweek', 'Quillon Works', 'quillonworks', 3, 'Seed', 'SEED', 'EQUITY', 'Other', 'Fund Beta', '{}', $1::date, $2, now())`,
    [new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10), JSON.stringify([{ outlet: "Inc42", url: "https://example.com/quillon" }])],
  );
  // Funding v2 (SPEC §15.16.1), made up: the seed sectors and sub-sectors (the wipe above removes the app's own),
  // sub-sectors on the India rounds, US rounds over four months for the radar, a Form D filing and this month's changes.
  for (const [i, s] of SEED_TAXONOMY.entries()) {
    const sid = `e2e-fs-${s.slug}`;
    await db.query(`insert into "FundingSector"(id, name, slug, icon, "order", locked) values ($1, $2, $3, $4, $5, $6)`, [sid, s.name, s.slug, s.icon, s.name === "Other" ? 1000 : i, s.name === "Other"]);
    for (const [j, sub] of [...s.subs, otherSub(s.name)].entries()) {
      await db.query(`insert into "FundingSubSector"(id, name, "sectorId", status, locked, "firstSeen", "createdBy") values ($1, $2, $3, 'ACTIVE', $4, '2026-01-01', 'SEED')`, [`${sid}-${j}`, sub, sid, isOtherSub(sub)]);
    }
  }
  const monthsBack = (n: number) => {
    const d = new Date(last);
    d.setUTCMonth(d.getUTCMonth() - n);
    return d.toISOString().slice(0, 7);
  };
  await db.query(`insert into "FundingSubSector"(id, name, "sectorId", status, locked, "firstSeen", "createdBy") values ('e2e-fs-new', 'Solid-state batteries', 'e2e-fs-en', 'NEW', false, $1::date, 'REVIEW')`, [`${month}-01`]);
  for (const [id, sub] of [["e2e-fd-0", "Robotics and physical AI"], ["e2e-fd-1", "Food, beverage and nutrition"], ["e2e-fd-2", "Grid and T&D equipment"], ["e2e-fd-3", "Beauty and personal care"]]) {
    await db.query(`update "FundingDeal" set "subSector" = $2 where id = $1`, [id, sub]);
  }
  // Briefs from the articles (SPEC §15.16, 2026-12-13), made up: one round with a brief, one secondary sale left out.
  const brief = { money: "new", sources: [{ outlet: "Inc42", url: "https://example.com/zentrix-article" }], business: "Builds warehouse robots for retailers", traction: "Revenue doubled to Rs 80 crore in FY26", useOfFunds: "Two new plants and a US sales team" };
  await db.query(`update "FundingDeal" set brief = $2 where id = $1`, ["e2e-fd-0", JSON.stringify(brief)]);
  await db.query(
    `insert into "FundingDeal"(id, company, key, "amountUsdM", round, stage, kind, sector, "subSector", lead, investors, date, sources, hidden, brief, "updatedAt")
     values ('e2e-fd-sec', 'Pellucid Care', 'pellucidcare', 30, 'Undisclosed round', 'OTHER', 'EQUITY', 'Consumer', 'Food, beverage and nutrition', 'Fund Gamma', '{}', $1::date, $2, true, $3, now())`,
    [`${month}-15`, JSON.stringify([{ outlet: "Entrackr", url: "https://example.com/pellucid" }]), JSON.stringify({ money: "secondary", sources: [{ outlet: "Entrackr", url: "https://example.com/pellucid" }], other: "Fund Gamma bought shares from early backers" })],
  );
  type Us = [string, number | null, string, string, string, string, string | null, string | null, string, string, number];
  const us: Us[] = [
    // company, $M, round, stage, sector, sub-sector, India pull, India note, HQ, lead, months back
    ["Ampvale Energy", 60, "Series B", "GROWTH", "Energy and power", "Batteries and storage", "HIGH", "Cell plants need parts Indian suppliers already make", "Austin, TX", "Fund Gamma", 0],
    ["Cobaltine", 25, "Series A", "EARLY", "Energy and power", "Batteries and storage", "MEDIUM", "Chemistry needs nickel supply India lacks today", "Reno, NV", "Fund Delta", 0],
    ["Gridnest", 18, "Series A", "EARLY", "Energy and power", "Batteries and storage", "HIGH", "Home storage fits rooftop solar growth in India", "Denver, CO", "Fund Gamma", 0],
    ["Voltstack", null, "Seed", "SEED", "Energy and power", "Batteries and storage", "LOW", "Needs US utility contracts to work", "Boise, ID", "Fund Epsilon", 0],
    ["Solidcell Labs", 30, "Series A", "EARLY", "Energy and power", "Solid-state batteries", "MEDIUM", "Early science, a licensing angle for Indian cell makers", "Boston, MA", "Fund Zeta", 0],
    ["Copilotly", 45, "Series B", "GROWTH", "AI and enterprise software", "AI agents and copilots", "HIGH", "Agents for back offices, a large Indian services market", "San Francisco, CA", "Fund Eta", 0],
    ["Ledgerbee", 12, "Seed", "SEED", "Fintech", "Payments", "LOW", "Built on US card networks", "New York, NY", "Fund Theta", 0],
    ["Ampvale Energy", 20, "Series A", "EARLY", "Energy and power", "Batteries and storage", null, null, "Austin, TX", "Fund Gamma", 1],
    ["Drydock Power", 15, "Seed", "SEED", "Energy and power", "Batteries and storage", null, null, "Tulsa, OK", "Fund Delta", 2],
    ...[1, 2, 3].flatMap((m) => [0, 1, 2].map((k): Us => [`Paystream ${m}${k}`, 10, "Series A", "EARLY", "Fintech", "Payments", null, null, "Miami, FL", `Fund P${k}`, m])),
  ];
  for (const [i, [company, amt, round, stage, sector, sub, pull, note, hq, lead, back]] of us.entries()) {
    await db.query(
      `insert into "FundingDeal"(id, company, key, "amountUsdM", round, stage, kind, sector, "subSector", region, "indiaPull", "indiaNote", hq, origin, lead, investors, date, sources, "updatedAt")
       values ($1, $2, $3, $4, $5, $6, 'EQUITY', $7, $8, 'US', $9, $10, $11, 'NEWS', $12, '{}', $13::date, $14, now())`,
      [`e2e-us-${i}`, company, company.toLowerCase().replace(/[^a-z0-9]/g, ""), amt, round, stage, sector, sub, pull, note, hq, lead, `${monthsBack(back)}-${back === 3 ? "01" : String(5 + (i % 20)).padStart(2, "0")}`, JSON.stringify([{ outlet: "TechCrunch", url: `https://example.com/us/${i}` }])],
    );
  }
  await db.query(
    `insert into "FundingDeal"(id, company, key, "amountUsdM", round, stage, kind, sector, region, hq, origin, "secAccession", investors, date, sources, "updatedAt")
     values ('e2e-us-formd', 'Brightloop Health', 'brightloophealth', 7.5, 'Filed, not announced', 'OTHER', 'EQUITY', 'Healthcare and life sciences', 'US', 'Boston, MA', 'FORM_D', '0009999999-26-000001', '{}', $1::date, $2, now())`,
    [`${month}-18`, JSON.stringify([{ outlet: "SEC Form D", url: "https://www.sec.gov/" }])],
  );
  const thisMonth = new Date().toISOString().slice(0, 7);
  await db.query(
    `insert into "FundingTaxonomyChange"(id, month, kind, "from", "to", "roundsMoved", reason, "appliedAt") values
       ('e2e-chg-add', $1, 'ADD', '{"Other in energy and power"}', '{"Solid-state batteries"}', 5, '5 rounds in 60 days sat in Other in energy and power.', now()),
       ('e2e-chg-prop', $1, 'SECTOR_PROPOSAL', '{"SPLIT","AI and enterprise software"}', '{}', 0, 'AI and enterprise software was over 30% of rounds for 3 months.', null)`,
    [thisMonth],
  );
  // Thesis (SPEC §17): a made-up version, never the real seed. Voltaris and Mokobara sit in the grid theme.
  await db.query(`insert into "ThesisVersion"(version, label, note) values (1, '1.0', 'Test thesis')`);
  const theme = (name: string, status: string, d: Record<string, unknown> = {}) => ({
    name, status, priority: false, crossSector: false, latestEvidence: "Jan 2026", basis: "Test basis.", exceptions: null,
    sectors: [], fundingSectors: [], eventSectors: [], keywords: [], ...d,
  });
  const thesis: [string, string, unknown][] = [
    ["THEME", "T01", theme("Grid equipment test", "CORE", { priority: true, fundingSectors: ["Energy transition"], eventSectors: ["Renewables"], keywords: ["grid"] })],
    ["THEME", "T02", theme("Snacks test", "CAUTIONARY", { fundingSectors: ["Consumer"] })],
    ["THEME", "T03", theme("Cross-sector test", "NO_VIEW", { crossSector: true })],
    ["PRINCIPLE", "PR01", { text: "Test principle about proof over claims." }],
    ["PRINCIPLE", "PR02", { text: "Test principle about margins." }],
    ["PARAMETER", "F1", { name: "Proof", question: "Is there proof?", group: "FIT", source: "DECK", weight: 1 }],
    ["ANCHOR", "F1:5:1", { param: "F1", score: 5, label: "Example Co", shows: "named buyers" }],
    ["PARAMETER", "F2", { name: "Own plant", question: "Does it make the product?", group: "FIT", source: "DECK", weight: 1 }],
    ["PARAMETER", "F3", { name: "Demand", question: "What drives demand?", group: "FIT", source: "DECK", weight: 1 }],
    ["PARAMETER", "F4", { name: "Theme status", question: "Which theme?", group: "FIT", source: "LOOKUP", weight: 1 }],
    ["PARAMETER", "P1", { name: "Team depth", question: "Who has joined?", group: "PROMISE", source: "DECK", weight: 1 }],
    ["PARAMETER", "P4", { name: "Founder execution", question: "Did they do what they said?", group: "PROMISE", source: "MEETING", weight: 1 }],
    ["FLAG", "FL01", { name: "Price ask", fact: "The ask and its multiple", why: "Context", how: "CODE" }],
    ["FLAG", "FL02", { name: "Stage", fact: "Pre-revenue, early or growth", why: "Context", how: "CODE" }],
    ["HIGHLIGHT", "H01", { name: "Sweet spot", firesWhen: "Qualified and small", shownAs: "Sweet spot (claimed)" }],
  ];
  for (const [kind, code, data] of thesis) {
    await db.query(`insert into "ThesisRow"(id, kind, code, data, evidence, decision, "fromVersion") values (gen_random_uuid()::text, $1, $2, $3, 'Test note, Jan 2026', null, 1)`, [kind, code, JSON.stringify(data)]);
  }
  await db.query(`update "Company" set "themeCode" = 'T01' where id in ('e2e-voltaris', 'e2e-mokobara')`);
  // Analyst reads (SPEC §17.5, §17.7), made up. Voltaris (P1): AI view High, medium confidence, sweet spot supported,
  // with an earlier read in the earlier format (scored, schema 1) in its history.
  const addRead = async (id: string, companyId: string, body: { schema: number; view?: { stage: string; reason: string } }, loadedAgo = "0 days") => {
    await db.query(
      `insert into "AnalystRead"(id, "companyId", "thesisVersion", overall, stage, reason, confidence, body, hash, "readAt", author, "loadedById", "loadedAt")
       values ($1, $2, 1, $3, $4, $5, 'MEDIUM', $6, $7, current_date, 'Test reader', $8, (now() at time zone 'utc') - $9::interval)`,
      [id, companyId, body.view ? null : 7, body.view?.stage ?? null, body.view?.reason ?? null, JSON.stringify(body), `hash-${id}`, user, loadedAgo],
    );
  };
  await addRead("e2e-read-v1", "e2e-voltaris", madeUpReadV1("Voltaris Grid Systems"), "3 days");
  await addRead("e2e-read", "e2e-voltaris", madeUpRead("Voltaris Grid Systems", { stage: "HIGH" }));
  await db.query(`update "Company" set "activeReadId" = 'e2e-read' where id = 'e2e-voltaris'`);
  // One pipeline company per stage (no theme, no deck), for the AI view column, the filter and the Second look list:
  // Aster P5 Very high (listed: higher than the team), Cobalt P3 Medium, Dune P1 Low (below the team: not listed),
  // Ember P2 On hold (listed), Fjord P4 Unsure (listed), Garnet High with no priority (listed: high, priority not set).
  const stages: [string, string, number | null, Stage][] = [
    ["e2e-aster", "Aster Ceramics", 5, "VERY_HIGH"],
    ["e2e-cobalt", "Cobalt Couriers", 3, "MEDIUM"],
    ["e2e-dune", "Dune Textiles", 1, "LOW"],
    ["e2e-ember", "Ember Robotics", 2, "ON_HOLD"],
    ["e2e-fjord", "Fjord Foods", 4, "UNSURE"],
    ["e2e-garnet", "Garnet Labs", null, "HIGH"],
  ];
  for (const [i, [id, name, priority, stage]] of stages.entries()) {
    await db.query(
      `insert into "Company"(id, name, stage, priority, status, "dateReceived", "createdById", "updatedAt") values ($1, $2, 'CALL_PENDING', $3, 'PIPELINE', current_date - $4::int, $5, now())`,
      [id, name, priority, 20 + i, user],
    );
    await addRead(`${id}-read`, id, madeUpRead(name, { stage, theme: null, reason: `${name}: a made-up line for the ${stage.toLowerCase().replace("_", " ")} view.` }));
    await db.query(`update "Company" set "activeReadId" = $1 where id = $2`, [`${id}-read`, id]);
  }
  // Company numbers v2 (SPEC §15.17), made up: Mokobara's monthly P&L for FY27 H1 with a revenue split, a debt
  // balance, and one open data issue on EBITDA in September.
  const months = ["2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09"];
  const figLines: [string, string, string, string, string | null, number[]][] = [
    ["e2e-l-rev", "P&L", "Revenue from operations", "FLOW", "REV_OPS", [10, 10, 10, 12, 12, 12]],
    ["e2e-l-goods", "P&L – Revenue from operations", "Sale of goods", "FLOW", null, [7, 7, 7, 8, 8, 8]],
    ["e2e-l-svc", "P&L – Revenue from operations", "Sale of services", "FLOW", null, [3, 3, 3, 4, 4, 4]],
    ["e2e-l-ebitda", "P&L", "EBITDA", "FLOW", "EBITDA", [2, 2, 2, 3, 3, 3]],
    ["e2e-l-debt", "Debt", "Total debt", "STOCK", "DEBT", [50, 49, 48, 47, 46, 45]],
    ["e2e-l-stores", "Operations", "Stores open", "STOCK", null, [10, 10, 11, 12, 12, 13]],
  ];
  for (const [i, [id, section, label, kind, std, vals]] of figLines.entries()) {
    const count = id === "e2e-l-stores";
    await db.query(
      `insert into "MisLine"(id, "companyId", label, key, section, unit, "unitLabel", kind, "sortOrder", aliases, std, entity, "updatedAt") values ($1, 'e2e-mokobara', $2, lower($2), $3, $7, $8, $4, $5, '{}', $6, '', now())`,
      [id, label, section, kind, i, std, count ? "NUM" : "INR_CR", count ? "stores" : null],
    );
    for (const [k, m] of months.entries()) {
      await db.query(`insert into "MisValue"(id, "lineId", period, value, source, "updatedById", "updatedAt") values ($1, $2, $3, $4, 'MIS', $5, now())`, [`${id}-${m}`, id, m, vals[k], user]);
    }
  }
  await db.query(
    `insert into "MisIssue"(id, "companyId", "lineId", period, kind, key, detail, "updatedAt") values ('e2e-issue', 'e2e-mokobara', 'e2e-l-ebitda', '2026-09', 'SUM', 'SUM:e2e', $1, now())`,
    [JSON.stringify({ fileName: "made-up-mis.xlsx", row: "EBITDA", flags: ["Months don't add up to the printed quarter"] })],
  );
  // A made-up dashboard plan (phase 3), as the model would leave it after code's checks.
  const plan = {
    business: "Sells made-up luggage online and through its own stores.",
    metrics: [
      { id: "rev", label: "Revenue", as: "VALUE", line: "e2e-l-rev", num: null, den: null, why: "Scale" },
      { id: "margin", label: "EBITDA margin", as: "PCT", line: null, num: "e2e-l-ebitda", den: "e2e-l-rev", why: "Profitability" },
      { id: "stores", label: "Stores open", as: "VALUE", line: "e2e-l-stores", num: null, den: null, why: "Reach" },
    ],
    charts: [
      { type: "TREND", title: "Revenue trend", metric: "rev", total: null, parts: [], why: "Growth" },
      { type: "TREND", title: "EBITDA margin trend", metric: "margin", total: null, parts: [], why: "" },
      { type: "MIX", title: "Revenue by channel", metric: null, total: "e2e-l-rev", parts: ["e2e-l-goods", "e2e-l-svc"], why: "" },
    ],
  };
  await db.query(`insert into "DashPlan"("companyId", plan, "linesKey", model, "updatedAt") values ('e2e-mokobara', $1, 'e2e', 'anthropic/claude-opus-5.5', now())`, [JSON.stringify(plan)]);
  // Kestrel has a deck and no read, so it is on the "Waiting for a read" list. The file is never opened.
  await db.query(
    // Times in UTC, as Prisma writes them (the local test server's clock may not be UTC).
    `insert into "File"(id, "companyId", "originalName", kind, mime, "sizeBytes", "storageKey", "uploadedById", "uploadedAt")
     values ('e2e-deck', 'e2e-kestrel', 'kestrel-deck.pdf', 'DECK', 'application/pdf', 1000, 'e2e-never-stored', $1, (now() at time zone 'utc') - interval '1 day')`,
    [user],
  );
  // Claude connector (SPEC §18): a made-up Rejected company for connector.spec's load_read alone (no theme, no read yet),
  // so no count in another spec moves.
  await db.query(
    `insert into "Company"(id, name, stage, status, "dateReceived", "exitAt", "exitStage", "rejectReason", "createdById", "updatedAt")
     values ('e2e-harbor', 'Harbor Kilns', 'CALL_PENDING', 'REJECTED', current_date - 60, current_date - 30, 'CALL_PENDING', 'A made-up reason for the connector test.', $1, now())`,
    [user],
  );
  // Sign-in (SPEC §3.1): a made-up allowed person, plus one more for login.spec, and a session for every other test.
  const person = (
    await db.query(`insert into "User"(id, name, email, role, "canLogin") values ('e2e-person', 'Asha Testwala', 'asha.test@niveshaay.com', 'EDITOR', true) returning id`)
  ).rows[0].id;
  await db.query(
    `insert into "User"(id, name, email, role, "canLogin") values ('e2e-login', 'Ravi Testkar', 'ravi.test@niveshaay.com', 'EDITOR', true),
       ('e2e-login2', 'Mira Testdas', 'mira.test@niveshaay.com', 'EDITOR', true), ('e2e-off', 'Old Testuser', 'old.test@niveshaay.com', 'EDITOR', false)`,
  );
  // Ask (SPEC §18.5): a made-up thread of the signed-in person, with one answer and what it looked at.
  await db.query(`insert into "AskThread"(id, "userId", title, "updatedAt") values ('e2e-thread', $1, 'Which grid deals are in the pipeline?', now())`, [person]);
  await db.query(
    `insert into "AskLog"(id, "userId", "threadId", question, answer, ok, "lookedAt", model, "costUsd") values ('e2e-asklog', $1, 'e2e-thread', 'Which grid deals are in the pipeline?', $2, true, $3, 'test/model', 0.01)`,
    [person, "Voltaris Grid Systems is in the pipeline at P1, in Internal Discussion.", JSON.stringify({ tools: ["list_companies"], companies: [{ id: "e2e-voltaris", name: "Voltaris Grid Systems" }] })],
  );
  // Running costs (SPEC §15.21): made-up AI calls, three this month logged live and one in an earlier month loaded
  // from OpenRouter's record (id "or-...").
  await db.query(
    `insert into "AiCall"(id, purpose, model, "tokensIn", "tokensOut", "cachedTokens", "costUsd", ok, "companyId", "createdAt") values
       ('e2e-cost1', 'funding_news', 'test/big-model', 12000, 3000, 0, 0.75, true, null, now() at time zone 'utc'),
       ('e2e-cost2', 'deck_summary', 'test/small-model', 8000, 1500, 0, 0.20, true, 'e2e-voltaris', now() at time zone 'utc'),
       ('e2e-cost4', 'deck_summary', 'test/big-model', 2000, 500, 0, 0.05, false, 'e2e-voltaris', now() at time zone 'utc'),
       ('or-e2e-cost3', 'ask', 'test/small-model', 5000, 400, 3000, 2, true, null, (now() at time zone 'utc') - interval '62 days')`,
  );
  const token = randomBytes(32).toString("base64url");
  await db.query(`insert into "Session"(id, "tokenHash", "userId", "expiresAt") values ('e2e-session', $1, $2, (now() at time zone 'utc') + interval '10 days')`, [
    createHash("sha256").update(token).digest("hex"),
    person,
  ]);
  await db.end();
  return token;
}

setup("reset the test database and open the dashboard", async ({ page }) => {
  setup.setTimeout(180_000);
  const token = await resetTestDb();
  await page.context().addCookies([{ name: "pe_session", value: token, domain: "127.0.0.1", path: "/", httpOnly: true, sameSite: "Lax" }]);
  await page.goto("/");
  await expect(page.locator("table.grid, .empty").first()).toBeVisible();
  await page.context().storageState({ path: "tests/e2e/.auth.json" });
});
