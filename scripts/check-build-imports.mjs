// After `npm run build`: looks in the built server and browser chunks for a for-loop header that calls an imported
// function by its bare name (left unrewritten by the compiler, so it throws "<name> is not defined" at run time).
// Found 2026-12-14 in src/lib/funding/us.ts ("weekOf is not defined" on every worker run). Exits 1 on a hit.
// Usage: node scripts/check-build-imports.mjs [.next]
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const root = process.argv[2] ?? ".next";
const files = [];
const walk = (d) => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (p.endsWith(".js")) files.push(p);
  }
};
for (const sub of ["server", "static"]) {
  try {
    walk(join(root, sub));
  } catch {
    // not built
  }
}
if (!files.length) {
  console.error(`No built chunks under ${root}: run npm run build first.`);
  process.exit(2);
}

const hits = new Set();
for (const f of files) {
  const s = readFileSync(f, "utf8");
  // Names this chunk calls as imports: (0,x.name)
  const imported = new Set([...s.matchAll(/\(0,[A-Za-z_$][\w$]*\.([A-Za-z_$][\w$]*)\)/g)].map((m) => m[1]));
  for (const m of s.matchAll(/for\(/g)) {
    let i = m.index + 4;
    let depth = 1;
    const semis = [];
    while (i < s.length && depth) {
      const c = s[i];
      if (c === "(") depth++;
      else if (c === ")") depth--;
      else if (c === ";" && depth === 1) semis.push(i);
      i++;
    }
    if (semis.length !== 2) continue;
    // The update clause only: init and test run once per entry and were never seen broken.
    const update = s.slice(semis[1] + 1, i - 1);
    // Names declared in the loop header itself are local, not imports.
    for (const c of update.matchAll(/(^|[^.\w$])([A-Za-z_$][\w$]*)\(/g)) {
      if (imported.has(c[2])) hits.add(`${f}: ${s.slice(m.index, i).slice(0, 200)}`);
    }
  }
}
if (hits.size) {
  console.error(`An imported function is called bare in a for-loop header (it will throw "is not defined"):\n${[...hits].join("\n")}`);
  console.error("Move the step out of the header (e.g. loop over a list built by a helper).");
  process.exit(1);
}
console.log(`Checked ${files.length} built chunks: no bare imported calls in for-loop headers.`);
