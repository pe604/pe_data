// Reading a news article's text from its page (SPEC §15.16, 2026-12-13). Pure: no fetching here.

const ENTITIES: Record<string, string> = { nbsp: " ", amp: "&", quot: '"', apos: "'", rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', ndash: "–", mdash: "–", hellip: "…", rupee: "₹" };
const decode = (s: string) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&([a-z]+);/gi, (m, e: string) => ENTITIES[e.toLowerCase()] ?? " ");
const strip = (h: string) =>
  decode(h.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();

/** The first articleBody of 300+ characters anywhere in a JSON-LD value. */
export function bodyIn(x: unknown, depth = 0): string | null {
  if (!x || typeof x !== "object" || depth > 6) return null;
  if (Array.isArray(x)) {
    for (const y of x) {
      const r = bodyIn(y, depth + 1);
      if (r) return r;
    }
    return null;
  }
  const o = x as Record<string, unknown>;
  if (typeof o.articleBody === "string" && o.articleBody.length >= 300) return o.articleBody;
  for (const v of Object.values(o)) {
    const r = bodyIn(v, depth + 1);
    if (r) return r;
  }
  return null;
}

/**
 * An article's text: the page's JSON-LD articleBody when it has one (most Indian news sites do), else its paragraphs
 * of 60+ characters. At most `max` characters.
 */
/** A news page's JSON-LD articleBody as plain text, or null when it has none (an event page, most often). */
export function articleBody(html: string, max = 8000): string | null {
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const body = bodyIn(JSON.parse(m[1] ?? ""));
      if (body) return strip(body).slice(0, max);
    } catch {
      // not valid JSON: try the next block
    }
  }
  return null;
}

export function articleText(html: string, max = 8000): string {
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const body = bodyIn(JSON.parse(m[1] ?? ""));
      if (body) return strip(body).slice(0, max);
    } catch {
      // not valid JSON: try the next block
    }
  }
  return [...html.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)]
    .map((m) => strip(m[1] ?? ""))
    .filter((p) => p.length >= 60)
    .join("\n")
    .slice(0, max);
}

/**
 * A public web address the server may open: http(s), a host name with a dot, no IP address, no local or internal
 * name, default port. Keeps a news link from reaching the server's own network.
 */
export function openableUrl(raw: string): URL | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (u.port || u.username || u.password) return null;
  const h = u.hostname.toLowerCase();
  if (!h.includes(".") || /^[\d.]+$/.test(h) || h.includes(":") || h.startsWith("[")) return null;
  if (/(^|\.)(localhost|local|internal|intranet|lan|home|corp)$/.test(h) || h.endsWith(".easypanel.host")) return null;
  return u;
}

/** The article id in a Google News link, or null for a publisher's own link. */
export const googleNewsId = (url: string) => url.match(/^https:\/\/news\.google\.com\/(?:rss\/)?articles\/([A-Za-z0-9_-]+)/)?.[1] ?? null;
