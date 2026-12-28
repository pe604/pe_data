// No "server-only" here: the preview script draws the PDF in a process without the react-server condition, which
// React's renderers need. The app imports it through letterV3Pdf.ts, which is server-only.
import path from "node:path";
import { Fragment, type ReactNode } from "react";
import type * as RP from "@react-pdf/renderer";

// The PDF library is loaded with import() when a PDF is drawn, and its elements are named by the strings it uses for
// them (@react-pdf/primitives): a static import pulls in a subpath that exports "import" only, which scripts run
// under tsx cannot require.
const Circle = "CIRCLE" as unknown as typeof RP.Circle;
const Document = "DOCUMENT" as unknown as typeof RP.Document;
const Image = "IMAGE" as unknown as typeof RP.Image;
const Line = "LINE" as unknown as typeof RP.Line;
const Link = "LINK" as unknown as typeof RP.Link;
const Page = "PAGE" as unknown as typeof RP.Page;
const Path = "PATH" as unknown as typeof RP.Path;
const Polygon = "POLYGON" as unknown as typeof RP.Polygon;
const Polyline = "POLYLINE" as unknown as typeof RP.Polyline;
const Rect = "RECT" as unknown as typeof RP.Rect;
const Svg = "SVG" as unknown as typeof RP.Svg;
const Text = "TEXT" as unknown as typeof RP.Text;
const View = "VIEW" as unknown as typeof RP.View;
type Styles = RP.Styles;
import { ICON_NODES } from "./letterIconNodes";
import type {
  EarlierBox,
  LetterV3,
  RoundRow,
  Tile,
} from "@/lib/domain/fundingV3View";
import { openableUrl } from "@/lib/domain/fundingArticle";

// The weekly note and the monthly letter, v3, as an A4 PDF (SPEC §15.16.3, part C): the same stored page as the tab.
// A document, so fixed colours (the app's light tokens). Nothing behind a click: open tables, labelled charts. Cards,
// tiles, charts, boxes and table rows never split across pages; page 1 stands alone and each appendix part starts a
// new page; a footer on every page.

const FONTS = path.join(process.cwd(), "assets", "fonts");
const WEIGHTS = [400, 500, 600, 700] as const;
/**
 * The font files the PDF uses. Plex's Latin set has no ₹ (U+20B9), so the extended Latin set (same face, OFL,
 * bundled) follows it in every text style: react-pdf takes each character from the first font that has it.
 */
export const PDF_FONT_FILES = {
  Plex: WEIGHTS.map((w) => path.join(FONTS, `plex-${w}.woff`)),
  PlexExt: WEIGHTS.map((w) => path.join(FONTS, `plex-ext-${w}.woff`)),
};
export const PDF_FONT_STACK = ["Plex", "PlexExt"];
let registered = false;
export function registerFonts(Font: typeof RP.Font) {
  if (registered) return;
  for (const [family, files] of Object.entries(PDF_FONT_FILES))
    Font.register({ family, fonts: files.map((src, i) => ({ src, fontWeight: WEIGHTS[i] })) });
  Font.registerHyphenationCallback((w) => [w]);
  registered = true;
}

/** The app's light tokens (globals.css) and the sector colours (--fs-*), fixed for print. */
const C = {
  ink: "#0D2121",
  ink2: "#2D4544",
  muted: "#536B6A",
  rule: "#D5E1DE",
  tint: "#F1F6F5",
  tint2: "#DCEFEB",
  green: "#0F5C58",
  white: "#FFFFFF",
  gold: "#85620C",
  goldSoft: "#F6EDD2",
  brick: "#A3341F",
  brickSoft: "#F8E4DE",
  in: "#00806A",
  us: "#B07F22",
  grey: "#D5E1DE",
};
const FS: Record<string, string> = {
  ai: "#5B5BD6",
  fin: "#0B7A75",
  con: "#D9480F",
  hc: "#C2255C",
  en: "#A77B00",
  ev: "#2B8A3E",
  dt: "#1C64B4",
  def: "#4D6B2F",
  mfg: "#495A6B",
  log: "#C92A2A",
  agri: "#5C940D",
  edu: "#9C36B5",
  re: "#8B5E34",
  med: "#0C8599",
  oth: "#6C757D",
  x1: "#6741D9",
  x2: "#087F5B",
  x3: "#A61E4D",
  x4: "#364FC7",
};
const fs = (slug: string) => FS[slug] ?? FS.oth ?? "#6C757D";
/** A 15% tint of a colour on white. */
function tint(hex: string, a = 0.15): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number) =>
    Math.round(255 - (255 - v) * a)
      .toString(16)
      .padStart(2, "0");
  return `#${ch((n >> 16) & 255)}${ch((n >> 8) & 255)}${ch(n & 255)}`;
}
const money = (u: number) =>
  u >= 1000
    ? `$${(u / 1000).toFixed(2).replace(/0$/, "")}bn`
    : u >= 100
      ? `$${Math.round(u)}M`
      : `$${Math.round(u * 10) / 10}M`;

const s = {
  page: {
    fontFamily: PDF_FONT_STACK,
    fontSize: 8.4,
    color: C.ink,
    paddingTop: 24,
    paddingBottom: 36,
    paddingHorizontal: 30,
    lineHeight: 1.38,
  },
  mast: {
    backgroundColor: C.green,
    color: C.white,
    paddingVertical: 5,
    paddingHorizontal: 10,
    flexDirection: "row",
    gap: 8,
    marginBottom: 7,
    borderRadius: 4,
    fontSize: 8.4,
  },
  foot: {
    // From the top, not the bottom: with the page's lineHeight, react-pdf 4.9 drops a fixed footer placed by `bottom`
    // (Prompt 19.1 found no footer on any page). A4 is 841.9pt tall; this sits 16pt above its edge.
    position: "absolute",
    top: 816,
    left: 32,
    right: 32,
    flexDirection: "row",
    justifyContent: "space-between",
    fontSize: 7,
    color: C.muted,
  },
  eye: {
    fontSize: 7,
    fontWeight: 600,
    letterSpacing: 1,
    color: C.green,
    textTransform: "uppercase",
    marginBottom: 4,
  },
  h1: { fontSize: 17, fontWeight: 700, lineHeight: 1.15, marginBottom: 4 },
  h2: { fontSize: 15, fontWeight: 700, marginBottom: 4 },
  h3: { fontSize: 11.5, fontWeight: 700, marginBottom: 3 },
  stand: { fontSize: 8.8, color: C.ink2, marginBottom: 6 },
  co: { fontWeight: 600, color: C.ink, textDecoration: "underline" },
  muted: { color: C.muted },
  panel: { backgroundColor: C.tint, borderRadius: 6, padding: 7 },
  box: {
    backgroundColor: C.tint,
    borderRadius: 6,
    paddingVertical: 4,
    paddingLeft: 22,
    paddingRight: 6,
    marginBottom: 3,
    position: "relative",
    fontSize: 7.8,
  },
  boxN: {
    position: "absolute",
    left: 5,
    top: 4,
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: C.green,
    alignItems: "center",
    justifyContent: "center",
  },
  card: {
    borderWidth: 1,
    borderColor: C.rule,
    borderTopWidth: 3,
    borderRadius: 6,
    padding: 5,
    backgroundColor: C.white,
  },
  th: {
    fontSize: 6.5,
    fontWeight: 600,
    letterSpacing: 0.6,
    color: C.muted,
    textTransform: "uppercase",
  },
  tr: {
    flexDirection: "row",
    borderBottomWidth: 0.6,
    borderBottomColor: C.rule,
    paddingVertical: 3.5,
    alignItems: "center",
  },
  chart: {
    borderWidth: 1,
    borderColor: C.rule,
    borderRadius: 6,
    padding: 8,
    marginBottom: 8,
  },
  cap: { fontSize: 6.8, color: C.muted, marginTop: 3 },
  pill: {
    fontSize: 7,
    backgroundColor: C.tint,
    color: C.muted,
    borderRadius: 8,
    paddingHorizontal: 5,
    paddingVertical: 1,
    marginRight: 3,
  },
} satisfies Styles;
/** The page and footer styles, for the footer test (Prompt 19.1). */
export const PAGE_STYLES = { page: s.page, foot: s.foot };

