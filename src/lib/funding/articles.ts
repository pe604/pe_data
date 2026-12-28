import "server-only";
import { articleText, googleNewsId, linkedDomains, openableUrl, publishedDate, staleArticle } from "@/lib/domain/fundingArticle";

// Opening the news articles behind a round (SPEC §15.16, 2026-12-13). Free: plain web requests. The text is only
// handed to the brief reader: never stored, never logged.

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const MAX_BYTES = 3_000_000;

/** GET with every redirect checked by openableUrl (at most 4 hops) and the body capped. Null on any failure. */
export async function getPage(raw: string): Promise<string | null> {
  let url = raw;
  for (let hop = 0; hop < 5; hop++) {
    const u = openableUrl(url);
    if (!u) return null;
    const res = await fetch(u, {
      redirect: "manual",
      headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml", "Accept-Language": "en-IN,en;q=0.9" },
      signal: AbortSignal.timeout(20_000),
    });
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get("location");
      if (!next) return null;
      url = new URL(next, u).toString();
      continue;
    }
    if (!res.ok || !(res.headers.get("content-type") ?? "").includes("html")) return null;
    const len = Number(res.headers.get("content-length") ?? 0);
    if (len > MAX_BYTES) return null;
    const text = await res.text();
    return text.length > MAX_BYTES ? text.slice(0, MAX_BYTES) : text;
  }
  return null;
}

/** A Google News link → the publisher's address, through Google's own decoding call. */
async function resolveGoogle(id: string): Promise<string | null> {
  const page = await getPage(`https://news.google.com/articles/${id}`);
  const sg = page?.match(/data-n-a-sg="([^"]+)"/)?.[1];
  const ts = page?.match(/data-n-a-ts="(\d+)"/)?.[1];
  if (!sg || !ts) return null;
  const req = [[["Fbv4je", `["garturlreq",[["X","X",["X","X"],null,null,1,1,"US:en",null,1,null,null,null,null,null,0,1],"X","X",1,[1,1,1],1,1,null,0,0,null,0],"${id}",${ts},"${sg}"]`]]];
  const res = await fetch("https://news.google.com/_/DotsSplashUi/data/batchexecute", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8", "User-Agent": UA },
    body: `f.req=${encodeURIComponent(JSON.stringify(req))}`,
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) return null;
  const m = (await res.text()).match(/\\"garturlres\\",\\"(.*?)\\"/);
  return m?.[1] ? m[1].replace(/\\\\u003d/g, "=").replace(/\\\\u0026/g, "&") : null;
}

export type Article = { outlet: string; url: string; text: string; links?: string[] };

/**
 * Up to `want` readable articles (500+ characters each) from a round's sources, in their stored order. Each source is
 * tried once; failures are skipped quietly (paywalls, blocks, timeouts). With `near` (the round's date), an article
 * published far from it is skipped: an old story about an earlier round must never feed this one (Prompt 19.1).
 */
export async function readArticles(sources: { outlet: string; url: string }[], want = 2, near?: string | Date, company?: string): Promise<Article[]> {
  const out: Article[] = [];
  // Direct links first: Google News links need a decoding call, and Google rate-limits a busy address (Prompt 19.1
  // found most of a week's Google links refused with its "unusual traffic" page).
  const ordered = [...sources.filter((s) => !googleNewsId(s.url)), ...sources.filter((s) => googleNewsId(s.url))];
  for (const s of ordered) {
    if (out.length >= want) break;
    try {
      const id = googleNewsId(s.url);
      const url = id ? await resolveGoogle(id) : s.url;
      if (!url || out.some((a) => a.url === url)) continue;
      const html = await getPage(url);
      if (html && near && staleArticle(publishedDate(html, url), near)) continue;
      const text = html ? articleText(html) : "";
      if (text.length >= 500) out.push({ outlet: s.outlet, url, text, ...(company && html ? { links: linkedDomains(html, company) } : {}) });
    } catch {
      // skip this source
    }
    await new Promise((r) => setTimeout(r, 500)); // gentle on the outlets
  }
  return out;
}
