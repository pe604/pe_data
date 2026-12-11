// Sets up e2e slot <n> for a working folder (CLAUDE.md, "Running e2e from several folders"):
//   npx tsx scripts/e2e-slot.mts <n>
// Creates the database halo_test_<n> in the LOCAL test Postgres (the embedded one, never RDS) if it is missing, and
// prints the four .env lines for that folder. It never edits .env and never reads or prints the real DB_* settings: the
// only password it prints is the local test Postgres's, taken from this folder's E2E_DATABASE_URL (which must point at
// localhost) or, where that is not set, from the local test Postgres's password.txt.
import "dotenv/config";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { Client } from "pg";
import { slotSettings, testDbName } from "../tests/e2e/slot";

const LOCAL = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}

const arg = process.argv[2];
if (arg === undefined || !/^\d+$/.test(arg)) fail("Usage: npx tsx scripts/e2e-slot.mts <n>   (n = 0 to 20; 0 is the default slot)");
let slot: ReturnType<typeof slotSettings>;
try {
  slot = slotSettings(Number(arg));
} catch (e) {
  fail((e as Error).message);
}

/** The local test Postgres's server URL (no database), from E2E_DATABASE_URL or the password file. */
function localServer(): URL {
  const existing = process.env.E2E_DATABASE_URL?.trim();
  if (existing) {
    const u = new URL(existing);
    if (!LOCAL.has(u.hostname)) fail("E2E_DATABASE_URL does not point at the local test Postgres (localhost): this script only sets up local test databases.");
    testDbName(existing);
    return u;
  }
  const dirs = [process.env.HALO_E2E_PG_DIR, path.join(homedir(), ".halo-e2e-pg"), process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "halo-e2e-pg")];
  const dir = dirs.find((d): d is string => !!d && existsSync(path.join(d, "password.txt")));
  if (!dir) fail("No E2E_DATABASE_URL in .env and no local test Postgres found (password.txt). Start it first, as CLAUDE.md describes.");
  const pw = readFileSync(path.join(dir, "password.txt"), "utf8").trim();
  return new URL(`postgresql://postgres:${encodeURIComponent(pw)}@localhost:${process.env.HALO_E2E_PG_PORT || 5432}/halo_test`);
}

const server = localServer();
const admin = new URL(server.href);
admin.pathname = "/postgres";
const db = new Client({ connectionString: admin.href, ssl: false });
try {
  await db.connect();
} catch {
  fail(`Could not connect to the local test Postgres on ${server.hostname}:${server.port || 5432}. Is it running?`);
}
try {
  const found = await db.query("select 1 from pg_database where datname = $1", [slot.dbName]);
  if (found.rowCount) {
    console.error(`${slot.dbName} already exists.`);
  } else {
    // The name is checked by slotSettings (halo_test or halo_test_<n>), so it is safe to put in the statement.
    await db.query(`CREATE DATABASE "${slot.dbName}" ENCODING 'UTF8' TEMPLATE template0`);
    console.error(`Created ${slot.dbName}.`);
  }
} finally {
  await db.end();
}

const url = new URL(server.href);
url.pathname = `/${slot.dbName}`;
console.error("Add these lines to this folder's .env (E2E_DB_SSL=disable is needed too, as for slot 0):\n");
console.log(`E2E_DATABASE_URL="${url.href}"`);
console.log(`E2E_PORT=${slot.port}`);
console.log(`E2E_MAIL_PORT=${slot.mailPort}`);
console.log(`E2E_STORAGE_NAMESPACE=${slot.namespace}`);
