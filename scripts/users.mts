// The sign-in allow list (SPEC §3.1). Only @niveshaay.com addresses.
//   npx tsx --conditions=react-server scripts/users.mts list
//   npx tsx --conditions=react-server scripts/users.mts add <email> "<Full Name>" [admin|editor]
//   npx tsx --conditions=react-server scripts/users.mts remove <email>      (also ends their sessions at once)
import "dotenv/config";
import { db } from "../src/lib/db";
import { isFirmEmail, normEmail } from "../src/lib/domain/login";

const [mode, emailIn, nameIn, roleIn] = process.argv.slice(2);
try {
  if (mode === "list") {
    const users = await db.user.findMany({ where: { canLogin: true }, orderBy: { email: "asc" }, select: { email: true, name: true, role: true } });
    for (const u of users) console.log(`${u.email}\t${u.name}\t${u.role}`);
    console.log(`${users.length} can sign in`);
  } else if (mode === "add" && emailIn && nameIn) {
    const email = normEmail(emailIn);
    if (!isFirmEmail(email)) throw new Error(`Only @niveshaay.com addresses can sign in: ${email}`);
    const role = (roleIn ?? "editor").toLowerCase() === "admin" ? "ADMIN" : "EDITOR";
    const name = nameIn.trim().replace(/\s+/g, " ");
    await db.user.upsert({ where: { email }, create: { email, name, role, canLogin: true }, update: { name, role, canLogin: true } });
    console.log(`added ${email} (${role.toLowerCase()})`);
  } else if (mode === "remove" && emailIn) {
    const email = normEmail(emailIn);
    const u = await db.user.findUnique({ where: { email }, select: { id: true } });
    if (!u) throw new Error(`Not on the list: ${email}`);
    // Kept as a user (their past changes stay attributed), but can no longer sign in, and is signed out everywhere.
    await db.$transaction([db.user.update({ where: { id: u.id }, data: { canLogin: false } }), db.session.deleteMany({ where: { userId: u.id } })]);
    console.log(`removed ${email}; their sessions are ended`);
  } else {
    console.error('Usage: users.mts list | add <email> "<Full Name>" [admin|editor] | remove <email>');
    process.exitCode = 1;
  }
} finally {
  await db.$disconnect();
}
