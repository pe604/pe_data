import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { checkNamespace, e2eSlot, lockFile, lockRun, slotSettings, takeLock, testDbName } from "../e2e/slot";

// E2E slots (CLAUDE.md, "Running e2e from several folders"): the guards that keep a test run off the real database and
// the real files folder, and the locks that stop two runs on one slot. Made-up hosts and passwords only.

const url = (name: string, host = "localhost") => `postgresql://postgres:made-up@${host}:5432/${name}`;

describe("the test database guard", () => {
  it("accepts *_test and *_test_<n>", () => {
    expect(testDbName(url("halo_test"))).toBe("halo_test");
    expect(testDbName(url("halo_test_2"))).toBe("halo_test_2");
    expect(testDbName(url("halo_test_12"))).toBe("halo_test_12");
  });

  it("refuses anything looser, and the real database", () => {
    for (const name of ["halo", "halo_test_x", "halo_test_", "halo_tests", "halo_test_2_x", "test", "halo_test2"]) {
      expect(() => testDbName(url(name)), name).toThrow(/must end in _test or _test_<n>/);
    }
    // The real database: refused by its name, and by host and name even if it were ever called *_test.
    expect(() => testDbName(url("pe_pipeline", "db.made-up.invalid"), { host: "db.made-up.invalid", name: "pe_pipeline" })).toThrow(/_test/);
    expect(() => testDbName(url("pe_test", "db.made-up.invalid"), { host: "db.made-up.invalid", name: "pe_test" })).toThrow(/production/);
    expect(() => testDbName("")).toThrow(/Set E2E_DATABASE_URL/);
    expect(() => testDbName("not a url")).toThrow(/not a valid/);
  });
});

describe("the bucket folder check", () => {
  it("accepts e2e-tests and e2e-tests-<n>, refuses anything else", () => {
    expect(checkNamespace("e2e-tests")).toBe("e2e-tests");
    expect(checkNamespace("e2e-tests-1")).toBe("e2e-tests-1");
    for (const ns of ["files", "e2e-test", "e2e-testsx", "my-e2e-tests", "e2e-tests/../files", "E2E-tests", ""]) {
      expect(() => checkNamespace(ns), ns).toThrow(/E2E_STORAGE_NAMESPACE/);
    }
  });
});

describe("a folder's slot", () => {
  it("with nothing set is today's: :3100, mail :2526, e2e-tests", () => {
    expect(e2eSlot({})).toEqual({ port: 3100, mailPort: 2526, namespace: "e2e-tests" });
    expect(e2eSlot({ E2E_PORT: "", E2E_MAIL_PORT: " ", E2E_STORAGE_NAMESPACE: "" })).toEqual({ port: 3100, mailPort: 2526, namespace: "e2e-tests" });
  });

  it("reads its own settings and refuses bad ones", () => {
    expect(e2eSlot({ E2E_PORT: "3200", E2E_MAIL_PORT: "2626", E2E_STORAGE_NAMESPACE: "e2e-tests-1" })).toEqual({ port: 3200, mailPort: 2626, namespace: "e2e-tests-1" });
    expect(() => e2eSlot({ E2E_PORT: "abc" })).toThrow(/E2E_PORT/);
    expect(() => e2eSlot({ E2E_MAIL_PORT: "80" })).toThrow(/E2E_MAIL_PORT/);
    expect(() => e2eSlot({ E2E_PORT: "3100", E2E_MAIL_PORT: "3100" })).toThrow(/must differ/);
    expect(() => e2eSlot({ E2E_STORAGE_NAMESPACE: "files" })).toThrow(/E2E_STORAGE_NAMESPACE/);
  });

  it("slot n: halo_test_<n>, ports +100·n, e2e-tests-<n>; slot 0 is the default", () => {
    expect(slotSettings(0)).toEqual({ dbName: "halo_test", port: 3100, mailPort: 2526, namespace: "e2e-tests" });
    expect(slotSettings(1)).toEqual({ dbName: "halo_test_1", port: 3200, mailPort: 2626, namespace: "e2e-tests-1" });
    expect(() => slotSettings(-1)).toThrow();
    expect(() => slotSettings(1.5)).toThrow();
    expect(() => slotSettings(21)).toThrow();
    // Every slot passes the guards
    for (let n = 0; n <= 20; n++) {
      const s = slotSettings(n);
      expect(testDbName(url(s.dbName))).toBe(s.dbName);
      expect(checkNamespace(s.namespace)).toBe(s.namespace);
    }
  });
});

describe("the run lock", () => {
  // Another live process, standing in for another e2e run
  let other: ChildProcess;
  beforeAll(() => {
    other = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });
  });
  afterAll(() => {
    other.kill();
  });
  const otherPid = () => other.pid ?? 0;
  let dir = "";
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = "";
  });
  const fresh = () => (dir = mkdtempSync(path.join(tmpdir(), "halo-e2e-lock-test-")));

  it("is exclusive while its process lives, and released after", () => {
    const file = lockFile("db", "localhost-5432-halo_test", fresh());
    const release = takeLock(file, "the test database halo_test", [otherPid()]);
    expect(JSON.parse(readFileSync(file, "utf8")).pid).toBe(otherPid());
    expect(() => takeLock(file, "the test database halo_test", [process.pid])).toThrow(/Another e2e run is using the test database halo_test/);
    release();
    expect(existsSync(file)).toBe(false);
    const mine = takeLock(file, "the test database halo_test", [process.pid]);
    // Taken again by the same process (Playwright loading its config twice): kept, no error.
    expect(() => takeLock(file, "the test database halo_test", [process.pid])).not.toThrow();
    mine();
    expect(existsSync(file)).toBe(false);
  });

  it("clears a lock left by a process that no longer exists", () => {
    const file = lockFile("port", "3100", fresh());
    writeFileSync(file, JSON.stringify({ pid: 2 ** 22 + 12345, folder: "/made/up", startedAt: "2026-01-01T00:00:00Z" }));
    const release = takeLock(file, "port 3100", [process.pid]);
    expect(JSON.parse(readFileSync(file, "utf8")).pid).toBe(process.pid);
    release();
  });

  it("locks the database and both ports, and frees them all when one is taken", () => {
    const d = fresh();
    const slot = { port: 3200, mailPort: 2626, namespace: "e2e-tests-1" };
    const held = takeLock(lockFile("port", "2626", d), "mail port 2626", [otherPid()]);
    expect(() => lockRun(url("halo_test_1"), slot, d)).toThrow(/mail port 2626/);
    // The database and app port locks taken before the failure were released
    expect(existsSync(lockFile("db", "localhost-5432-halo_test_1", d))).toBe(false);
    expect(existsSync(lockFile("port", "3200", d))).toBe(false);
    held();
    const release = lockRun(url("halo_test_1"), slot, d);
    expect(existsSync(lockFile("db", "localhost-5432-halo_test_1", d))).toBe(true);
    release();
    expect(existsSync(lockFile("db", "localhost-5432-halo_test_1", d))).toBe(false);
  });
});
