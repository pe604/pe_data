import { describe, expect, it } from "vitest";
import {
  canSend,
  safeNext,
  CODE_GAP_MS,
  codeEmail,
  codeUsable,
  codeZ,
  emailZ,
  formatCode,
  isFirmEmail,
  MAX_ATTEMPTS,
  maySignIn,
  nameFromEmail,
  rejectedByOf,
  TEAM_EMAIL,
  SESSION_MS,
  SESSION_TOUCH_MS,
  touchedEnd,
} from "@/lib/domain/login";

// Login by emailed code (SPEC §3.1). Made-up addresses only.
describe("who can sign in", () => {
  it("only exactly @niveshaay.com", () => {
    expect(isFirmEmail("a.person@niveshaay.com")).toBe(true);
    expect(isFirmEmail("  A.Person@Niveshaay.COM ")).toBe(true);
    expect(isFirmEmail("a@mail.niveshaay.com")).toBe(false);
    expect(isFirmEmail("a@niveshaay.com.evil.example")).toBe(false);
    expect(isFirmEmail("a@niveshaay.co")).toBe(false);
    expect(isFirmEmail("a@b@niveshaay.com")).toBe(false);
    expect(isFirmEmail("niveshaay.com")).toBe(false);
  });
  it("people on the list, and anyone else at the firm; never someone taken off it, another domain or a + alias", () => {
    expect(maySignIn("a.person@niveshaay.com", { canLogin: true })).toBe(true);
    expect(maySignIn("a.person@niveshaay.com", null)).toBe(true);
    expect(maySignIn("a.person@niveshaay.com", { canLogin: false })).toBe(false);
    expect(maySignIn("a.person+x@niveshaay.com", null)).toBe(false);
    expect(maySignIn("a.person@gmail.com", null)).toBe(false);
    expect(maySignIn("a.person@gmail.com", { canLogin: true })).toBe(false);
    expect(nameFromEmail("made.up_person@niveshaay.com")).toBe("Made Up Person");
  });
  it("inputs are normalised and checked", () => {
    expect(emailZ.parse(" Someone@Niveshaay.com ")).toBe("someone@niveshaay.com");
    expect(emailZ.safeParse("not an email").success).toBe(false);
    expect(codeZ.parse("123 456")).toBe("123456");
    expect(codeZ.safeParse("12345").success).toBe(false);
    expect(codeZ.safeParse("12345a").success).toBe(false);
  });
});

describe("codes", () => {
  it("are six digits, zero-padded", () => {
    expect(formatCode(42)).toBe("000042");
    expect(formatCode(999999)).toBe("999999");
    expect(formatCode(0)).toMatch(/^\d{6}$/);
  });
  it("one a minute and five an hour per address, 30 an hour per IP", () => {
    const now = 10_000_000;
    expect(canSend(now, [], 0)).toBeNull();
    expect(canSend(now, [now - CODE_GAP_MS + 1000], 0)).toBe("WAIT");
    expect(canSend(now, [now - CODE_GAP_MS - 1000], 0)).toBeNull();
    const five = [1, 2, 3, 4, 5].map((i) => now - i * 5 * 60 * 1000);
    expect(canSend(now, five, 0)).toBe("TOO_MANY");
    expect(canSend(now, five.map((t) => t - 60 * 60 * 1000), 0)).toBeNull(); // older than an hour: not counted
    expect(canSend(now, [], 30)).toBe("TOO_MANY");
  });
  it("work for 10 minutes, once, and five wrong tries end them", () => {
    const now = 1_000_000;
    expect(codeUsable({ expiresAt: now + 1, attempts: 0, usedAt: null }, now)).toBe(true);
    expect(codeUsable({ expiresAt: now, attempts: 0, usedAt: null }, now)).toBe(false);
    expect(codeUsable({ expiresAt: now + 1, attempts: 0, usedAt: now - 1 }, now)).toBe(false);
    expect(codeUsable({ expiresAt: now + 1, attempts: MAX_ATTEMPTS, usedAt: null }, now)).toBe(false);
  });
  it("the email carries the code and no link", () => {
    const m = codeEmail("314159");
    expect(m.text).toContain("\n314159\n");
    expect(m.text).not.toMatch(/https?:/);
  });
  it("a session is ten days from the last use, moved at most once every ten minutes", () => {
    expect(SESSION_MS).toBe(10 * 24 * 60 * 60 * 1000);
    const now = 1_000_000_000;
    expect(touchedEnd(now + 2 * 86_400_000, now)).toBe(now + SESSION_MS); // used after 8 quiet days: back to 10
    expect(touchedEnd(now + SESSION_MS - SESSION_TOUCH_MS, now)).toBe(now + SESSION_MS); // exactly 10 minutes: moved
    expect(touchedEnd(now + SESSION_MS - 60_000, now)).toBeNull(); // moved a minute ago: no write
  });
});

describe("safeNext (SPEC §15.10)", () => {
  it("keeps a news short link", () => {
    expect(safeNext("/n/Ab3x9Kq")).toBe("/n/Ab3x9Kq");
  });
  it("sends everything else to the dashboard, never off-site", () => {
    for (const bad of [undefined, null, 7, ["/n/Ab3x9Kq"], "", "/", "/n/short", "/n/Ab3x9Kq/x", "//evil.example/n/Ab3x9Kq", "https://evil.example", "/\\evil.example", "/n/Ab3x9Kq?x=1", " /n/Ab3x9Kq", "/n/Ab3x9K%"]) {
      expect(safeNext(bad)).toBe("/");
    }
  });
});

describe("who rejected a company", () => {
  const asha = { by: { name: "Asha Testwala", email: "asha.test@niveshaay.com" } };
  const ravi = { by: { name: "Ravi Testkar", email: "ravi.test@niveshaay.com" } };
  const team = { by: { name: "Team", email: TEAM_EMAIL } };

  it("is the latest rejection's person, only while the company is rejected", () => {
    expect(rejectedByOf("REJECTED", [asha, ravi])).toBe("Asha Testwala");
    expect(rejectedByOf("PIPELINE", [asha])).toBeNull();
    expect(rejectedByOf("INVESTED", [asha])).toBeNull();
    expect(rejectedByOf("REJECTED", [])).toBeNull();
  });

  it("names nobody for the shared Team user, and never falls back to an older rejection", () => {
    expect(rejectedByOf("REJECTED", [team, asha])).toBeNull();
  });
});