// ─── Icons: Lucide's own shapes (letterIconNodes.ts) ───

type Part = { tag: string; a: Record<string, string> };
const iconParts = (name: string): Part[] =>
  (ICON_NODES[name] ?? ICON_NODES.shapes ?? []).map(([tag, a]) => ({ tag, a }));
function PIcon({
  name,
  size,
  color,
}: {
  name: string;
  size: number;
  color: string;
}) {
  const st = { stroke: color, strokeWidth: 2, fill: "none" } as const;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {iconParts(name).map((p, i) => {
        const n = (k: string) => Number(p.a[k] ?? 0);
        if (p.tag === "path")
          return (
            <Path
              key={i}
              d={p.a.d ?? ""}
              {...st}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          );
        if (p.tag === "circle")
          return (
            <Circle key={i} cx={n("cx")} cy={n("cy")} r={n("r")} {...st} />
          );
        if (p.tag === "rect")
          return (
            <Rect
              key={i}
              x={n("x")}
              y={n("y")}
              width={n("width")}
              height={n("height")}
              rx={n("rx")}
              {...st}
            />
          );
        if (p.tag === "line")
          return (
            <Line
              key={i}
              x1={n("x1")}
              y1={n("y1")}
              x2={n("x2")}
              y2={n("y2")}
              {...st}
              strokeLinecap="round"
            />
          );
        if (p.tag === "polyline")
          return (
            <Polyline
              key={i}
              points={p.a.points ?? ""}
              {...st}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          );
        if (p.tag === "polygon")
          return (
            <Polygon
              key={i}
              points={p.a.points ?? ""}
              {...st}
              strokeLinejoin="round"
            />
          );
        return null;
      })}
    </Svg>
  );
}
function Chip({
  icon,
  slug,
  size = 16,
  colour,
}: {
  icon: string;
  slug: string;
  size?: number;
  colour?: string;
}) {
  const c = colour ?? fs(slug);
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.28,
        backgroundColor: tint(c),
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <PIcon name={icon} size={Math.round(size * 0.6)} color={c} />
    </View>
  );
}

// ─── Logos: fetched on the server, 3 seconds each, as PNG; a monogram otherwise (Prompt 19.1) ───

export type Logos = Map<string, Buffer | null>;
const isPng = (b: Buffer) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
const isJpg = (b: Buffer) => b[0] === 0xff && b[1] === 0xd8;
/**
 * A company's logo from its own domain, as PNG bytes, or null. Redirects are followed here, on the server: react-pdf's
 * own image loader does not follow Google's 301 reliably, which left every logo a monogram. Anything that is not PNG
 * or JPEG is converted with sharp; Google's "not found" answer (an error status) and tiny blanks give null.
 */
