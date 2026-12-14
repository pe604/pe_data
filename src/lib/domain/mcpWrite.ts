// Owner-only write tools of the Claude connector (SPEC §18.4.2): who may write, and the plain words they answer with.
// Pure: no React, no Prisma, so it is unit-tested.

/** What a non-owner (or anyone the server can't confirm as an owner) gets back from a write tool. */
export const READ_ONLY_MESSAGE = "Read only: only the dashboard owner can make changes from Claude.";

/** Added to every history line a write tool makes, after the change ("… from P2 to P1, via Claude"). */
export const VIA_CLAUDE = "via Claude";

/** The write tools' names (SPEC §18.4.2). A call to one by a non-owner is refused before it reaches the MCP server. */
export const WRITE_TOOL_NAMES = ["set_priority", "assign", "set_stage", "set_sector_theme", "add_update"] as const;
export type WriteToolName = (typeof WRITE_TOOL_NAMES)[number];
export const isWriteTool = (name: unknown): name is WriteToolName => typeof name === "string" && (WRITE_TOOL_NAMES as readonly string[]).includes(name);

/** MCP_WRITE_OWNERS: comma-separated emails, trimmed and lower-cased; blanks and anything without an @ are dropped. */
export function parseOwners(raw: string | undefined | null): ReadonlySet<string> {
  return new Set(
    (raw ?? "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter((s) => /^[^\s@]+@[^\s@]+$/.test(s)),
  );
}

/** True only for a person on the sign-in list whose email is on the owner list. Never for the shared connector user. */
export function isOwner(owners: ReadonlySet<string>, user: { email: string; canLogin: boolean } | null | undefined): boolean {
  if (!user?.canLogin) return false;
  return owners.has(user.email.trim().toLowerCase());
}

/** Lower-case, trimmed, single-spaced: how names are compared. */
export const matchKey = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/** The one option whose key matches the input, case and spacing ignored; null when none does. */
export function pick<T>(options: readonly T[], input: string, keys: (o: T) => readonly string[]): T | null {
  const k = matchKey(input);
  return options.find((o) => keys(o).some((x) => matchKey(x) === k)) ?? null;
}

/** "Unknown sector: X. Choose from: A, B, C." A long list is cut with a count of the rest. */
export function choose(what: string, given: string, valid: readonly string[], max = 60): string {
  if (!valid.length) return `Unknown ${what}: ${given}. There are none to choose from.`;
  const shown = valid.slice(0, max).join(", ");
  const more = valid.length > max ? ` and ${valid.length - max} more` : "";
  return `Unknown ${what}: ${given}. Choose from: ${shown}${more}.`;
}

/** "No change: Priority is already P2." */
export const noChange = (field: string, value: string | null) => `No change: ${field} is already ${value ?? "empty"}.`;

/** A long update cut for its history line. */
export const shortText = (t: string, max = 80) => (t.length > max ? t.slice(0, max - 1) + "…" : t);
