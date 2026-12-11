// One e2e "slot" per working folder, so runs from several folders at once never share a database, a port or a bucket
// folder (CLAUDE.md, "Running e2e from several folders"). Settings come from the folder's .env; with none set, a folder
// is slot 0 and runs exactly as before (halo_test, :3100, mail :2526, bucket folder e2e-tests).
// A run also takes lock files in the OS temp folder, one for its database and one per port, so two runs on the same
// slot stop at once instead of wiping each other's data. Pure Node only (no Playwright): unit-tested in
// tests/unit/e2eSlot.test.ts and used by scripts/e2e-slot.mts.
import { closeSync, mkdirSync, openSync, readFileSync, statSync, unlinkSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const SLOT_DEFAULTS = { port: 3100, mailPort: 2526, namespace: "e2e-tests" } as const;

/** A test database: a name ending in _test, or _test_<n> for another folder's slot. Nothing looser. */
const TEST_DB_NAME = /^[A-Za-z0-9_]+_test(?:_[0-9]+)?$/;
/** The bucket folder for test uploads: e2e-tests, or e2e-tests-<something>, never the real files folder. */
const TEST_NAMESPACE = /^e2e-tests(?:-[a-z0-9]+)*$/;

/**
 * The test database's name from E2E_DATABASE_URL, or an error: not set, a name that isn't *_test or *_test_<n>, or
 * the real database (same host and name as DB_HOST/DB_NAME).
 */
export function testDbName(url: string, real?: { host?: string; name?: string }): string {
  if (!url.trim()) throw new Error("Set E2E_DATABASE_URL to a disposable *_test database to run the E2E tests");
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error("E2E_DATABASE_URL is not a valid postgres:// URL");
  }
  const name = decodeURIComponent(u.pathname.replace(/^\//, ""));
  if (!TEST_DB_NAME.test(name)) throw new Error(`Refusing to use the database "${name}" for e2e: its name must end in _test or _test_<n>`);
  const host = real?.host?.trim();
  if (host && u.hostname === host && name === real?.name) throw new Error("E2E_DATABASE_URL points at the production database");
  return name;
}

/** The bucket folder for test uploads; anything not starting with e2e-tests is refused. */
export function checkNamespace(ns: string): string {
  if (!TEST_NAMESPACE.test(ns)) {
    throw new Error(`E2E_STORAGE_NAMESPACE must be e2e-tests or start with e2e-tests- (it is "${ns}"): tests never write into the real files folder`);
  }
  return ns;
}

function port(name: string, raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1024 || n > 65535) throw new Error(`${name} must be a port number from 1024 to 65535 (it is "${raw}")`);
  return n;
}

export interface Slot {
  port: number;
  mailPort: number;
  namespace: string;
}

/** This folder's slot from its environment (.env), with today's values where a setting is blank. */
export function e2eSlot(env: Record<string, string | undefined> = process.env): Slot {
  const slot = {
    port: port("E2E_PORT", env.E2E_PORT, SLOT_DEFAULTS.port),
    mailPort: port("E2E_MAIL_PORT", env.E2E_MAIL_PORT, SLOT_DEFAULTS.mailPort),
    namespace: checkNamespace(env.E2E_STORAGE_NAMESPACE?.trim() || SLOT_DEFAULTS.namespace),
  };
  if (slot.port === slot.mailPort) throw new Error("E2E_PORT and E2E_MAIL_PORT must differ");
  return slot;
}

/** Slot n's settings (scripts/e2e-slot.mts): slot 0 is the default; slot n adds 100·n to each port. */
export function slotSettings(n: number): Slot & { dbName: string } {
  if (!Number.isInteger(n) || n < 0 || n > 20) throw new Error("The slot is a whole number from 0 to 20");
  return {
    dbName: n === 0 ? "halo_test" : `halo_test_${n}`,
    port: SLOT_DEFAULTS.port + 100 * n,
    mailPort: SLOT_DEFAULTS.mailPort + 100 * n,
    namespace: n === 0 ? SLOT_DEFAULTS.namespace : `${SLOT_DEFAULTS.namespace}-${n}`,
  };
}

// ─── Locks ──────────────────────────────────────────────────────────────────

export const LOCK_DIR = path.join(tmpdir(), "halo-e2e-locks");

export const lockFile = (kind: "db" | "port", id: string, dir = LOCK_DIR) => path.join(dir, `${kind}-${id.replace(/[^A-Za-z0-9_.-]/g, "_")}.lock`);

/** Whether a process is still running (EPERM: it is, under another user). */
export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

interface LockInfo {
  pid: number;
  folder: string;
  startedAt: string;
}

function readLock(file: string): LockInfo | null {
  try {
    const info = JSON.parse(readFileSync(file, "utf8")) as Partial<LockInfo>;
    return typeof info.pid === "number" ? { pid: info.pid, folder: String(info.folder ?? "?"), startedAt: String(info.startedAt ?? "?") } : null;
  } catch {
    return null;
  }
}

/**
 * Takes the lock file `file` for `what` ("the test database halo_test", "port 3100"), or throws when another live
 * process holds it. A lock left by a process that no longer exists is cleared. A lock already held by this process
 * (Playwright loading its config again) is kept. Returns the release.
 */
export function takeLock(file: string, what: string, owners: readonly number[] = [process.pid]): () => void {
  mkdirSync(path.dirname(file), { recursive: true });
  const me = owners[0] ?? process.pid;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const fd = openSync(file, "wx");
      writeSync(fd, JSON.stringify({ pid: me, folder: process.cwd(), startedAt: new Date().toISOString() }));
      closeSync(fd);
      return () => {
        if (readLock(file)?.pid === me) {
          try {
            unlinkSync(file);
          } catch {
            // already gone
          }
        }
      };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
    const info = readLock(file);
    if (info && owners.includes(info.pid)) return () => {};
    if (info && alive(info.pid)) {
      throw new Error(
        `Another e2e run is using ${what} (process ${info.pid}, from ${info.folder}, since ${info.startedAt}). ` +
          `Wait for it to finish, or give this folder its own e2e slot (CLAUDE.md, "Running e2e from several folders"). ` +
          `Never delete ${file} while that process is alive.`,
      );
    }
    // A lock half-written a moment ago is someone starting up; an unreadable old one, or a dead owner's, is stale.
    if (!info) {
      let age = Infinity;
      try {
        age = Date.now() - statSync(file).mtimeMs;
      } catch {
        // gone meanwhile: try again
      }
      if (age < 10_000) throw new Error(`Another e2e run is starting on ${what}. Wait for it to finish.`);
    }
    try {
      unlinkSync(file);
    } catch {
      // someone else cleared it
    }
  }
  throw new Error(`Could not take the e2e lock for ${what}`);
}

/**
 * Locks this run's database and ports for as long as the process lives (released on exit; a crash leaves a lock that
 * the next run clears because its process is gone).
 */
export function lockRun(dbUrl: string, slot: Slot, dir = LOCK_DIR): () => void {
  const u = new URL(dbUrl);
  const name = testDbName(dbUrl);
  const releases: (() => void)[] = [];
  const release = () => releases.splice(0).forEach((r) => r());
  try {
    releases.push(takeLock(lockFile("db", `${u.hostname}-${u.port || "5432"}-${name}`, dir), `the test database ${name}`));
    releases.push(takeLock(lockFile("port", String(slot.port), dir), `port ${slot.port}`));
    releases.push(takeLock(lockFile("port", String(slot.mailPort), dir), `mail port ${slot.mailPort}`));
  } catch (e) {
    release();
    throw e;
  }
  return release;
}
