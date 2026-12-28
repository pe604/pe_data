import "server-only";
import { db } from "@/lib/db";
import { fetchLogo, type Logos } from "./letterV3PdfDoc";

// Logos for the letter PDF, kept in FundingLogo (Prompt 19.1): fetched once a domain, reused by every later note
// and download. A domain with none is tried again after 30 days.
const RETRY_MS = 30 * 86_400_000;

export async function cachedLogos(domains: string[]): Promise<Logos> {
  const want = [...new Set(domains)];
  const out: Logos = new Map();
  if (!want.length) return out;
  const have = await db.fundingLogo.findMany({ where: { domain: { in: want } } });
  const fresh = new Map(have.filter((r) => r.png || Date.now() - r.fetchedAt.getTime() < RETRY_MS).map((r) => [r.domain, r.png ? Buffer.from(r.png) : null]));
  const missing = want.filter((d) => !fresh.has(d));
  const got = await Promise.all(missing.map(async (d) => [d, await fetchLogo(d)] as const));
  for (const [domain, png] of got) {
    const data = { png: png ? new Uint8Array(png) : null, fetchedAt: new Date() };
    await db.fundingLogo.upsert({ where: { domain }, create: { domain, ...data }, update: data }).catch(() => undefined);
  }
  for (const d of want) out.set(d, fresh.get(d) ?? got.find((g) => g[0] === d)?.[1] ?? null);
  return out;
}
