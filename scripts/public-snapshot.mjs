// The public snapshot (the deploy step): copies a pe_data commit into a clone of the public repo, without the files that
// hold real portfolio figures, then fails if any of them, or any listed real figure, is in the snapshot.
// It doesn't commit or push: review `git -C <public> diff --stat`, then commit "Snapshot of pe_data main <sha>" and push.
// This script lists real figures, so it is itself never part of the snapshot.
//
//   node scripts/public-snapshot.mjs <pe_data clone> <public clone> [ref, default origin/main]
//   node scripts/public-snapshot.mjs --check <public clone>          (the check only)
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Never in the public repo: paths (a trailing "/" is a folder) and patterns. */
const EXCLUDED = [
  "docs/recipes/",
  "docs/business-map-spec.md",
  "docs/numbers-reader-plan.md",
  "docs/numbers-fixes-2026-12-10.md",
  "docs/HANDOVER.md",
  "HANDOVER.md",
  "scripts/public-snapshot.mjs",
  "thesis/",
  "backup/",
];
const EXCLUDED_RE = [/\.tmp\.mts$/, /(^|\/)\.env($|\.(?!example$))/];
const excluded = (p) => EXCLUDED.some((x) => (x.endsWith("/") ? p.startsWith(x) : p === x)) || EXCLUDED_RE.some((r) => r.test(p));

/** Real portfolio figures that must never appear (thousands commas optional). */
const FIGURES = ["39,146", "3,521", "74.2", "18,003", "74.21", "33,811", "38,022", "95,696", "10,031", "57,628", "27,665", "11,481", "2,186", "27,552", "23,792", "87,407"];
const figureRe = (f) => new RegExp(`(?<![\\w.,])${f.replace(/\./g, "\\.").replace(/,/g, ",?")}(?![\\d]|[.,]\\d)`);
const FIGURE_RES = FIGURES.map((f) => [f, figureRe(f)]);

const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
const list = (out) => out.split("\n").filter(Boolean);

function check(pub) {
  const problems = [];
  for (const x of EXCLUDED) if (existsSync(join(pub, x.replace(/\/$/, "")))) problems.push(`excluded path present: ${x}`);
  const files = list(git(pub, "ls-files", "--cached", "--others", "--exclude-standard"));
  for (const f of files) {
    if (excluded(f)) problems.push(`excluded file present: ${f}`);
    const p = join(pub, f);
    if (!existsSync(p)) continue;
    const buf = readFileSync(p);
    if (buf.includes(0)) continue; // binary
    const lines = buf.toString("utf8").split("\n");
    lines.forEach((line, i) => {
      for (const [f2, re] of FIGURE_RES) if (re.test(line)) problems.push(`real figure ${f2}: ${f}:${i + 1}`);
    });
  }
  return { files: files.length, problems };
}

function fail(problems) {
  console.error(`SNAPSHOT CHECK FAILED (${problems.length}):\n  ${problems.join("\n  ")}`);
  process.exit(1);
}

const args = process.argv.slice(2);
if (args[0] === "--check") {
  if (!args[1]) throw new Error("usage: --check <public clone>");
  const r = check(args[1]);
  if (r.problems.length) fail(r.problems);
  console.log(`Snapshot check passed: ${r.files} files, no excluded file, no listed figure.`);
  process.exit(0);
}

const [src, pub, ref = "origin/main"] = args;
if (!src || !pub) throw new Error("usage: node scripts/public-snapshot.mjs <pe_data clone> <public clone> [ref]");
if (git(pub, "status", "--porcelain").trim()) throw new Error("the public clone has uncommitted changes");
git(pub, "pull", "--ff-only");
const sha = git(src, "rev-parse", "--short", ref).trim();
const inPeData = new Set(list(git(src, "ls-tree", "-r", "--name-only", ref)));
if (inPeData.size < 50) throw new Error(`${ref} lists only ${inPeData.size} files: refusing to snapshot it`);
const keep = [...inPeData].filter((p) => !excluded(p));
const tmp = mkdtempSync(join(tmpdir(), "snap-"));
const tar = join(tmp, "snap.tar");
try {
  // The exclusions are pathspecs anchored at the top: a tar --exclude of "thesis" also dropped src/components/thesis/.
  const skip = EXCLUDED.map((x) => `:(top,exclude)${x.replace(/\/$/, "")}`);
  git(src, "-c", "core.autocrlf=false", "archive", "-o", tar, ref, "--", ".", ...skip, ":(top,exclude,glob)**/*.tmp.mts", ":(top,exclude,glob)**/.env");
  execFileSync("tar", ["-xf", tar, "-C", pub]);
} finally {
  rmSync(tar, { force: true }); // the one file this script made, then its empty folder: never a recursive delete
  rmdirSync(tmp);
}
// The only deletes in the deploy copy: tracked files on the exclusion list or absent from pe_data, one file per call,
// matched literally (a "[id]" in a path is not a pattern), never a folder (no -r), at most 50 per run.
const doomed = list(git(pub, "ls-files")).filter((p) => excluded(p) || !inPeData.has(p));
if (doomed.length > 50) throw new Error(`refusing to delete ${doomed.length} files in one run:\n  ${doomed.join("\n  ")}`);
for (const p of doomed) git(pub, "--literal-pathspecs", "rm", "-q", "--", p);
const stale = doomed;
const r = check(pub);
if (r.problems.length) fail(r.problems);
console.log(`Snapshot of ${ref} (${sha}) copied: ${keep.length} files, ${stale.length} removed${stale.length ? ` (${stale.join(", ")})` : ""}.`);
console.log(`Check passed. Next: git -C ${pub} add -A; review the diff; commit "Snapshot of pe_data main ${sha}: …"; push.`);
