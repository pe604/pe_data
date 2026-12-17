// The sign-in list (SPEC §3.1). Only @niveshaay.com addresses. Anyone else at the firm can sign in too, with Events and
// Funding only, and is added here as such on their first sign-in; `remove` keeps a person out for good.
//   npx tsx --conditions=react-server scripts/users.mts list
//   npx tsx --conditions=react-server scripts/users.mts add <email> "<Full Name>" [admin|editor]
//   npx tsx --conditions=react-server scripts/users.mts add <email> "<Full Name>" research "<Research-list name>"
//   npx tsx --conditions=react-server scripts/users.mts add <email> "<Full Name>" funding      (Events and Funding only)
//   npx tsx --conditions=react-server scripts/users.mts research <file.json> [--write]
//   npx tsx --conditions=react-server scripts/users.mts remove <email>      (also ends their sessions at once)
//   npx tsx --conditions=react-server scripts/users.mts link <email> "<Team name>" | unlink <email>
//   npx tsx --conditions=react-server scripts/users.mts view <email> personal|founder|shared
//   npx tsx --conditions=react-server scripts/users.mts home <file.json> [--write]
//
// A Research login (SPEC §3.2) is linked to one person on the Research list: it sees the companies where that person
// is in Assigned Research. `research` adds many at once from [{ "member": "<Research-list name>", "email": "…" }]:
// a dry run unless --write. `funding` is a Research login linked to no one: Events and Funding only, no company ever.
//
// Today on phones (SPEC §15.26): `link` ties an Admin or Editor login to the person it is on the team lists (PE,
// Research or Via), which decides only whose deals Today shows; `view` sets founder or shared (personal is the
// default and isn't stored). `home` does both for many logins from [{ "email": "…", "member"?: "…", "view"?: "…" }]:
// a dry run unless --write. Output names people, never their addresses.
import "dotenv/config";
import { readFileSync } from "node:fs";
import { db } from "../src/lib/db";
import { isFirmEmail, nameFromEmail, normEmail } from "../src/lib/domain/login";
import { HOME_VIEWS, HOME_VIEWS_KEY, homeViewOf, parseHomeViews, type HomeView, type HomeViews } from "../src/lib/domain/home";
import { nameKey } from "../src/lib/domain/names";

const [mode, a1, a2, a3, a4] = process.argv.slice(2);

/** The Research-list person called `name`, or an error naming it. */
async function researchMember(name: string) {
  const m = await db.teamMember.findUnique({ where: { nameKey: nameKey(name) }, select: { id: true, name: true, inResearch: true, login: { select: { email: true } } } });
  if (!m) throw new Error(`No one called "${name}" on the team lists`);
  if (!m.inResearch) throw new Error(`"${m.name}" is not on the Research list`);
  return m;
}

/** The person called `name` on any team list (PE, Research or Via), or an error naming it. */
async function anyMember(name: string) {
  const m = await db.teamMember.findUnique({ where: { nameKey: nameKey(name) }, select: { id: true, name: true, login: { select: { email: true } } } });
  if (!m) throw new Error(`No one called "${name}" on the team lists`);
  return m;
}

async function readViews(): Promise<HomeViews> {
  const row = await db.appSetting.findUnique({ where: { key: HOME_VIEWS_KEY }, select: { value: true } });
  return parseHomeViews(row?.value);
}

/** Writes the view map back; personal is the default, so it is dropped rather than stored. */
function writeViews(views: HomeViews) {
  const kept = Object.fromEntries(Object.entries(views).filter(([, v]) => v !== "personal"));
  const value = JSON.stringify(kept);
  return db.appSetting.upsert({ where: { key: HOME_VIEWS_KEY }, create: { key: HOME_VIEWS_KEY, value }, update: { value } });
}

const asView = (v: string | undefined): HomeView => {
  const x = (v ?? "").toLowerCase();
  if (!(HOME_VIEWS as readonly string[]).includes(x)) throw new Error(`View must be ${HOME_VIEWS.join(", ")}: ${v ?? ""}`);
  return x as HomeView;
};

/** A login that can be linked for Today: on the list, and not a Research login (its link decides what it sees). */
async function homeUser(email: string) {
  const u = await db.user.findUnique({ where: { email }, select: { id: true, name: true, role: true, canLogin: true, teamMember: { select: { name: true } } } });
  if (!u || !u.canLogin) throw new Error(`Not on the list: ${email}`);
  return u;
}