export async function fetchLogo(domain: string): Promise<Buffer | null> {
  const u = openableUrl(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`);
  if (!u) return null;
  try {
    const res = await fetch(u, { redirect: "follow", signal: AbortSignal.timeout(3000) });
    if (!res.ok) return null;
    let buf: Buffer = Buffer.from(await res.arrayBuffer());
    if (buf.length < 300) return null;
    if (!isPng(buf) && !isJpg(buf)) {
      const sharp = (await import("sharp")).default;
      buf = await sharp(buf).png().toBuffer();
    }
    return buf;
  } catch {
    return null;
  }
}
async function fetchLogos(domains: string[]): Promise<Logos> {
  const out: Logos = new Map();
  await Promise.all([...new Set(domains)].map(async (d) => out.set(d, await fetchLogo(d))));
  return out;
}
/** Every company domain the page shows, for the logo lookup. */
export function letterDomains(d: LetterV3): string[] {
  const rows: { domain: string | null }[] = [
    ...d.picks.map((p) => p.row),
    ...d.passed.map((p) => p.row),
    ...d.pipeline.map((p) => p.row),
    ...d.sectors.flatMap((x) => [...x.rounds, ...(x.earlier?.cards ?? [])]),
    ...(d.everythingElse?.rounds ?? []),
    ...(d.us ? [...d.us.picks.map((p) => p.row), ...d.us.lessons.flatMap((l) => [...l.companies, ...(l.echo?.cards ?? [])])] : []),
  ];
  return [...new Set(rows.flatMap((r) => (r.domain ? [r.domain] : [])))];
}
const initials = (name: string) =>
  name
    .replace(/[^A-Za-z0-9 ]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("") || "?";
function PLogo({
  row,
  size,
  logos,
}: {
  row: Pick<RoundRow, "company" | "domain" | "slug">;
  size: number;
  logos: Logos;
}) {
  const img = row.domain ? logos.get(row.domain) : null;
  if (img)
    return (
      <View
        style={{
          width: size,
          height: size,
          borderRadius: 4,
          borderWidth: 0.8,
          borderColor: C.rule,
          backgroundColor: C.white,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {/* eslint-disable-next-line jsx-a11y/alt-text -- a react-pdf Image, not an HTML img: PDFs carry no alt text */}
        <Image
          src={{ data: img, format: img[0] === 0x89 ? "png" : "jpg" }}
          style={{ width: size * 0.8, height: size * 0.8 }}
        />
      </View>
    );
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: 4,
        backgroundColor: fs(row.slug),
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text style={{ color: C.white, fontSize: size / 3, fontWeight: 700 }}>
        {initials(row.company)}
      </Text>
    </View>
  );
}

/** Prose with [[Company]] markers as links. */
function Rich({
  text,
  links,
  style,
}: {
  text: string;
  links: Record<string, string>;
  style?: Styles[string];
}) {
  return (
    <Text style={style}>
      {text
        .split(/(\[\[[^\]]+\]\])/)
        .filter(Boolean)
        .map((p, i) => {
          const m = /^\[\[([^\]]+)\]\]$/.exec(p);
          if (!m) return <Fragment key={i}>{p}</Fragment>;
          const href = links[m[1] as string];
          return href ? (
            <Link key={i} src={href} style={s.co}>
              {m[1]}
            </Link>
          ) : (
            <Text key={i} style={{ fontWeight: 600 }}>
              {m[1]}
            </Text>
          );
        })}
    </Text>
  );
}

function Tiles({ tiles, us }: { tiles: Tile[]; us?: boolean }) {
  const c = us ? C.us : C.green;
  return (
    <View style={{ flexDirection: "row", gap: 6 }}>
      {tiles.map((t, i) => (
        <View
          key={i}
          wrap={false}
          style={{
            flex: 1,
            flexDirection: "row",
            gap: 5,
            borderWidth: 1,
            borderColor: C.rule,
            borderRadius: 6,
            padding: 5,
            backgroundColor: C.white,
          }}
        >
          <Chip icon={t.icon} slug="oth" size={22} colour={c} />
          <View style={{ flex: 1 }}>
            <Text
              style={{
                fontSize: 6.1,
                fontWeight: 600,
                letterSpacing: 0.5,
                color: C.muted,
                textTransform: "uppercase",
                lineHeight: 1.25,
              }}
            >
              {t.label}
            </Text>
            <Text
              style={{
                fontSize: 13,
                fontWeight: 700,
                color: c,
                lineHeight: 1.2,
                marginTop: 1,
                marginBottom: 1,
              }}
            >
              {t.value}
            </Text>
            <Text style={{ fontSize: 6.6, color: C.muted, lineHeight: 1.25 }}>
              {t.note}
            </Text>
          </View>
        </View>
      ))}
    </View>
  );
}

function Boxes({
  items,
  links,
}: {
  items: { lead?: string; text: string }[];
  links: Record<string, string>;
}) {
  return (
    <View>
      {items.map((x, i) => (
        <View key={i} style={s.box} wrap={false}>
          <View style={s.boxN}>
            <Text
              style={{
                color: C.white,
                fontSize: 6.5,
                fontWeight: 700,
                lineHeight: 1,
              }}
            >
              {i + 1}
            </Text>
          </View>
          <Text>
            {x.lead ? (
              <Text style={{ fontWeight: 700 }}>{x.lead}. </Text>
            ) : null}
            <Rich text={x.text} links={links} />
          </Text>
        </View>
      ))}
    </View>
  );
}

function Earlier({
  box,
  title,
  links,
  logos,
}: {
  box: EarlierBox;
  title: string;
  links: Record<string, string>;
  logos: Logos;
}) {
  return (
    <View wrap={false} style={[s.panel, { marginVertical: 5 }]}>
      <View
        style={{
          flexDirection: "row",
          gap: 4,
          alignItems: "center",
          marginBottom: 4,
        }}
      >
        <PIcon
          name={title === "In India so far" ? "globe" : "history"}
          size={10}
          color={C.green}
        />
        <Text style={[s.eye, { marginBottom: 0 }]}>{title}</Text>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
        {box.cards.map((c) => (
          <View
            key={c.id}
            style={{
              width: "24%",
              flexDirection: "row",
              gap: 4,
              backgroundColor: C.white,
              borderWidth: 0.8,
              borderColor: C.rule,
              borderRadius: 5,
              padding: 4,
            }}
          >
            <PLogo row={c} size={18} logos={logos} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 6.3, color: C.muted, fontWeight: 600 }}>
                {c.when}
              </Text>
              <Text style={{ fontSize: 7.6, fontWeight: 700 }}>
                {c.company}
              </Text>
              <Text style={{ fontSize: 6.8, color: C.muted }}>
                {c.whatHappened}
              </Text>
            </View>
          </View>
        ))}
      </View>
      {box.note ? (
        <Rich
          text={box.note}
          links={links}
          style={{ fontSize: 7.6, marginTop: 4 }}
        />
      ) : null}
    </View>
  );
}

const W = { co: "46%", rd: "18%", amt: "12%", lead: "24%" };
function Rounds({
  rows,
  label,
  logos,
}: {
  rows: RoundRow[];
  label: string;
  logos: Logos;
}) {
  return (
    <View style={{ marginTop: 4 }}>
      {rows.map((r, i) => (
        <View key={r.id} wrap={false}>
          {/* The table's head travels with its first row: never alone at the foot of a page. */}
          {i === 0 && (
            <>
              <Text style={[s.th, { marginBottom: 2 }]}>{label}</Text>
              <View style={[s.tr, { paddingVertical: 2 }]}>
                <Text style={[s.th, { width: W.co }]}>Company</Text>
                <Text style={[s.th, { width: W.rd }]}>Round</Text>
                <Text
                  style={[
                    s.th,
                    { width: W.amt, textAlign: "right", paddingRight: 8 },
                  ]}
                >
                  US$
                </Text>
                <Text style={[s.th, { width: W.lead }]}>Lead</Text>
              </View>
            </>
          )}
          <View style={s.tr}>
            <View
              style={{
                width: W.co,
                flexDirection: "row",
                gap: 5,
                alignItems: "center",
                paddingRight: 4,
              }}
            >
              <PLogo row={r} size={16} logos={logos} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 8 }}>
                  {r.url ? (
                    <Link src={r.url} style={s.co}>
                      {r.company}
                    </Link>
                  ) : (
                    <Text style={{ fontWeight: 600 }}>{r.company}</Text>
                  )}
                  {r.kind !== "EQUITY" ? (
                    <Text style={{ color: C.muted, fontSize: 6.8 }}>
                      {" "}
                      {r.kind === "ACQUISITION" ? "acquisition" : "debt"}
                    </Text>
                  ) : null}
                  {r.flag ? (
                    <Text style={{ color: C.brick, fontSize: 6.8 }}>
                      {" "}
                      {r.flag}
                    </Text>
                  ) : null}
                </Text>
                {r.what ? (
                  <Text style={{ fontSize: 6.8, color: C.muted }}>
                    {r.what}
                  </Text>
                ) : null}
              </View>
            </View>
            <Text style={{ width: W.rd, fontSize: 7.8 }}>{r.round}</Text>
            <Text
              style={{
                width: W.amt,
                fontSize: 7.8,
                textAlign: "right",
                paddingRight: 8,
              }}
            >
              {r.amount}
            </Text>
            <Text style={{ width: W.lead, fontSize: 7.8 }}>{r.lead}</Text>
          </View>
        </View>
      ))}
    </View>
  );
}

function Bars({ bars, us }: { bars: LetterV3["bars"]; us?: boolean }) {
  const max = Math.max(1, ...bars.map((b) => b.amount));
  return (
    <View>
      {bars.map((b) => (
        <View
          key={b.name}
          style={[s.tr, { paddingVertical: 2.2 }]}
          wrap={false}
        >
          <View
            style={{
              width: "40%",
              flexDirection: "row",
              gap: 5,
              alignItems: "center",
            }}
          >
            <Chip icon={b.icon} slug={b.slug} size={12} />
            <Text style={{ fontSize: 7.6 }}>{b.name}</Text>
          </View>
          <Text
            style={{
              width: "6%",
              fontSize: 7.6,
              textAlign: "right",
              paddingRight: 6,
            }}
          >
            {b.count}
          </Text>
          <View
            style={{
              width: "54%",
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
            }}
          >
            <View
              style={{
                width: `${Math.max(1, (b.amount / max) * 72)}%`,
                height: 6,
                backgroundColor: us ? C.us : C.in,
                borderTopRightRadius: 2,
                borderBottomRightRadius: 2,
              }}
            />
            <Text style={{ fontSize: 7.2, fontWeight: 600 }}>
              {money(b.amount)}
              <Text style={{ color: C.muted, fontWeight: 400 }}>
                {" "}
                {b.share > 0 && b.share < 1 ? "<1" : Math.round(b.share)}%
              </Text>
            </Text>
          </View>
        </View>
      ))}
    </View>
  );
}

function Trend({ d }: { d: LetterV3 }) {
  const H = 90;
  const max = Math.max(1, ...d.trend.map((t) => t.total)) * 1.1;
  return (
    <View style={{ position: "relative", height: H + 30 }}>
      {d.avg4 != null && (
        <View
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            top: 12 + H - (d.avg4 / max) * H,
            borderTopWidth: 0.8,
            borderTopColor: C.ink,
            borderStyle: "dashed",
          }}
        />
      )}
      <View
        style={{ flexDirection: "row", alignItems: "flex-end", height: H + 12 }}
      >
        {d.trend.map((t, i) => (
          <View
            key={i}
            style={{ flex: 1, alignItems: "center", paddingHorizontal: 3 }}
          >
            <Text
              style={{
                fontSize: 6.3,
                fontWeight: t.current ? 700 : 400,
                color: t.current ? C.ink : C.muted,
                marginBottom: 1,
              }}
            >
              {money(t.total)}
            </Text>
            <View
              style={{
                width: "100%",
                height: Math.max(1.5, (t.total / max) * H),
                backgroundColor: t.current ? C.in : C.grey,
                borderTopLeftRadius: 2,
                borderTopRightRadius: 2,
              }}
            />
          </View>
        ))}
      </View>
      <View style={{ flexDirection: "row" }}>
        {d.trend.map((t, i) => (
          <View key={i} style={{ flex: 1, alignItems: "center" }}>
            <Text style={{ fontSize: 6.3, color: C.muted }}>{t.label}</Text>
            <Text style={{ fontSize: 5.8, color: C.muted }}>
              {t.count} rounds
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function Dots({ d }: { d: LetterV3 }) {
  const Wd = 500,
    H = 86,
    L = 40,
    cy = 54;
  const lo = Math.log10(0.5),
    hi = Math.log10(Math.max(150, ...d.dots.map((x) => x.amount * 1.2)));
  const x = (v: number) =>
    L + ((Wd - L - 10) * (Math.log10(Math.max(0.5, v)) - lo)) / (hi - lo);
  const used: Record<number, number> = {};
  const top3 = [...d.dots].sort((a, b) => b.amount - a.amount).slice(0, 3);
  const ticks = [1, 10, 100, 1000].filter((v) => Math.log10(v) <= hi);
  return (
    <View style={{ position: "relative", width: Wd, height: H + 14 }}>
      <Svg width={Wd} height={H} viewBox={`0 0 ${Wd} ${H}`}>
        {ticks.map((v) => (
          <Line
            key={v}
            x1={x(v)}
            x2={x(v)}
            y1={4}
            y2={H - 4}
            stroke={C.rule}
            strokeWidth={0.6}
          />
        ))}
        {[...d.dots]
          .sort((a, b) => a.amount - b.amount)
          .map((p, i) => {
            const px = x(p.amount);
            const bin = Math.round(px / 6);
            const k = (used[bin] = (used[bin] ?? 0) + 1);
            const off = (k % 2 ? 1 : -1) * (Math.floor(k / 2) % 4) * 5;
            return (
              <Circle
                key={i}
                cx={px}
                cy={cy + off}
                r={3}
                fill={C.in}
                stroke={C.white}
                strokeWidth={1}
              />
            );
          })}
        {d.median != null && (
          <Line
            x1={x(d.median)}
            x2={x(d.median)}
            y1={cy - 14}
            y2={cy + 14}
            stroke={C.ink}
            strokeWidth={1.2}
          />
        )}
        {top3.map((p, i) => (
          <Line
            key={p.company}
            x1={x(p.amount)}
            x2={x(p.amount)}
            y1={cy - 5}
            y2={8 + i * 11}
            stroke={C.muted}
            strokeWidth={0.5}
          />
        ))}
      </Svg>
      <Text
        style={{ position: "absolute", left: 0, top: cy - 5, fontSize: 7.5 }}
      >
        India
      </Text>
      {ticks.map((v) => (
        <Text
          key={v}
          style={{
            position: "absolute",
            left: x(v) - 14,
            width: 28,
            top: H,
            fontSize: 6.3,
            color: C.muted,
            textAlign: "center",
          }}
        >
          {v >= 1000 ? "$1bn" : `$${v}M`}
        </Text>
      ))}
      {d.median != null && (
        <Text
          style={{
            position: "absolute",
            left: x(d.median) - 40,
            width: 80,
            top: cy + 15,
            fontSize: 6.3,
            color: C.muted,
            textAlign: "center",
          }}
        >
          median {money(d.median)}
        </Text>
      )}
      {top3.map((p, i) => (
        <Text
          key={p.company}
          style={{
            position: "absolute",
            left: x(p.amount) - 182,
            width: 180,
            top: 3 + i * 11,
            fontSize: 6.3,
            color: C.ink2,
            textAlign: "right",
          }}
        >
          {p.company}, {money(p.amount)}
        </Text>
      ))}
    </View>
  );
}

function Line6({
  points,
  us,
}: {
  points: { label: string; total: number }[];
  us?: boolean;
}) {
  const max = Math.max(1, ...points.map((p) => p.total)) * 1.1;
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-end", height: 76 }}>
      {points.map((p, i) => (
        <View key={i} style={{ flex: 1, alignItems: "center" }}>
          <Text style={{ fontSize: 6.3, color: C.muted }}>
            {money(p.total)}
          </Text>
          <View
            style={{
              width: us ? 7 : 8,
              height: us ? 7 : 8,
              backgroundColor: us ? C.us : C.in,
              borderRadius: us ? 0 : 4,
              transform: us ? "rotate(45deg)" : undefined,
              marginBottom: (p.total / max) * 46,
            }}
          />
          <Text style={{ fontSize: 6.3, color: C.muted }}>{p.label}</Text>
        </View>
      ))}
    </View>
  );
}

function Card({
  row,
  children,
  logos,
  wide,
}: {
  row: RoundRow;
  children: ReactNode;
  logos: Logos;
  wide?: boolean;
}) {
  return (
    <View
      wrap={false}
      style={[
        s.card,
        { borderTopColor: fs(row.slug), width: wide ? "32.5%" : "19.3%" },
      ]}
    >
      <View
        style={{
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: 3,
        }}
      >
        <PLogo row={row} size={wide ? 24 : 20} logos={logos} />
        <Text style={{ fontSize: wide ? 13 : 11.5, fontWeight: 700 }}>
          {row.amount === "undisclosed" ? "Undisclosed" : row.amount}
        </Text>
      </View>
      {children}
    </View>
  );
}

function Foot({ d }: { d: LetterV3 }) {
  return (
    <View style={s.foot} fixed>
      <Text>
        Niveshaay PE Desk, {d.footer}
        {d.shared ? ". From public news reports, not investment advice" : ""}
      </Text>
      <Text
        render={({ pageNumber }) =>
          `${d.shared ? "" : "Confidential | "}${pageNumber}`
        }
      />
    </View>
  );
}

/** `k` scales the round-to-know text up a step when page 1 would leave space at the bottom (Prompt 19.1). */
function Letter({ d, logos, k = 1 }: { d: LetterV3; logos: Logos; k?: number }) {
  const L = d.links;
  const week = d.kind === "WEEK";
  const lesson1 = d.us?.lessons[0];
  const per = week ? "week" : "month";
  return (
    <Document
      title={`Niveshaay ${week ? "weekly funding note" : "funding letter"}, ${d.label}`}
      author="Niveshaay"
    >
      {/* Page 1 stands alone */}
      <Page size="A4" style={s.page}>
        <Foot d={d} />
        <View style={s.mast}>
          <Text style={{ fontWeight: 700 }}>Niveshaay PE Desk</Text>
          <Text style={{ opacity: 0.8 }}>Funding</Text>
        </View>
        <Text style={s.eye}>
          {week ? "Weekly funding note" : "Monthly funding letter"}, {d.label}
        </Text>
        <Rich text={d.headline} links={L} style={s.h1} />
        <Rich text={d.standfirst} links={L} style={s.stand} />
        <Tiles tiles={d.tiles} />
        {d.unchecked.length > 0 && (
          <Text style={{ fontSize: 7, color: C.brick, marginTop: 4 }}>
            {d.unchecked.length} sentence{d.unchecked.length === 1 ? "" : "s"}{" "}
            failed the figure check and{" "}
            {d.unchecked.length === 1 ? "was" : "were"} left out.
          </Text>
        )}
        <View style={{ flexDirection: "row", gap: 12, marginTop: 7 }}>
          <View style={{ flex: 1.25 }}>
            <Text style={s.eye}>The argument</Text>
            {d.argument.map((p, i) => (
              <Rich
                key={i}
                text={p}
                links={L}
                style={{ fontSize: 8.1, marginBottom: 4 }}
              />
            ))}
          </View>
          {d.forUs.length > 0 && (
            <View style={{ flex: 1 }}>
              <Text style={s.eye}>For us: three actions</Text>
              <Boxes
                items={d.forUs.map((f) => ({ lead: f.label, text: f.text }))}
                links={L}
              />
            </View>
          )}
        </View>
        {d.picks.length > 0 && (
          <>
            <Text style={[s.eye, { marginTop: 6 }]}>Rounds to know</Text>
            <View style={{ flexDirection: "row", gap: 4 }}>
              {d.picks.map((p) => (
                <Card key={p.row.id} row={p.row} logos={logos}>
                  <Text style={{ fontSize: 8.6 * k, fontWeight: 700 }}>
                    {p.row.url ? (
                      <Link src={p.row.url} style={s.co}>
                        {p.row.company}
                      </Link>
                    ) : (
                      p.row.company
                    )}
                  </Text>
                  <Text style={{ fontSize: 6.6 * k, color: C.muted }}>
                    {p.row.round}
                    {p.row.lead ? `, led by ${p.row.lead}` : ""}
                  </Text>
                  {/* Two lines at most, the same height on every card (Prompt 19.1). */}
                  <Text
                    style={{
                      fontSize: 6.4 * k,
                      lineHeight: 1.3,
                      minHeight: 6.4 * k * 1.3 * 2 + 4,
                      maxLines: 2,
                      textOverflow: "ellipsis",
                      color: C.green,
                      backgroundColor: C.tint,
                      borderRadius: 3,
                      padding: 2,
                      marginVertical: 2,
                    }}
                  >
                    {p.price}
                  </Text>
                  <View
                    style={{
                      borderLeftWidth: 1.5,
                      borderLeftColor: fs(p.row.slug),
                      paddingLeft: 3,
                      marginBottom: 2,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 5.6 * k,
                        color: C.muted,
                        fontWeight: 700,
                        letterSpacing: 0.4,
                      }}
                    >
                      LAST ROUND
                    </Text>
                    <Text
                      style={{
                        fontSize: 6.3 * k,
                        lineHeight: 1.3,
                        minHeight: 6.3 * k * 1.3 * 2,
                        maxLines: 2,
                        textOverflow: "ellipsis",
                        color: p.previous.source === "none" ? C.muted : C.ink,
                      }}
                    >
                      {p.previous.text}
                    </Text>
                  </View>
                  <Rich
                    text={p.why}
                    links={L}
                    style={{
                      fontSize: 6.9 * k,
                      borderTopWidth: 0.6,
                      borderTopColor: C.rule,
                      paddingTop: 2,
                    }}
                  />
                </Card>
              ))}
            </View>
          </>
        )}
        {(d.passed.length > 0 || d.pipeline.length > 0) && (
          <View
            wrap={false}
            style={{
              backgroundColor: C.brickSoft,
              borderRadius: 6,
              padding: 6,
              marginTop: 6,
            }}
          >
            {d.passed.length > 0 && (
              <Text style={[s.eye, { color: C.brick }]}>
                Companies we passed on that raised this {per}
              </Text>
            )}
            {d.passed.map((p) => (
              <View
                key={p.row.id}
                style={{ flexDirection: "row", gap: 5, marginBottom: 3 }}
              >
                <PLogo row={p.row} size={14} logos={logos} />
                <Text style={{ flex: 1, fontSize: 7.2 }}>
                  <Text style={{ fontWeight: 700 }}>{p.row.company}</Text>{" "}
                  raised{" "}
                  {p.row.amount === "undisclosed"
                    ? "an undisclosed amount"
                    : p.row.amount}{" "}
                  ({p.row.round}
                  {p.row.lead ? `, led by ${p.row.lead}` : ""}).{" "}
                  <Text style={{ color: C.brick }}>{p.line}</Text>
                </Text>
              </View>
            ))}
            {d.pipeline.length > 0 && (
              <Text style={[s.eye, { color: C.brick }]}>
                Pipeline companies that raised
              </Text>
            )}
            {d.pipeline.map((p) => (
              <View
                key={p.row.id}
                style={{ flexDirection: "row", gap: 5, marginBottom: 3 }}
              >
                <PLogo row={p.row} size={14} logos={logos} />
                <Text style={{ flex: 1, fontSize: 7.2 }}>
                  <Text style={{ fontWeight: 700 }}>{p.row.company}</Text>{" "}
                  raised{" "}
                  {p.row.amount === "undisclosed"
                    ? "an undisclosed amount"
                    : p.row.amount}
                  . <Text style={{ color: C.brick }}>{p.line}</Text>
                </Text>
              </View>
            ))}
          </View>
        )}
        <View
          style={{ flexDirection: "row", gap: 6, marginTop: 6 }}
          wrap={false}
        >
          {d.signals.length > 0 && (
            <View style={[s.panel, { flex: 2 }]}>
              <Text style={s.eye}>Signals in the rounds</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
                {d.signals.map((x, i) => (
                  <View
                    key={i}
                    style={{ width: "50%", paddingRight: 6, marginBottom: 3 }}
                  >
                    <Text
                      style={{
                        fontSize: 5.8,
                        fontWeight: 700,
                        letterSpacing: 0.4,
                        color: C.ink2,
                      }}
                    >
                      {x.tag.toUpperCase()}
                    </Text>
                    <Rich text={x.text} links={L} style={{ fontSize: 7 }} />
                  </View>
                ))}
              </View>
            </View>
          )}
          {lesson1 && d.us && (
            <View style={[s.panel, { flex: 1, backgroundColor: C.goldSoft }]}>
              <Text style={[s.eye, { color: C.us }]}>
                From the US, for India
              </Text>
              <Text style={{ fontSize: 7.2 }}>
                <Rich
                  text={lesson1.name}
                  links={L}
                  style={{ fontWeight: 700 }}
                />{" "}
                <Rich text={lesson1.forIndia} links={L} />
              </Text>
              <Text style={{ fontSize: 6.8, color: C.muted, marginTop: 3 }}>
                US equity {d.us.tiles[0]?.value}; {d.us.lessons.length} lessons
                in appendix C.
              </Text>
            </View>
          )}
        </View>
        <Text
          style={{
            fontSize: 6.8,
            color: C.muted,
            borderTopWidth: 0.6,
            borderTopColor: C.rule,
            paddingTop: 4,
            marginTop: 6,
          }}
        >
          {d.appendix}
        </Text>
      </Page>

      {/* Appendix A */}
      <Page size="A4" style={s.page} wrap>
        <Foot d={d} />
        <Text style={s.eye}>Appendix A</Text>
        <Text style={s.h2}>The {per} in numbers</Text>
        {d.cheques.length > 0 && (
          <View style={[s.panel, { marginBottom: 8 }]} wrap={false}>
            <Text style={s.eye}>Who wrote cheques</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
              {d.cheques.map((c) => (
                <View key={c.name} style={{ width: "20%", paddingRight: 6 }}>
                  <Text style={{ fontSize: 7.6, fontWeight: 700 }}>
                    {c.name}
                  </Text>
                  <Text style={{ fontSize: 7, color: C.muted }}>
                    {c.detail} {c.companies.map((x) => x.name).join(", ")}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        )}
        {d.trend.length > 1 && (
          <View style={s.chart} wrap={false}>
            <Text style={s.h3}>{d.trendLabel}</Text>
            <Text style={[s.cap, { marginBottom: 6 }]}>
              {d.trend.length} {week ? "weeks" : "months"} on record. Dashed
              line: average of the 4 {week ? "weeks" : "months"} before this one
              {d.avg4 != null ? `, ${money(d.avg4)}` : ""}. This {per} in green.
            </Text>
            <Trend d={d} />
            <Text style={s.cap}>
              Smaller rounds are left out so one period can be compared with
              another. Source: PE Desk deal list.
            </Text>
          </View>
        )}
        {d.indiaTrend6 && (
          <View style={s.chart} wrap={false}>
            <Text style={s.h3}>India equity, 6 months</Text>
            <Line6 points={d.indiaTrend6} />
          </View>
        )}
        {d.dots.length > 2 && (
          <View style={s.chart} wrap={false}>
            <Text style={s.h3}>{d.dotsTitle}</Text>
            <Text style={[s.cap, { marginBottom: 4 }]}>
              Each dot is one India equity round with a disclosed amount, US$
              million, log scale
            </Text>
            <Dots d={d} />
          </View>
        )}
        <View style={s.chart} wrap={false}>
          <Text style={s.h3}>Where India&apos;s money went</Text>
          <Text style={[s.cap, { marginBottom: 4 }]}>
            Equity by sector, US$ million. Equity only; debt and acquisitions
            excluded.
          </Text>
          <Bars bars={d.bars} />
        </View>
      </Page>

      {/* Appendix B */}
      <Page size="A4" style={s.page} wrap>
        <Foot d={d} />
        <Text style={s.eye}>Appendix B</Text>
        <Text style={s.h2}>Sector by sector, largest first</Text>
        <Text style={[s.cap, { marginBottom: 6 }]}>
          Earlier rounds appear only where they change how this {per} reads.
        </Text>
        {d.themes.length > 0 && (
          <View style={[s.panel, { marginBottom: 8 }]} wrap={false}>
            <Text style={s.eye}>The bets the money is making</Text>
            {d.themes.map((t) => (
              <Text key={t.name} style={{ fontSize: 8, marginBottom: 3 }}>
                <Text style={{ fontWeight: 700 }}>{t.name}. </Text>
                <Rich text={t.text} links={L} />
              </Text>
            ))}
          </View>
        )}
        {d.sectors.map((x) => (
          <View
            key={x.name}
            style={{
              borderWidth: 1,
              borderColor: C.rule,
              borderRadius: 8,
              padding: 9,
              marginBottom: 8,
            }}
          >
            <View wrap={false} minPresenceAhead={120}>
              <View style={{ flexDirection: "row", gap: 7, marginBottom: 5 }}>
                <Chip icon={x.icon} slug={x.slug} size={22} />
                <View style={{ flex: 1 }}>
                  <Text style={[s.eye, { color: C.muted, marginBottom: 1 }]}>
                    {x.name}
                  </Text>
                  <Rich text={x.headline} links={L} style={s.h3} />
                  <View style={{ flexDirection: "row" }}>
                    {x.pills.map((p) => (
                      <Text key={p} style={s.pill}>
                        {p}
                      </Text>
                    ))}
                    {x.spark && (
                      <Text style={s.pill}>
                        3 months: {x.spark.map((v) => money(v)).join(", ")}
                      </Text>
                    )}
                  </View>
                </View>
              </View>
              {x.text ? (
                <Rich
                  text={x.text}
                  links={L}
                  style={{ fontSize: 8.4, marginBottom: 4 }}
                />
              ) : null}
            </View>
            {x.earlier && (
              <Earlier
                box={x.earlier}
                title="Earlier in this space"
                links={L}
                logos={logos}
              />
            )}
            {x.tagNote ? (
              <Rich
                text={x.tagNote}
                links={L}
                style={{
                  fontSize: 7.6,
                  color: C.brick,
                  backgroundColor: C.brickSoft,
                  borderRadius: 4,
                  padding: 4,
                  marginVertical: 3,
                }}
              />
            ) : null}
            <Rounds rows={x.rounds} label={x.tableLabel} logos={logos} />
          </View>
        ))}
        {d.everythingElse && (
          <View
            style={{
              borderWidth: 1,
              borderColor: C.rule,
              borderRadius: 8,
              padding: 9,
              marginBottom: 8,
            }}
          >
            <View
              style={{ flexDirection: "row", gap: 7, marginBottom: 4 }}
              wrap={false}
            >
              <Chip icon="shapes" slug="oth" size={22} />
              <View style={{ flex: 1 }}>
                <Text style={[s.eye, { color: C.muted, marginBottom: 1 }]}>
                  {d.everythingElse.names.join(", ")}
                </Text>
                <Text style={s.h3}>Everything else</Text>
                <View style={{ flexDirection: "row" }}>
                  <Text style={s.pill}>{d.everythingElse.amount}</Text>
                  <Text style={s.pill}>
                    {d.everythingElse.count} round
                    {d.everythingElse.count === 1 ? "" : "s"}
                  </Text>
                </View>
              </View>
            </View>
            <Rounds
              rows={d.everythingElse.rounds}
              label={`All ${d.everythingElse.rounds.length}`}
              logos={logos}
            />
          </View>
        )}
      </Page>

      {/* Appendix C */}
      {d.us && (
        <Page size="A4" style={s.page} wrap>
          <Foot d={d} />
          <Text style={[s.eye, { color: C.us }]}>Appendix C</Text>
          <Text style={s.h2}>The US this {per}: lessons for India</Text>
          <Tiles tiles={d.us.tiles} us />
          {d.us.trend && (
            <View style={[s.chart, { marginTop: 8 }]} wrap={false}>
              <Text style={s.h3}>US equity, 6 months</Text>
              <Line6 points={d.us.trend} us />
            </View>
          )}
          <Text style={[s.h3, { marginTop: 10 }]}>
            Lessons for India, ranked by how much they matter here
          </Text>
          {d.us.lessons.map((l, i) => (
            <View
              key={i}
              style={{
                borderWidth: 1,
                borderColor: C.rule,
                borderLeftWidth: 3,
                borderLeftColor: l.relevance === "GAP" ? C.brick : C.us,
                borderRadius: 6,
                padding: 8,
                marginBottom: 7,
              }}
            >
              <View wrap={false}>
                <Text
                  style={{ fontSize: 9.6, fontWeight: 700, marginBottom: 2 }}
                >
                  Lesson {i + 1}. <Rich text={l.name} links={L} />
                </Text>
                <Text
                  style={{
                    fontSize: 7.6,
                    fontWeight: 600,
                    color: l.relevance === "GAP" ? C.brick : C.us,
                    marginBottom: 4,
                  }}
                >
                  {l.relevance === "GAP"
                    ? "Gap in India"
                    : `For India: ${l.relevance === "HIGH" ? "high" : "medium"}`}
                  . <Rich text={l.forIndia} links={L} />
                </Text>
                <View
                  style={{
                    flexDirection: "row",
                    flexWrap: "wrap",
                    gap: 4,
                    marginBottom: 4,
                  }}
                >
                  {l.companies.map((c) => (
                    <View
                      key={c.id}
                      style={{
                        flexDirection: "row",
                        gap: 4,
                        alignItems: "center",
                        borderWidth: 0.8,
                        borderColor: C.rule,
                        borderRadius: 5,
                        padding: 3,
                      }}
                    >
                      <PLogo row={c} size={14} logos={logos} />
                      <Text style={{ fontSize: 7.2 }}>
                        <Text style={{ fontWeight: 700 }}>{c.company}</Text>
                        <Text style={{ color: C.muted }}>
                          {" "}
                          {c.amount} {c.round}
                        </Text>
                      </Text>
                    </View>
                  ))}
                </View>
                <Rich text={l.text} links={L} style={{ fontSize: 8.2 }} />
              </View>
              {l.echo && (
                <Earlier
                  box={l.echo}
                  title="In India so far"
                  links={L}
                  logos={logos}
                />
              )}
            </View>
          ))}
          {d.us.mirror && (
            <View
              style={[
                s.panel,
                { backgroundColor: C.goldSoft, marginBottom: 7 },
              ]}
              wrap={false}
            >
              <Text style={{ fontSize: 8 }}>
                <Text style={{ fontWeight: 700 }}>
                  Proven in the US, gap in India.{" "}
                </Text>
                <Rich text={d.us.mirror.gap} links={L} />
              </Text>
              <Text style={{ fontSize: 8, marginTop: 3 }}>
                <Text style={{ fontWeight: 700 }}>
                  India already builds this.{" "}
                </Text>
                <Rich text={d.us.mirror.builds} links={L} />
              </Text>
            </View>
          )}
          {d.us.picks.length > 0 && (
            <View wrap={false}>
              <Text style={[s.h3, { marginTop: 4 }]}>US rounds to know</Text>
              <View style={{ flexDirection: "row", gap: 5 }}>
                {d.us.picks.map((p) => (
                  <Card key={p.row.id} row={p.row} logos={logos} wide>
                    <Text style={{ fontSize: 6.6, color: C.muted }}>
                      {p.sub}
                    </Text>
                    <Text style={{ fontSize: 9, fontWeight: 700 }}>
                      {p.row.url ? (
                        <Link src={p.row.url} style={s.co}>
                          {p.row.company}
                        </Link>
                      ) : (
                        p.row.company
                      )}
                    </Text>
                    <Text style={{ fontSize: 6.8, color: C.muted }}>
                      {p.row.round}
                      {p.row.lead
                        ? `, led by ${p.row.lead}`
                        : ", lead not named"}
                    </Text>
                    <Rich
                      text={p.why}
                      links={L}
                      style={{
                        fontSize: 7.2,
                        borderTopWidth: 0.6,
                        borderTopColor: C.rule,
                        paddingTop: 2,
                        marginTop: 2,
                      }}
                    />
                  </Card>
                ))}
              </View>
            </View>
          )}
          <View style={[s.chart, { marginTop: 8 }]} wrap={false}>
            <Text style={s.h3}>Where US money went</Text>
            <Text style={[s.cap, { marginBottom: 4 }]}>
              Equity by sector, US$ million. Top 8 sectors. Form D filings
              excluded.
            </Text>
            <Bars bars={d.us.bars} us />
          </View>
        </Page>
      )}

      {/* Appendix D */}
      <Page size="A4" style={s.page} wrap>
        <Foot d={d} />
        <Text style={[s.eye, { color: C.brick }]}>Appendix D</Text>
        <Text style={s.h2}>Held back and checks</Text>
        <Text style={[s.cap, { marginBottom: 6 }]}>
          Rows kept out of every total until a person confirms them.
        </Text>
        {d.held.map((h, i) => (
          <View
            key={i}
            wrap={false}
            style={{
              flexDirection: "row",
              gap: 6,
              backgroundColor: C.brickSoft,
              borderRadius: 5,
              padding: 6,
              marginBottom: 4,
            }}
          >
            <PIcon name="triangle-alert" size={11} color={C.brick} />
            <Text style={{ flex: 1, fontSize: 8 }}>
              <Text style={{ fontWeight: 700 }}>
                {h.company}, {h.amount} ({h.region}).{" "}
              </Text>
              {h.reason}
            </Text>
          </View>
        ))}
        {d.checks.map((c, i) => (
          <View
            key={`c${i}`}
            wrap={false}
            style={{
              flexDirection: "row",
              gap: 6,
              backgroundColor: C.brickSoft,
              borderRadius: 5,
              padding: 6,
              marginBottom: 4,
            }}
          >
            <PIcon name="triangle-alert" size={11} color={C.brick} />
            <Text style={{ flex: 1, fontSize: 8 }}>
              <Text style={{ fontWeight: 700 }}>Identical amounts. </Text>
              {c}
            </Text>
          </View>
        ))}
        {!d.held.length && !d.checks.length && (
          <Text style={[s.panel, { fontSize: 8 }]}>
            Nothing held this {per}.
          </Text>
        )}
        {d.watch.length > 0 && (
          <>
            <Text style={[s.eye, { marginTop: 8 }]}>What to watch</Text>
            <Boxes items={d.watch.map((w) => ({ text: w }))} links={L} />
          </>
        )}
        <Text style={[s.cap, { marginTop: 8 }]}>
          {d.unchecked.length
            ? `${d.unchecked.length} sentence${d.unchecked.length === 1 ? "" : "s"} failed the figure check and ${d.unchecked.length === 1 ? "was" : "were"} left out. `
            : "Every figure was filled in by code from the deal list. "}
          Written by {d.writer} on {d.writtenAt}.
          {d.shared
            ? ""
            : ' Team version. The shareable version drops "For us" and the pipeline references.'}
        </Text>
      </Page>
    </Document>
  );
}

/** The v3 note as PDF bytes (logos fetched first, 2 seconds each). */
/** The PDF. The app passes logos from its cache (funding/logos.ts); without them each is fetched here. */
export async function renderLetterV3(d: LetterV3, cached?: Logos): Promise<Buffer> {
  const { Font, renderToBuffer } = await import("@react-pdf/renderer");
  registerFonts(Font);
  const logos = cached ?? (await fetchLogos(letterDomains(d)));
  // Page 1 fill (Prompt 19.1): a weekly note's page 1 never leaves more than 15% blank at the bottom. Draw, measure
  // where page 1's content ends, and raise the round-to-know text a step while page 1 still holds everything it had.
  let pdf = await renderToBuffer(<Letter d={d} logos={logos} />);
  if (d.kind !== "WEEK") return pdf;
  const first = await pageOneFill(pdf);
  if (!first || first.blank <= 0.15) return pdf;
  for (const k of [1.08, 1.16, 1.24]) {
    const next = await renderToBuffer(<Letter d={d} logos={logos} k={k} />);
    const m = await pageOneFill(next);
    if (!m || m.pages !== first.pages || !m.endsWithAppendix) break;
    pdf = next;
    if (m.blank <= 0.15) break;
  }
  return pdf;
}

/** How much of page 1 is blank below its content (the footer aside), and whether page 1 still ends with the appendix line. */
async function pageOneFill(pdf: Buffer): Promise<{ blank: number; pages: number; endsWithAppendix: boolean } | null> {
  try {
    const { getDocumentProxy } = await import("unpdf");
    const doc = await getDocumentProxy(new Uint8Array(pdf));
    const page = await doc.getPage(1);
    const [, , , height] = page.view as [number, number, number, number];
    const items = (await page.getTextContent()).items as { str: string; transform: number[] }[];
    // The footer sits in the bottom margin (below 30pt; the page's bottom padding is 36pt): leave it out.
    const body = items.filter((i) => i.str.trim() && (i.transform[5] ?? 0) > 30);
    const lowest = Math.min(...body.map((i) => i.transform[5] ?? height));
    return { blank: Math.max(0, lowest - 36) / height, pages: doc.numPages, endsWithAppendix: body.some((i) => i.str.startsWith("Appendix")) };
  } catch {
    return null;
  }
}

/** "Niveshaay weekly funding note Week 51, 14 to 20 December 2026.pdf" */
export const letterV3FileName = (d: LetterV3) =>
  `Niveshaay ${d.kind === "MONTH" ? "funding letter" : "weekly funding note"} ${d.label}.pdf`;

/** The WhatsApp caption (SPEC §15.16.3, C5): the US total, the first US lesson, and the held rows. */
export function letterV3Caption(d: LetterV3): string {
  const plain = (t: string) => t.replace(/\[\[([^\]]+)\]\]/g, "$1");
  const india = d.tiles[0];
  const lines = [
    d.kind === "MONTH"
      ? `📊 *Funding letter: ${d.label}*`
      : `🗞️ *Weekly funding note: ${d.label}*`,
    `*${plain(d.headline)}*`,
    plain(d.standfirst),
    india ? `🇮🇳 ${india.value}: ${india.note}` : "",
    d.picks[0]
      ? `🔎 *${d.picks[0].row.company}* (${d.picks[0].row.amount}): ${plain(d.picks[0].why)}`
      : "",
    d.us
      ? `🇺🇸 US: ${d.us.tiles[0]?.value ?? ""}${d.us.lessons[0] ? `. ${plain(d.us.lessons[0].name)}` : ""}`
      : "",
    d.held.length
      ? `⚠️ ${d.held.length} row${d.held.length === 1 ? "" : "s"} held for review`
      : "",
    d.unchecked.length
      ? `${d.unchecked.length} sentence${d.unchecked.length === 1 ? "" : "s"} failed the figure check and ${d.unchecked.length === 1 ? "was" : "were"} left out`
      : "",
  ];
  return lines.filter(Boolean).join("\n\n");
}