try {
  if (mode === "list") {
    const users = await db.user.findMany({
      where: { canLogin: true },
      orderBy: { email: "asc" },
      select: { id: true, email: true, name: true, role: true, teamMember: { select: { name: true } } },
    });
    const views = await readViews();
    for (const u of users) {
      const link = u.teamMember ? (u.role === "RESEARCH" ? `sees ${u.teamMember.name}'s companies` : `is ${u.teamMember.name}`) : u.role === "RESEARCH" ? "Events and Funding only" : "not linked";
      console.log([u.email, u.name, u.role, link, `${homeViewOf(views, u.id)} view`].join("\t"));
    }
    console.log(`${users.length} can sign in`);
  } else if (mode === "add" && a1 && a2) {
    const email = normEmail(a1);
    if (!isFirmEmail(email)) throw new Error(`Only @niveshaay.com addresses can sign in: ${email}`);
    const roleArg = (a3 ?? "editor").toLowerCase();
    const role = roleArg === "admin" ? "ADMIN" : roleArg === "research" || roleArg === "funding" ? "RESEARCH" : roleArg === "editor" ? "EDITOR" : null;
    if (!role) throw new Error(`Role must be admin, editor, research or funding: ${a3}`);
    const name = a2.trim().replace(/\s+/g, " ");
    // A Research login must be linked to a person on the Research list; an Admin or Editor is linked to no one.
    const member = roleArg === "research" ? await researchMember(a4 ?? name) : null;
    if (member?.login && member.login.email !== email) throw new Error(`"${member.name}" is already linked to another login`);
    // An Admin or Editor keeps the team name it was linked to for Today (SPEC §15.26).
    const data = { name, role, canLogin: true, ...(member ? { teamMemberId: member.id } : roleArg === "funding" ? { teamMemberId: null } : {}) } as const;
    await db.user.upsert({ where: { email }, create: { email, ...data }, update: data });
    console.log(`added ${email} (${roleArg === "funding" ? "Events and Funding only" : role.toLowerCase()}${member ? `, sees ${member.name}'s companies` : ""})`);
  } else if (mode === "research" && a1) {
    const write = a2 === "--write";
    const rows = JSON.parse(readFileSync(a1, "utf8")) as { member: string; email: string }[];
    const plan: { email: string; name: string; memberId: string; member: string; was: string }[] = [];
    const problems: string[] = [];
    const seen = new Set<string>();
    for (const r of rows) {
      const email = normEmail(r.email);
      if (!isFirmEmail(email)) problems.push(`not a firm address: ${email}`);
      else if (seen.has(email)) problems.push(`listed twice: ${email}`);
      seen.add(email);
      try {
        const m = await researchMember(r.member);
        if (m.login && m.login.email !== email) problems.push(`"${m.name}" is already linked to another login`);
        const u = await db.user.findUnique({ where: { email }, select: { role: true, canLogin: true } });
        if (u && u.role !== "RESEARCH" && u.canLogin) problems.push(`${email} already signs in as ${u.role.toLowerCase()}: left as it is`);
        plan.push({ email, name: nameFromEmail(email), memberId: m.id, member: m.name, was: u ? `${u.role.toLowerCase()}${u.canLogin ? "" : ", removed"}` : "new" });
      } catch (e) {
        problems.push((e as Error).message);
      }
    }
    for (const p of plan) console.log(`${write ? "add" : "would add"}\t${p.name}\tresearch, sees ${p.member}'s companies\t(${p.was})`);
    if (problems.length) {
      console.log(`\n${problems.length} problem(s), nothing written:`);
      for (const p of problems) console.log(`  ${p}`);
      process.exitCode = 1;
    } else if (write) {
      await db.$transaction(
        plan.map((p) =>
          db.user.upsert({
            where: { email: p.email },
            create: { email: p.email, name: p.name, role: "RESEARCH", canLogin: true, teamMemberId: p.memberId },
            update: { name: p.name, role: "RESEARCH", canLogin: true, teamMemberId: p.memberId },
          }),
        ),
      );
      console.log(`\n${plan.length} Research logins written`);
    } else {
      console.log(`\n${plan.length} Research logins would be written. Run again with --write.`);
    }
  } else if ((mode === "link" && a1 && a2) || (mode === "unlink" && a1)) {
    const u = await homeUser(normEmail(a1));
    if (u.role === "RESEARCH") throw new Error(`${u.name} is a Research login: its link decides what it sees, so change it with add … research`);
    if (mode === "unlink") {
      await db.user.update({ where: { id: u.id }, data: { teamMemberId: null } });
      console.log(`${u.name} is no longer linked`);
    } else {
      const m = await anyMember(a2 as string);
      if (m.login && m.login.email !== normEmail(a1)) throw new Error(`"${m.name}" is already linked to another login`);
      await db.user.update({ where: { id: u.id }, data: { teamMemberId: m.id } });
      console.log(`${u.name} is ${m.name} on Today`);
    }
  } else if (mode === "view" && a1) {
    const u = await homeUser(normEmail(a1));
    const view = asView(a2);
    await writeViews({ ...(await readViews()), [u.id]: view });
    console.log(`${u.name}: ${view} view`);
  } else if (mode === "home" && a1) {
    const write = a2 === "--write";
    const rows = JSON.parse(readFileSync(a1, "utf8")) as { email: string; member?: string; view?: string }[];
    const views = await readViews();
    const next: HomeViews = { ...views };
    const links: { userId: string; memberId: string }[] = [];
    const problems: string[] = [];
    const taken = new Map<string, string>();
    let n = 0;
    for (const r of rows) {
      try {
        const email = normEmail(r.email);
        const u = await homeUser(email);
        const parts: string[] = [];
        if (r.member) {
          if (u.role === "RESEARCH") throw new Error(`${u.name} is a Research login: its link is left as it is`);
          const m = await anyMember(r.member);
          if (m.login && m.login.email !== email) throw new Error(`"${m.name}" is already linked to another login`);
          if (taken.has(m.id)) throw new Error(`"${m.name}" is listed for two logins (${taken.get(m.id)}, ${u.name})`);
          taken.set(m.id, u.name);
          if (u.teamMember?.name !== m.name) {
            links.push({ userId: u.id, memberId: m.id });
            parts.push(`link to ${m.name}${u.teamMember ? ` (was ${u.teamMember.name})` : ""}`);
          }
        }
        if (r.view) {
          const v = asView(r.view);
          if (homeViewOf(views, u.id) !== v) {
            next[u.id] = v;
            parts.push(`${v} view (was ${homeViewOf(views, u.id)})`);
          }
        }
        if (parts.length) n++;
        console.log(`${parts.length ? (write ? "set" : "would set") : "unchanged"}\t${u.name}\t${parts.join(", ")}`);
      } catch (e) {
        problems.push((e as Error).message);
      }
    }
    if (problems.length) {
      console.log(`\n${problems.length} problem(s), nothing written:`);
      for (const p of problems) console.log(`  ${p}`);
      process.exitCode = 1;
    } else if (write) {
      await db.$transaction([...links.map((l) => db.user.update({ where: { id: l.userId }, data: { teamMemberId: l.memberId } })), writeViews(next)]);
      console.log(`\n${n} login(s) written`);
    } else {
      console.log(`\n${n} login(s) would change. Run again with --write.`);
    }
  } else if (mode === "remove" && a1) {
    const email = normEmail(a1);
    if (!isFirmEmail(email)) throw new Error("Only @niveshaay.com addresses can sign in.");
    // Kept as a user (their past changes stay attributed), but can no longer sign in, and is signed out everywhere.
    // Someone who never signed in gets a blocked row, or their first code would let them in (SPEC §3.1).
    const u = await db.user.upsert({
      where: { email },
      create: { email, name: nameFromEmail(email), role: "RESEARCH", canLogin: false },
      update: { canLogin: false },
      select: { id: true },
    });
    await db.session.deleteMany({ where: { userId: u.id } });
    console.log(`removed ${email}; their sessions are ended`);
  } else {
    console.error(
      'Usage: users.mts list | add <email> "<Full Name>" [admin|editor|funding|research "<Research-list name>"] | research <file.json> [--write] | remove <email> | link <email> "<Team name>" | unlink <email> | view <email> personal|founder|shared | home <file.json> [--write]',
    );
    process.exitCode = 1;
  }
} finally {
  await db.$disconnect();
}
