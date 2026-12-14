import "server-only";
import type React from "react";
import path from "node:path";
import { Document, Font, Link, Page, Path, StyleSheet, Svg, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { fmtDate } from "@/lib/domain/dates";
import { change, linkPieces, money, pickLines, plain, sectorInfo, shortDate, type FundingDealItem, type PeriodStats } from "@/lib/domain/funding";
import {
  bothMarkets,
  briefCoverage,
  cityTotals,
  dealFor,
  fundUses,
  investorLines,
  repeatInvestors,
  themeFigures,
  tractionRows,
  trendTitle,
  type RoundPick,
} from "@/lib/domain/fundingLetter";
import { LEGACY_SECTORS } from "@/lib/domain/fundingTaxonomy";
import type { LetterData } from "./letterData";

// The funding letter as a PDF (SPEC §15.16, "The letter"): India first and in depth, then one page on the US. A
// document, so it uses fixed colours (the same in light and dark mode): white paper, near-black ink, indigo as the
// one accent, slate for the US, and a colour-blind-safe categorical palette for sectors (fixed by sector, never by
// rank). Every chart has a headline that states its finding, worked out in code from the figures it shows.

const FONTS = path.join(process.cwd(), "assets", "fonts");
let registered = false;
function registerFonts() {
  if (registered) return;
  Font.register({
    family: "Plex",
    fonts: [400, 500, 600, 700].map((w) => ({ src: path.join(FONTS, `plex-${w}.woff`), fontWeight: w })),
  });
  Font.register({
    family: "Serif",
    fonts: [
      { src: path.join(FONTS, "serif-400.woff"), fontWeight: 400 },
      { src: path.join(FONTS, "serif-400-italic.woff"), fontWeight: 400, fontStyle: "italic" },
      { src: path.join(FONTS, "serif-600.woff"), fontWeight: 600 },
      { src: path.join(FONTS, "serif-700.woff"), fontWeight: 700 },
    ],
  });
  Font.registerHyphenationCallback((w) => [w]);
  registered = true;
}

/** Ink & indigo: neutral greys from GitHub Primer, an indigo accent, slate for the US. */
const C = {
  ink: "#1F2328",
  ink2: "#424A53",
  muted: "#656D76",
  faint: "#8C959F",
  rule: "#D0D7DE",
  rule2: "#EAEEF2",
  canvas: "#F6F8FA",
  white: "#FFFFFF",
  accent: "#4338CA",
  accentSoft: "#EEF2FF",
  accentMid: "#A5B4FC",
  us: "#475569",
  usSoft: "#F1F5F9",
  up: "#1A7F37",
  down: "#CF222E",
};
/** The validated categorical palette, one hue per sector (fixed, so a sector keeps its colour in every letter). */
const SECTOR: Record<string, string> = { ai: "#257de0", fin: "#00b894", con: "#f47230", hc: "#ee7fac", en: "#f2a600", ev: "#008a17", mfg: "#6a4ce2", def: "#ec4647" };
const OTHER_SECTOR = "#AFB8C1";
const sectorColour = (name: string) => SECTOR[sectorInfo(name).slug] ?? OTHER_SECTOR;
/** Stages are ordered, so one hue from light (seed) to dark (late). */
const STAGE: Record<string, string> = { SEED: "#C7D2FE", EARLY: "#818CF8", GROWTH: "#4F46E5", LATE: "#312E81", OTHER: "#D0D7DE" };

const s = StyleSheet.create({
  page: { fontFamily: "Plex", fontSize: 9.5, color: C.ink, paddingTop: 66, paddingBottom: 58, paddingHorizontal: 46, backgroundColor: C.white },
  cover: { fontFamily: "Plex", fontSize: 9.5, color: C.ink, paddingTop: 34, paddingBottom: 58, paddingHorizontal: 46, backgroundColor: C.white },
  head: { position: "absolute", top: 26, left: 46, right: 46, flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingBottom: 7, borderBottomWidth: 0.6, borderBottomColor: C.rule },
  brand: { fontFamily: "Serif", fontWeight: 700, fontSize: 11, color: C.ink },
  headMeta: { fontSize: 7.5, color: C.muted, letterSpacing: 0.6, textTransform: "uppercase" },
  foot: { position: "absolute", bottom: 26, left: 46, right: 46, flexDirection: "row", justifyContent: "space-between", fontSize: 7.5, color: C.faint },
  coverTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingBottom: 10, borderBottomWidth: 2, borderBottomColor: C.ink, marginBottom: 18 },
  coverBrand: { fontFamily: "Serif", fontWeight: 700, fontSize: 16, color: C.ink },
  chip: { alignSelf: "flex-start", fontSize: 7, fontWeight: 700, letterSpacing: 1.2, textTransform: "uppercase", paddingVertical: 2.5, paddingHorizontal: 7, borderRadius: 3, marginBottom: 8 },
  headline: { fontFamily: "Serif", fontWeight: 700, fontSize: 24, lineHeight: 1.18, color: C.ink, marginBottom: 7 },
  stand: { fontFamily: "Serif", fontSize: 11.5, lineHeight: 1.45, color: C.ink2, marginBottom: 8 },
  byline: { fontSize: 7.5, color: C.muted, marginBottom: 16 },
  hero: { flexDirection: "row", borderTopWidth: 0.6, borderBottomWidth: 0.6, borderColor: C.rule, paddingVertical: 12, marginBottom: 16 },
  heroL: { width: "34%", paddingRight: 14, borderRightWidth: 0.6, borderRightColor: C.rule2 },
  heroLabel: { fontSize: 7.5, color: C.muted, marginBottom: 2 },
  heroValue: { fontSize: 30, fontWeight: 700, color: C.accent, letterSpacing: -0.8 },
  heroMid: { flex: 1, paddingHorizontal: 14, borderRightWidth: 0.6, borderRightColor: C.rule2 },
  heroR: { width: "24%", paddingLeft: 14, justifyContent: "space-between" },
  mini: { marginBottom: 4 },
  miniL: { fontSize: 6.8, color: C.muted },
  miniV: { fontSize: 11, fontWeight: 700, color: C.ink },
  kicker: { fontSize: 7.2, fontWeight: 700, color: C.accent, letterSpacing: 1.3, textTransform: "uppercase", marginBottom: 6 },
  h2: { fontFamily: "Serif", fontWeight: 700, fontSize: 17, lineHeight: 1.22, color: C.ink, marginBottom: 4 },
  h2sub: { fontSize: 8.5, color: C.muted, marginBottom: 12 },
  up: { color: C.up, fontWeight: 600 },
  down: { color: C.down, fontWeight: 600 },
  p: { fontFamily: "Serif", fontSize: 10.5, lineHeight: 1.62, color: C.ink2, marginBottom: 10 },
  lead: { fontFamily: "Serif", fontSize: 12, lineHeight: 1.55, color: C.ink, marginBottom: 10 },
  link: { color: C.accent, textDecoration: "none", fontWeight: 600 },
  box: { backgroundColor: C.canvas, borderRadius: 6, padding: 13, marginBottom: 12 },
  tk: { flexDirection: "row", marginBottom: 6 },
  tkN: { width: 15, height: 15, borderRadius: 3, backgroundColor: C.accent, color: C.white, fontSize: 7.5, fontWeight: 700, textAlign: "center", paddingTop: 2.8, marginRight: 8 },
  tkT: { flex: 1, fontSize: 9.5, lineHeight: 1.45, color: C.ink },
  picks: { flexDirection: "row", marginHorizontal: -4, marginBottom: 12 },
  pick: { flex: 1, padding: 4 },
  pickIn: { flexGrow: 1, borderWidth: 0.6, borderColor: C.rule, borderTopWidth: 2.5, borderTopColor: C.accent, borderRadius: 5, paddingVertical: 8, paddingHorizontal: 10 },
  pickCo: { fontSize: 10.5, fontWeight: 700, color: C.ink },
  pickMeta: { fontSize: 7, color: C.muted, marginTop: 1, marginBottom: 6 },
  factV: { fontSize: 12, fontWeight: 700, color: C.ink, letterSpacing: -0.2 },
  factL: { fontSize: 6.3, color: C.muted, textTransform: "uppercase", letterSpacing: 0.6, marginBottom: 4 },
  pickWhy: { fontFamily: "Serif", fontSize: 8.5, lineHeight: 1.4, color: C.ink2, marginTop: 2 },
  usStrip: { flexDirection: "row", alignItems: "center", backgroundColor: C.usSoft, borderRadius: 6, paddingVertical: 9, paddingHorizontal: 12 },
  card: { borderWidth: 0.6, borderColor: C.rule, borderRadius: 6, padding: 12, marginBottom: 10 },
  cardH: { fontSize: 10, fontWeight: 700, color: C.ink },
  cardM: { fontSize: 7.5, color: C.muted, marginBottom: 9, marginTop: 1.5 },
  row2: { flexDirection: "row", marginHorizontal: -5 },
  col2: { flex: 1, paddingHorizontal: 5 },
  kpis: { flexDirection: "row", flexWrap: "wrap", marginHorizontal: -4, marginBottom: 8 },
  kpi: { width: "33.333%", padding: 4 },
  kpiIn: { borderWidth: 0.6, borderColor: C.rule, borderRadius: 6, paddingVertical: 8, paddingHorizontal: 10 },
  kl: { fontSize: 7, color: C.muted, marginBottom: 2 },
  kv: { fontSize: 15, fontWeight: 700, color: C.ink, letterSpacing: -0.3 },
  kd: { fontSize: 7, marginTop: 3, color: C.ink2 },
  hb: { flexDirection: "row", alignItems: "center", marginBottom: 5 },
  hbName: { width: 128, fontSize: 8, color: C.ink2, paddingRight: 6 },
  hbTrack: { flex: 1, height: 7, backgroundColor: C.rule2, borderRadius: 3.5 },
  hbVal: { width: 62, textAlign: "right", fontSize: 8, fontWeight: 600, color: C.ink },
  sec: { flexDirection: "row", marginBottom: 12 },
  secDot: { width: 7, height: 7, borderRadius: 2, marginRight: 6, marginTop: 1.5 },
  secTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" },
  secName: { fontSize: 8, fontWeight: 700, letterSpacing: 1, textTransform: "uppercase", color: C.ink },
  secFig: { fontSize: 8, color: C.muted },
  secH: { fontFamily: "Serif", fontWeight: 700, fontSize: 12, color: C.ink, marginTop: 3, marginBottom: 3 },
  secT: { fontFamily: "Serif", fontSize: 9.5, lineHeight: 1.55, color: C.ink2 },
  secDeals: { fontSize: 7.5, color: C.muted, marginTop: 4 },
  theme: { flexDirection: "row", paddingVertical: 7, borderBottomWidth: 0.4, borderBottomColor: C.rule2 },
  th: { flexDirection: "row", borderBottomWidth: 0.8, borderBottomColor: C.ink, paddingBottom: 4, marginBottom: 2 },
  tr: { flexDirection: "row", paddingVertical: 3.6, borderBottomWidth: 0.4, borderBottomColor: C.rule2 },
  thT: { fontSize: 6.8, fontWeight: 600, color: C.muted, textTransform: "uppercase", letterSpacing: 0.6 },
  td: { fontSize: 8, color: C.ink2 },
  note: { fontSize: 7.5, lineHeight: 1.5, color: C.muted, marginTop: 14, paddingTop: 8, borderTopWidth: 0.6, borderTopColor: C.rule },
});

/** Text with [[Company]] links to the round's first source. */
// View's style type: the same as Text's, without the SVG text overload.
type TextStyle = React.ComponentProps<typeof View>["style"];
function Rich({ text, urlFor, style }: { text: string; urlFor: (n: string) => string | null; style: TextStyle }) {
  return (
    <Text style={style}>
      {linkPieces(text, urlFor).map((p, i) =>
        p.href ? (
          <Link key={i} src={p.href} style={s.link}>
            {p.t}
          </Link>
        ) : (
          p.t
        ),
      )}
    </Text>
  );
}

/** "+11%": whole numbers in the letter; the exact change is in the deal list. */
const pctText = (c: number) => `${c >= 0 ? "+" : "−"}${Math.abs(Math.round(c))}%`;
function Delta({ now, before, label }: { now: number; before: number | null | undefined; label: string }) {
  const c = change(now, before);
  if (c == null) return <Text style={s.kd}>{label}</Text>;
  return (
    <Text style={s.kd}>
      <Text style={c >= 0 ? s.up : s.down}>{pctText(c)}</Text> {label}
    </Text>
  );
}

function Chip({ text, us }: { text: string; us?: boolean }) {
  return <Text style={[s.chip, { color: us ? C.us : C.accent, backgroundColor: us ? C.usSoft : C.accentSoft }]}>{text}</Text>;
}

/** "Undisclosed" rather than "Undisclosed round" in a narrow column; "seed" becomes "Seed". */
const roundLabel = (r: string) => (r === "Undisclosed round" ? "Undisclosed" : r.charAt(0).toUpperCase() + r.slice(1));
const roundsWord = (n: number) => `${n} ${n === 1 ? "round" : "rounds"}`;

/** Bars for a short run of periods: the current one in the accent, the rest light. */
function TrendBars({ trend, height, labels }: { trend: LetterData["trend"]; height: number; labels?: boolean }) {
  const max = Math.max(1, ...trend.map((t) => t.total));
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-end", height: height + (labels ? 22 : 12) }}>
      {trend.map((t, i) => {
        const last = i === trend.length - 1;
        return (
          <View key={t.label + i} style={{ flex: 1, alignItems: "center", paddingHorizontal: 2 }}>
            {labels && <Text style={{ fontSize: 6.5, fontWeight: last ? 700 : 400, color: last ? C.ink : C.muted, marginBottom: 2 }}>{t.total ? money(t.total) : "–"}</Text>}
            <View style={{ width: "100%", height: Math.max(2, (t.total / max) * height), backgroundColor: last ? C.accent : C.accentMid, borderTopLeftRadius: 2.5, borderTopRightRadius: 2.5 }} />
            <Text style={{ fontSize: 6.3, color: last ? C.ink : C.muted, fontWeight: last ? 700 : 400, marginTop: 2.5 }}>{t.label}</Text>
          </View>
        );
      })}
    </View>
  );
}

/** Horizontal bars; `narrow` for a half-width card, so the bars keep most of the width. */
function HBars({ rows, colour, narrow }: { rows: { name: string; amount: number; colour?: string; note?: string; value?: string }[]; colour?: string; narrow?: boolean }) {
  const max = Math.max(1, ...rows.map((r) => r.amount));
  const nameW = narrow ? 96 : 128;
  return (
    <View>
      {rows.map((r) => (
        <View key={r.name} wrap={false} style={{ marginBottom: r.note ? 5 : 0 }}>
          <View style={s.hb}>
            <Text style={[s.hbName, { width: nameW }]}>{r.name}</Text>
            <View style={s.hbTrack}>
              <View style={{ width: `${Math.max(1, (r.amount / max) * 100)}%`, height: 7, borderRadius: 3.5, backgroundColor: r.colour ?? colour ?? C.accent }} />
            </View>
            <Text style={[s.hbVal, narrow ? { width: 44 } : {}]}>{r.value ?? money(r.amount)}</Text>
          </View>
          {r.note && <Text style={{ fontSize: 6.8, color: C.muted, marginLeft: nameW, marginTop: -2 }}>{r.note}</Text>}
        </View>
      ))}
    </View>
  );
}

/** Donut segments as SVG arcs. */
function arc(cx: number, cy: number, r: number, a0: number, a1: number): string {
  const p = (a: number) => [cx + r * Math.cos(a - Math.PI / 2), cy + r * Math.sin(a - Math.PI / 2)];
  const [x0, y0] = p(a0);
  const [x1, y1] = p(a1);
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

function Donut({ st }: { st: PeriodStats }) {
  const total = st.count || 1;
  const shown = st.stages.filter((x) => x.count);
  const lens = shown.map((x) => (x.count / total) * Math.PI * 2);
  const segs = shown.map((x, i) => {
    const a = lens.slice(0, i).reduce((p, q) => p + q, 0);
    const len = lens[i];
    return { ...x, d: arc(50, 50, 38, a + 0.025, len > 0.06 ? a + len - 0.025 : a + len) };
  });
  return (
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      <View style={{ width: 92, height: 92, marginRight: 12 }}>
        <Svg width={92} height={92} viewBox="0 0 100 100">
          {segs.length === 1 ? (
            <Path d={`${arc(50, 50, 38, 0, Math.PI)} ${arc(50, 50, 38, Math.PI, Math.PI * 2 - 0.0001).replace(/^M [^A]+/, "")}`} stroke={STAGE[segs[0].key]} strokeWidth={13} fill="none" />
          ) : (
            segs.map((x) => <Path key={x.key} d={x.d} stroke={STAGE[x.key]} strokeWidth={13} fill="none" />)
          )}
        </Svg>
        <View style={{ position: "absolute", top: 32, left: 0, right: 0, alignItems: "center" }}>
          <Text style={{ fontSize: 16, fontWeight: 700 }}>{st.count}</Text>
          <Text style={{ fontSize: 6.5, color: C.muted }}>rounds</Text>
        </View>
      </View>
      <View style={{ flex: 1 }}>
        {st.stages.map((x) => (
          <View key={x.key} style={{ flexDirection: "row", alignItems: "center", marginBottom: 4 }}>
            <View style={{ width: 7, height: 7, borderRadius: 2, backgroundColor: STAGE[x.key], marginRight: 6 }} />
            <Text style={{ flex: 1, fontSize: 7.5, color: C.ink2 }}>{x.label}</Text>
            <Text style={{ fontSize: 7.5, fontWeight: 600 }}>{x.count}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function Sizes({ st }: { st: PeriodStats }) {
  const max = Math.max(1, ...st.sizes.map((b) => b.count));
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-end", height: 96 }}>
      {st.sizes.map((b) => (
        <View key={b.label} style={{ flex: 1, alignItems: "center", paddingHorizontal: 2.5 }}>
          <Text style={{ fontSize: 7.5, fontWeight: 600, marginBottom: 2 }}>{b.count}</Text>
          <View style={{ width: "100%", height: Math.max(2, (b.count / max) * 66), backgroundColor: C.accent, borderTopLeftRadius: 2.5, borderTopRightRadius: 2.5 }} />
          <Text style={{ fontSize: 6.2, color: C.muted, marginTop: 3, textAlign: "center" }}>{b.label}</Text>
        </View>
      ))}
    </View>
  );
}

function Kpi({ label, value, children }: { label: string; value: string; children?: React.ReactNode }) {
  return (
    <View style={s.kpi}>
      <View style={s.kpiIn}>
        <Text style={s.kl}>{label}</Text>
        <Text style={s.kv}>{value}</Text>
        {children}
      </View>
    </View>
  );
}

const writerName = (m: string) => m.replace(/^[^/]+\//, "").replace(/^claude-/, "Claude ").replace(/-(\d)/g, " $1").replace(/\b(opus|sonnet|haiku)\b/, (x) => x[0].toUpperCase() + x.slice(1));
const docTitle = (d: LetterData) => (d.kind === "MONTH" ? `Monthly funding letter · ${d.label}` : `Weekly funding note · ${d.label}`);
const footText = (d: LetterData) => (d.shared ? "Prepared by Niveshaay from public news reports. Not investment advice." : "Confidential. Prepared for the Niveshaay team; not investment advice.");

function Foot({ d }: { d: LetterData }) {
  return (
    <View style={s.foot} fixed>
      <Text>{footText(d)}</Text>
      <Text render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`} />
    </View>
  );
}
function Frame({ d }: { d: LetterData }) {
  return (
    <>
      <View style={s.head} fixed>
        <Text style={s.brand}>Niveshaay</Text>
        <Text style={s.headMeta}>{docTitle(d)}</Text>
      </View>
      <Foot d={d} />
    </>
  );
}

// ─── Cover ───

/** Rounds to know: a card each, the key facts as large figures (two at most, so the cover stays one page). */
function Picks({ picks, d, urlFor }: { picks: RoundPick[]; d: LetterData; urlFor: (n: string) => string | null }) {
  return (
    <View wrap={false}>
      <Text style={s.kicker}>{picks.length === 1 ? "Round to know" : "Rounds to know"}</Text>
      <View style={s.picks}>
        {picks.map((p) => {
          const x = dealFor(d.deals, p.company);
          return (
            <View key={p.company} style={s.pick}>
              <View style={s.pickIn}>
                <Text style={s.pickCo}>{p.company}</Text>
                <Text style={s.pickMeta}>{x ? [money(x.amountUsdM), roundLabel(x.round), x.sector].join(" · ") : ""}</Text>
                {p.facts.slice(0, 2).map((f, i) => (
                  <View key={i}>
                    <Text style={s.factV}>{f.value}</Text>
                    <Text style={s.factL}>{f.label}</Text>
                  </View>
                ))}
                <Rich text={p.why} urlFor={urlFor} style={s.pickWhy} />
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );
}

function Cover({ d, urlFor }: { d: LetterData; urlFor: (n: string) => string | null }) {
  const month = d.kind === "MONTH";
  const st = d.stats;
  const headline = d.column?.headline ?? d.week?.headline ?? "";
  const points = d.column?.takeaways ?? d.week?.highlights ?? [];
  const picks = d.column?.picks ?? d.week?.picks ?? [];
  const cov = briefCoverage(d.deals);
  const unit = month ? "month" : "week";
  const usChange = d.us ? change(d.us.stats.total, d.us.prevTotal) : null;
  return (
    <Page size="A4" style={s.cover}>
      <View style={s.coverTop}>
        <Text style={s.coverBrand}>Niveshaay</Text>
        <Text style={s.headMeta}>{docTitle(d)}</Text>
      </View>
      <Chip text="India" />
      <Rich text={plain(headline)} urlFor={() => null} style={s.headline} />
      {d.column && <Text style={s.stand}>{plain(d.column.standfirst)}</Text>}
      <Text style={s.byline}>
        Written by {writerName(d.writer)} from {roundsWord(st.count)}, {fmtDate(d.writtenAt)}.{cov.read > 0 ? ` Articles read for ${cov.read} of ${cov.of} rounds.` : ""} Figures checked against the deal list
        {cov.read > 0 ? " and the articles" : ""}.
      </Text>

      <View style={s.hero} wrap={false}>
        <View style={s.heroL}>
          <Text style={s.heroLabel}>Equity raised in India this {unit}</Text>
          <Text style={s.heroValue}>{money(st.total)}</Text>
          <Delta now={st.total} before={d.prev?.total} label={d.prev ? `on ${d.prev.label}` : `${st.disclosed} rounds disclosed`} />
        </View>
        <View style={s.heroMid}>
          <Text style={[s.heroLabel, { marginBottom: 4 }]}>{trendTitle(d.trend, unit)}</Text>
          <TrendBars trend={d.trend} height={44} />
        </View>
        <View style={s.heroR}>
          <View style={s.mini}>
            <Text style={s.miniL}>Rounds</Text>
            <Text style={s.miniV}>{st.count}</Text>
          </View>
          <View style={s.mini}>
            <Text style={s.miniL}>Median round</Text>
            <Text style={s.miniV}>{money(st.median)}</Text>
          </View>
          <View style={s.mini}>
            <Text style={s.miniL}>Growth and late stage</Text>
            <Text style={s.miniV}>{Math.round(st.growth.share)}% of the money</Text>
          </View>
        </View>
      </View>

      {picks.length > 0 && <Picks picks={picks} d={d} urlFor={urlFor} />}

      <View style={s.box} wrap={false}>
        <Text style={s.kicker}>{month ? (d.shared ? "What it means for growth investors" : "What it means for us") : "Worth noting"}</Text>
        {points.map((t, i) => (
          <View key={i} style={s.tk}>
            <Text style={s.tkN}>{i + 1}</Text>
            <Rich text={t} urlFor={urlFor} style={s.tkT} />
          </View>
        ))}
      </View>

      {d.us && (
        <View style={s.usStrip} wrap={false}>
          <Text style={[s.chip, { color: C.us, backgroundColor: C.white, marginBottom: 0, marginRight: 10 }]}>United States</Text>
          <Text style={{ flex: 1, fontSize: 8.5, color: C.ink2 }}>
            <Text style={{ fontWeight: 700, color: C.ink }}>{money(d.us.stats.total)}</Text> across {roundsWord(d.us.stats.count)}
            {usChange != null ? ` (${pctText(usChange)})` : ""}
            {d.us.stats.largest ? `. Largest: ${d.us.stats.largest.company}, ${money(d.us.stats.largest.amountUsdM)}` : ""}. The US page follows the India pages.
          </Text>
        </View>
      )}
      <Foot d={d} />
    </Page>
  );
}

// ─── India: the letter ───

/** What investors are betting on: the monthly column's themes, with rounds and totals counted by code. */
function Themes({ d, urlFor }: { d: LetterData; urlFor: (n: string) => string | null }) {
  const themes = d.column?.themes ?? [];
  if (!themes.length) return null;
  return (
    <View style={{ marginTop: 8, marginBottom: 8 }} wrap={false}>
      <Text style={s.kicker}>What investors are betting on</Text>
      {themes.map((t) => {
        const f = themeFigures(t, d.deals);
        return (
          <View key={t.name} style={s.theme}>
            <View style={{ width: "30%", paddingRight: 10 }}>
              <Text style={{ fontSize: 9.5, fontWeight: 700, color: C.ink }}>{t.name}</Text>
              <Text style={{ fontSize: 7.5, color: C.accent, fontWeight: 600, marginTop: 2 }}>
                {roundsWord(f.count)}
                {f.total ? ` · ${money(f.total)}` : ""}
              </Text>
            </View>
            <View style={{ flex: 1 }}>
              <Rich text={t.text} urlFor={urlFor} style={{ fontFamily: "Serif", fontSize: 9.5, lineHeight: 1.5, color: C.ink2 }} />
              <Text style={{ fontSize: 7, color: C.muted, marginTop: 2 }}>{t.companies.join(" · ")}</Text>
            </View>
          </View>
        );
      })}
    </View>
  );
}

function BiggestRounds({ d }: { d: LetterData }) {
  return (
    <View wrap={false} style={{ marginTop: 6 }}>
      <Text style={s.kicker}>Biggest rounds this week</Text>
      {d.deals
        .filter((x) => x.amountUsdM != null)
        .slice(0, 6)
        .map((x) => (
          <View key={x.id} style={{ flexDirection: "row", alignItems: "center", paddingVertical: 5, borderBottomWidth: 0.4, borderBottomColor: C.rule2 }}>
            <View style={{ width: 6, height: 6, borderRadius: 2, backgroundColor: sectorColour(x.sector), marginRight: 8 }} />
            <Text style={{ width: "34%", fontSize: 9.5, fontWeight: 600 }}>{x.company}</Text>
            <Text style={{ flex: 1, fontSize: 8.5, color: C.muted }}>
              {x.sector} · {roundLabel(x.round)}
              {x.lead ? ` · ${x.lead}` : ""}
            </Text>
            <Text style={{ width: 60, textAlign: "right", fontSize: 10, fontWeight: 700, color: C.ink }}>{money(x.amountUsdM)}</Text>
          </View>
        ))}
    </View>
  );
}

function IndiaLetter({ d, urlFor }: { d: LetterData; urlFor: (n: string) => string | null }) {
  const month = d.kind === "MONTH";
  const headline = d.column?.headline ?? d.week?.headline ?? "";
  const body = d.column?.body ?? d.week?.body ?? [];
  const ours = d.deals.filter((x) => x.ours);
  const watch = d.column?.watch ?? [];
  return (
    <View>
      <Text style={s.kicker}>{month ? "India · From the desk" : "India · The week"}</Text>
      <Rich text={headline} urlFor={urlFor} style={[s.h2, { fontSize: 18, marginBottom: 12 }]} />
      {body.map((p, i) => (
        <Rich key={i} text={p} urlFor={urlFor} style={i === 0 ? s.lead : s.p} />
      ))}
      {ours.length > 0 && (
        <View style={[s.box, { backgroundColor: C.accentSoft, marginTop: 4 }]} wrap={false}>
          <Text style={s.kicker}>Companies we have seen</Text>
          {ours.map((x) => (
            <Text key={x.id} style={{ fontSize: 9, color: C.ink2, marginBottom: 3 }}>
              <Text style={{ fontWeight: 600, color: C.ink }}>{x.company}</Text> raised {money(x.amountUsdM)}
              {x.lead ? ` led by ${x.lead}` : ""} ({(x.ours ?? "").toLowerCase()})
            </Text>
          ))}
        </View>
      )}
      <Themes d={d} urlFor={urlFor} />
      {watch.length > 0 && (
        <View wrap={false} style={{ marginTop: 4 }}>
          <Text style={s.kicker}>What to watch</Text>
          {watch.map((t, i) => (
            <View key={i} style={{ flexDirection: "row", marginBottom: 5 }}>
              <Text style={{ width: 12, fontSize: 9, color: C.accent, fontWeight: 700 }}>→</Text>
              <Rich text={t} urlFor={urlFor} style={{ flex: 1, fontSize: 9, lineHeight: 1.45, color: C.ink2 }} />
            </View>
          ))}
        </View>
      )}
      {!month && <BiggestRounds d={d} />}
    </View>
  );
}

// ─── India: in numbers ───

function IndiaNumbers({ d }: { d: LetterData }) {
  const st = d.stats;
  const month = d.kind === "MONTH";
  const unit = month ? "month" : "week";
  const vs = d.prev ? `on ${d.prev.label}` : "";
  const top = st.sectors[0];
  const early = st.stages.filter((x) => x.key === "SEED" || x.key === "EARLY").reduce((a, x) => a + x.count, 0);
  const cities = cityTotals(d.deals);
  const repeat = repeatInvestors(d.deals);
  const sectors = st.sectors.filter((x) => x.amount > 0);
  return (
    <View break>
      <Text style={s.kicker}>India · In numbers</Text>
      <Text style={s.h2}>{top && top.amount ? `${top.name} took ${Math.round(top.share)}% of the money` : "Where the money went"}</Text>
      <Text style={s.h2sub}>Disclosed equity in US$. Debt, acquisitions and secondary sales are left out of every figure.</Text>
      <View style={s.kpis}>
        <Kpi label="Equity raised" value={money(st.total)}>
          <Delta now={st.total} before={d.prev?.total} label={vs || `${st.disclosed} rounds disclosed`} />
        </Kpi>
        <Kpi label="Equity rounds" value={String(st.count)}>
          <Delta now={st.count} before={d.prev?.count} label={vs || `${st.count - st.disclosed} undisclosed`} />
        </Kpi>
        <Kpi label="Median round" value={money(st.median)}>
          <Text style={s.kd}>{st.under5} rounds under $5M</Text>
        </Kpi>
        <Kpi label="Largest round" value={money(st.largest?.amountUsdM)}>
          <Text style={s.kd}>{st.largest ? `${st.largest.company}${st.largest.lead ? `, ${st.largest.lead}` : ""}` : "None disclosed"}</Text>
        </Kpi>
        <Kpi label="Growth and late stage" value={money(st.growth.amount)}>
          <Text style={s.kd}>
            {roundsWord(st.growth.count)}, {Math.round(st.growth.share)}% of the money
          </Text>
        </Kpi>
        {d.bench ? (
          <Kpi label={`${d.bench.outlet} total`} value={money(d.bench.totalUsdM)}>
            {d.bench.changePct == null ? (
              <Text style={s.kd}>Their monthly report</Text>
            ) : (
              <Text style={s.kd}>
                <Text style={d.bench.changePct >= 0 ? s.up : s.down}>{pctText(d.bench.changePct)}</Text> on last month
              </Text>
            )}
          </Kpi>
        ) : (
          <Kpi label="Secondary sales left out" value={String(d.secondaries.count)}>
            <Text style={s.kd}>{d.secondaries.total ? `${money(d.secondaries.total)} of shares changed hands` : "No new money in these"}</Text>
          </Kpi>
        )}
      </View>

      <View style={s.card} wrap={false}>
        <Text style={s.cardH}>{trendTitle(d.trend, unit)}</Text>
        <Text style={s.cardM}>
          Equity raised by {unit}, last {d.trend.length} {unit}s
        </Text>
        <TrendBars trend={d.trend} height={70} labels />
      </View>

      <View style={s.card}>
        <Text style={s.cardH}>Money by sector</Text>
        <Text style={s.cardM}>Share of the {money(st.total)} raised; the busiest sub-sectors under each</Text>
        <HBars
          rows={sectors.map((x) => ({
            name: `${x.name} (${x.count})`,
            amount: x.amount,
            colour: sectorColour(x.name),
            value: `${money(x.amount)} · ${Math.round(x.share)}%`,
            note:
              x.subs
                .filter((u) => u.name !== "Not tagged yet")
                .slice(0, 3)
                .map((u) => `${u.name} ${u.count}`)
                .join(" · ") || undefined,
          }))}
        />
      </View>

      <View style={s.row2} wrap={false}>
        <View style={s.col2}>
          <View style={s.card}>
            <Text style={s.cardH}>
              {early} of {roundsWord(st.count)} were seed or early stage
            </Text>
            <Text style={s.cardM}>Equity rounds by stage</Text>
            <Donut st={st} />
          </View>
        </View>
        <View style={s.col2}>
          <View style={s.card}>
            <Text style={s.cardH}>Median round {money(st.median)}</Text>
            <Text style={s.cardM}>How many rounds of each size</Text>
            <Sizes st={st} />
          </View>
        </View>
      </View>

      <View style={s.row2} wrap={false}>
        <View style={s.col2}>
          {cities ? (
            <View style={s.card}>
              <Text style={s.cardH}>{cities[0] ? `${cities[0].name} raised the most` : "Money by city"}</Text>
              <Text style={s.cardM}>By the company&apos;s home city, where reported</Text>
              <HBars narrow rows={cities.map((c) => ({ name: `${c.name} (${c.count})`, amount: c.amount }))} />
            </View>
          ) : (
            <View style={s.card}>
              <Text style={s.cardH}>{st.investors[0] ? `${st.investors[0].name} led the most money` : "Biggest investors by money"}</Text>
              <Text style={s.cardM}>Rounds each one led, credited in full</Text>
              <HBars narrow rows={st.investors.slice(0, 6).map((i) => ({ name: `${i.name} (${i.count})`, amount: i.amount }))} />
            </View>
          )}
        </View>
        <View style={s.col2}>
          <View style={s.card}>
            <Text style={s.cardH}>{repeat[0] ? `${repeat[0].name} backed ${roundsWord(repeat[0].count)}` : "Most active investors"}</Text>
            <Text style={s.cardM}>Investors in two or more rounds, lead or not</Text>
            {repeat.length ? (
              repeat.map((r) => (
                <View key={r.name} style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 3.2, borderBottomWidth: 0.4, borderBottomColor: C.rule2 }}>
                  <Text style={{ fontSize: 8, color: C.ink2, flex: 1, paddingRight: 6 }}>{r.name}</Text>
                  <Text style={{ fontSize: 8, color: C.muted, marginRight: 8 }}>{r.led ? `led ${r.led}` : ""}</Text>
                  <Text style={{ fontSize: 8, fontWeight: 600, color: C.ink }}>{roundsWord(r.count)}</Text>
                </View>
              ))
            ) : (
              <Text style={{ fontSize: 8, color: C.muted }}>No investor was in more than one round.</Text>
            )}
          </View>
        </View>
      </View>
    </View>
  );
}

// ─── India: behind the headlines ───

/** What the articles add: traction behind the money, where it goes, what investors said and secondaries left out. */
function FromArticles({ d }: { d: LetterData }) {
  const cov = briefCoverage(d.deals);
  if (!cov.read) return null;
  const month = d.kind === "MONTH";
  const rows = tractionRows(d.deals, month ? 12 : 6);
  const uses = fundUses(d.deals);
  const said = investorLines(d.deals, d.column?.picks ?? d.week?.picks ?? [], month ? 3 : 2);
  const maxUse = Math.max(1, ...uses.map((u) => u.count));
  // Flows on after the numbers (no forced page break), so a short numbers section leaves no half-empty page.
  return (
    <View style={{ marginTop: 14 }}>
      <View minPresenceAhead={160} />
      <Text style={s.kicker}>India · Behind the headlines</Text>
      <Text style={s.h2}>{uses[0] ? `The most common use of new money: ${uses[0].name.charAt(0).toLowerCase()}${uses[0].name.slice(1)}` : "What the articles add"}</Text>
      <Text style={s.h2sub}>
        Articles read for {cov.read} of {cov.of} rounds. Figures as the articles wrote them; nothing here is worked out.
      </Text>
      {rows.length > 0 && (
        <View style={s.card}>
          <Text style={s.cardH}>Traction behind the money</Text>
          <Text style={s.cardM}>Rounds whose articles gave revenue, scale or a valuation, largest first</Text>
          <View style={s.th}>
            <Text style={[s.thT, { width: "24%" }]}>Round</Text>
            <Text style={[s.thT, { width: "52%" }]}>Traction</Text>
            <Text style={[s.thT, { width: "24%" }]}>Valuation</Text>
          </View>
          {rows.map((r) => (
            <View key={r.id} style={s.tr} wrap={false}>
              <View style={{ width: "24%", paddingRight: 6 }}>
                <Text style={[s.td, { color: C.ink, fontWeight: 600 }]}>{r.company}</Text>
                <Text style={{ fontSize: 7, color: C.muted }}>
                  {money(r.amountUsdM)} · {roundLabel(r.round)}
                </Text>
              </View>
              <Text style={[s.td, { width: "52%", paddingRight: 8 }]}>{r.brief?.traction ?? "–"}</Text>
              <Text style={[s.td, { width: "24%" }]}>{r.brief?.valuation ?? "–"}</Text>
            </View>
          ))}
        </View>
      )}
      <View style={s.row2} wrap={false}>
        {uses.length > 0 && (
          <View style={s.col2}>
            <View style={s.card}>
              <Text style={s.cardH}>Where the money goes</Text>
              <Text style={s.cardM}>Rounds by stated use of funds; a round can count twice</Text>
              {uses.slice(0, 7).map((u) => (
                <View key={u.name} style={s.hb}>
                  <Text style={[s.hbName, { width: 108 }]}>{u.name}</Text>
                  <View style={s.hbTrack}>
                    <View style={{ width: `${(u.count / maxUse) * 100}%`, height: 7, borderRadius: 3.5, backgroundColor: C.accent }} />
                  </View>
                  <Text style={[s.hbVal, { width: 24 }]}>{u.count}</Text>
                </View>
              ))}
            </View>
          </View>
        )}
        {said.length > 0 && (
          <View style={s.col2}>
            <View style={s.card}>
              <Text style={s.cardH}>What investors said</Text>
              <Text style={s.cardM}>As the articles reported it</Text>
              {said.map((q) => (
                <View key={q.company} style={{ marginBottom: 7, borderLeftWidth: 2, borderLeftColor: C.accentMid, paddingLeft: 7 }}>
                  <Text style={{ fontFamily: "Serif", fontStyle: "italic", fontSize: 8.5, lineHeight: 1.45, color: C.ink2 }}>{q.text}</Text>
                  <Text style={{ fontSize: 7, color: C.muted, marginTop: 2 }}>
                    {q.company}
                    {q.outlet ? `, via ${q.outlet}` : ""}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        )}
      </View>
      {d.secondaries.count > 0 && (
        <Text style={{ fontSize: 8.5, color: C.ink2, marginBottom: 8 }}>
          <Text style={{ fontWeight: 600 }}>Shares that changed hands: </Text>
          {d.secondaries.count} secondary {d.secondaries.count === 1 ? "sale" : "sales"}
          {d.secondaries.total ? ` worth ${money(d.secondaries.total)}` : ""} left out of the totals, as no new money went to the company.
        </Text>
      )}
    </View>
  );
}

// ─── India: sector by sector ───

function Sectors({ d, urlFor }: { d: LetterData; urlFor: (n: string) => string | null }) {
  const takes = d.column?.sectors ?? [];
  return (
    <View break>
      <Text style={s.kicker}>India · Sector by sector</Text>
      <Text style={s.h2}>The editor&apos;s take on each sector</Text>
      <Text style={s.h2sub}>Ranked by money raised.</Text>
      {d.stats.sectors.map((x) => {
        const take = takes.find((t) => t.name === x.name || LEGACY_SECTORS[t.name] === x.name);
        const top = x.deals.filter((r) => r.amountUsdM != null).slice(0, 3);
        return (
          <View key={x.name} style={[s.sec, { paddingBottom: 10, borderBottomWidth: 0.4, borderBottomColor: C.rule2 }]} wrap={false}>
            <View style={[s.secDot, { backgroundColor: sectorColour(x.name) }]} />
            <View style={{ flex: 1 }}>
              <View style={s.secTop}>
                <Text style={s.secName}>{x.name}</Text>
                <Text style={s.secFig}>
                  {x.amount ? money(x.amount) : "Undisclosed"} · {roundsWord(x.count)} · {Math.round(x.share)}% of the money
                </Text>
              </View>
              {take && <Rich text={take.headline} urlFor={urlFor} style={s.secH} />}
              {take && <Rich text={take.text} urlFor={urlFor} style={s.secT} />}
              {top.length > 0 && <Text style={s.secDeals}>Largest: {top.map((r) => `${r.company} ${money(r.amountUsdM)}${r.lead ? ` (${r.lead})` : ""}`).join(" · ")}</Text>}
            </View>
          </View>
        );
      })}
    </View>
  );
}

// ─── United States ───

function UsPage({ d }: { d: LetterData }) {
  const us = d.us;
  if (!us) return null;
  const st = us.stats;
  const take = d.column?.us ?? d.week?.us ?? null;
  const both = bothMarkets(d.deals, us.deals);
  const top = us.deals.filter((x) => x.amountUsdM != null).slice(0, 8);
  const usUrl = (name: string) => (us.deals.find((x) => x.company === name) ?? us.deals.find((x) => x.company.toLowerCase() === name.toLowerCase()))?.sources[0]?.url ?? null;
  const c = change(st.total, us.prevTotal);
  return (
    <View break>
      <Chip text="United States" us />
      <Text style={s.h2}>
        {money(st.total)} across {roundsWord(st.count)}
        {c != null ? `, ${c >= 0 ? "up" : "down"} ${Math.abs(Math.round(c))}%` : ""}
      </Text>
      <Text style={s.h2sub}>US equity rounds from US news and SEC Form D filings, for context on what India may see next.</Text>
      {take && (
        <View style={[s.box, { backgroundColor: C.usSoft }]} wrap={false}>
          <Text style={[s.kicker, { color: C.us }]}>What it means for India</Text>
          <Rich text={take} urlFor={usUrl} style={{ fontFamily: "Serif", fontSize: 10.5, lineHeight: 1.55, color: C.ink }} />
        </View>
      )}
      {both.length > 0 && (
        <View style={s.card} wrap={false}>
          <Text style={s.cardH}>Backed in both markets</Text>
          <Text style={s.cardM}>Sub-sectors with rounds in India and the US this {d.kind === "MONTH" ? "month" : "week"}</Text>
          <View style={s.th}>
            <Text style={[s.thT, { width: "46%" }]}>Sub-sector</Text>
            <Text style={[s.thT, { width: "27%", textAlign: "right" }]}>India</Text>
            <Text style={[s.thT, { width: "27%", textAlign: "right" }]}>United States</Text>
          </View>
          {both.map((b) => (
            <View key={b.name} style={s.tr}>
              <Text style={[s.td, { width: "46%", color: C.ink, fontWeight: 600 }]}>{b.name}</Text>
              <Text style={[s.td, { width: "27%", textAlign: "right" }]}>
                {roundsWord(b.india)}
                {b.indiaAmount ? `, ${money(b.indiaAmount)}` : ""}
              </Text>
              <Text style={[s.td, { width: "27%", textAlign: "right" }]}>
                {roundsWord(b.us)}
                {b.usAmount ? `, ${money(b.usAmount)}` : ""}
              </Text>
            </View>
          ))}
        </View>
      )}
      <View style={s.kpis}>
        <Kpi label="Median round" value={money(st.median)}>
          <Text style={s.kd}>{st.under5} rounds under $5M</Text>
        </Kpi>
        <Kpi label="Largest round" value={money(st.largest?.amountUsdM)}>
          <Text style={s.kd}>{st.largest?.company ?? "None disclosed"}</Text>
        </Kpi>
        <Kpi label="Growth and late stage" value={money(st.growth.amount)}>
          <Text style={s.kd}>{Math.round(st.growth.share)}% of the money</Text>
        </Kpi>
      </View>
      <View style={s.row2} wrap={false}>
        <View style={s.col2}>
          <View style={s.card}>
            <Text style={s.cardH}>Biggest rounds</Text>
            <Text style={s.cardM}>Largest first</Text>
            {top.map((x) => (
              <View key={x.id} style={{ flexDirection: "row", paddingVertical: 3.2, borderBottomWidth: 0.4, borderBottomColor: C.rule2 }}>
                <View style={{ flex: 1, paddingRight: 6 }}>
                  <Text style={{ fontSize: 8, fontWeight: 600, color: C.ink }}>{x.company}</Text>
                  <Text style={{ fontSize: 6.8, color: C.muted }}>
                    {x.sector}
                    {x.origin === "FORM_D" ? " · SEC filing" : x.lead ? ` · ${x.lead}` : ""}
                  </Text>
                </View>
                <Text style={{ fontSize: 8.5, fontWeight: 700, color: C.ink }}>{money(x.amountUsdM)}</Text>
              </View>
            ))}
          </View>
        </View>
        <View style={s.col2}>
          <View style={s.card}>
            <Text style={s.cardH}>{st.sectors[0] ? `${st.sectors[0].name} took ${Math.round(st.sectors[0].share)}%` : "Money by sector"}</Text>
            <Text style={s.cardM}>US equity by sector</Text>
            <HBars
              narrow
              rows={st.sectors
                .filter((x) => x.amount > 0)
                .slice(0, 8)
                .map((x) => ({ name: `${x.name} (${x.count})`, amount: x.amount, colour: sectorColour(x.name) }))}
            />
          </View>
        </View>
      </View>
    </View>
  );
}

// ─── Appendix ───

const W = { co: "23%", sec: "20%", rd: "14%", amt: "10%", lead: "23%", date: "10%" };
function Table({ deals, title, sub, kicker }: { deals: FundingDealItem[]; title: string; sub: string; kicker: string }) {
  return (
    <View break>
      <Text style={s.kicker}>{kicker}</Text>
      <Text style={s.h2}>{title}</Text>
      <Text style={s.h2sub}>{sub}</Text>
      <View style={s.th} fixed>
        <Text style={[s.thT, { width: W.co, paddingLeft: 3 }]}>Company</Text>
        <Text style={[s.thT, { width: W.sec }]}>Sector</Text>
        <Text style={[s.thT, { width: W.rd }]}>Round</Text>
        <Text style={[s.thT, { width: W.amt, textAlign: "right", paddingRight: 8 }]}>Amount</Text>
        <Text style={[s.thT, { width: W.lead }]}>Lead</Text>
        <Text style={[s.thT, { width: W.date }]}>Reported</Text>
      </View>
      {deals.map((r, i) => (
        <View key={r.id} style={i % 2 ? s.tr : [s.tr, { backgroundColor: C.canvas }]} wrap={false}>
          <View style={{ width: W.co, paddingRight: 6, paddingLeft: 3 }}>
            {r.sources[0] ? (
              <Link src={r.sources[0].url} style={[s.td, { color: C.ink, fontWeight: 600, textDecoration: "none" }]}>
                {r.company}
              </Link>
            ) : (
              <Text style={[s.td, { color: C.ink, fontWeight: 600 }]}>{r.company}</Text>
            )}
            {r.ours && <Text style={{ fontSize: 6.5, color: C.accent, fontWeight: 600 }}>{r.ours}</Text>}
          </View>
          <View style={{ width: W.sec, flexDirection: "row", alignItems: "flex-start", paddingRight: 8 }}>
            <View style={{ width: 5, height: 5, borderRadius: 1.5, backgroundColor: sectorColour(r.sector), marginRight: 4, marginTop: 3 }} />
            <Text style={[s.td, { flex: 1 }]}>{r.sector}</Text>
          </View>
          <Text style={[s.td, { width: W.rd, paddingRight: 6 }]}>{roundLabel(r.round)}</Text>
          <Text style={[s.td, { width: W.amt, textAlign: "right", paddingRight: 8, fontWeight: 600, color: C.ink }]}>{r.amountUsdM == null ? "–" : money(r.amountUsdM)}</Text>
          <Text style={[s.td, { width: W.lead, paddingRight: 6 }]}>{r.lead ?? "–"}</Text>
          <Text style={[s.td, { width: W.date }]}>{shortDate(r.date)}</Text>
        </View>
      ))}
    </View>
  );
}

function Letter({ d }: { d: LetterData }) {
  const urlFor = (name: string) => {
    if (d.bench && name === d.bench.outlet) return d.bench.url;
    return (d.deals.find((x) => x.company === name) ?? d.deals.find((x) => x.company.toLowerCase() === name.toLowerCase()))?.sources[0]?.url ?? null;
  };
  const month = d.kind === "MONTH";
  const usTop = d.us ? d.us.deals.filter((x) => x.amountUsdM != null).slice(0, 25) : [];
  return (
    <Document title={`Niveshaay ${month ? "funding letter" : "weekly funding note"}, ${d.label}`} author="Niveshaay" subject="Indian and US startup and growth equity">
      <Cover d={d} urlFor={urlFor} />
      <Page size="A4" style={s.page} wrap>
        <Frame d={d} />
        <IndiaLetter d={d} urlFor={urlFor} />
        <IndiaNumbers d={d} />
        <FromArticles d={d} />
        {month && <Sectors d={d} urlFor={urlFor} />}
        <UsPage d={d} />
        <Table kicker="Appendix · India" deals={d.deals} title={month ? "Every Indian equity round" : "Every Indian equity round this week"} sub={`${roundsWord(d.deals.length)}, largest first. Company names link to the first report.`} />
        {usTop.length > 0 && (
          <Table kicker="Appendix · United States" deals={usTop} title="The largest US rounds" sub={`The ${usTop.length} largest of ${roundsWord(d.us?.stats.count ?? 0)}. Company names link to the first report or filing.`} />
        )}
        <Text style={s.note}>
          How this is made: Indian equity rounds reported by Entrackr, Inc42, VCCircle, Mint, YourStory and Economic Times, read from Google News twice a day; US rounds from US funding news and SEC Form D filings. Code
          leaves out talks and plans, IPOs, listed-share trades, corporate joint ventures and secondary sales, and merges the same round reported by several outlets. Amounts in US$ at Rs 90 to the dollar. Investor totals
          credit each round in full to its lead. Our India total is wider than Entrackr&apos;s: it also counts pre-IPO rounds and traditional businesses. Each new Indian round&apos;s articles are read by AI and a fact is
          kept only when its figures are in the article. The text is written by AI from the deal list and those facts, and every figure in it is checked against them
          {d.unchecked.length ? `; these could not be matched and should be checked before quoting: ${d.unchecked.join(", ")}` : ""}.
        </Text>
      </Page>
    </Document>
  );
}

/** The letter as PDF bytes. */
export async function renderLetter(d: LetterData): Promise<Buffer> {
  registerFonts();
  return renderToBuffer(<Letter d={d} />);
}

/** "Niveshaay funding letter October 2026.pdf" */
export const letterFileName = (d: LetterData) => `Niveshaay ${d.kind === "MONTH" ? "funding letter" : "weekly funding note"} ${d.label.replace(/[–]/g, "-")}.pdf`;

/** The WhatsApp caption that goes with the PDF. */
export function letterCaption(d: LetterData): string {
  const headline = plain(d.column?.headline ?? d.week?.headline ?? "");
  const ch = d.prev ? change(d.stats.total, d.prev.total) : null;
  const lines = [
    d.kind === "MONTH" ? `📊 *Funding letter: ${d.label}*` : `🗞️ *Weekly funding note: ${d.label}*`,
    `*${headline}*`,
    d.column ? plain(d.column.standfirst) : "",
    `🇮🇳 ${money(d.stats.total)} across ${d.stats.count} equity rounds${d.prev && ch != null ? ` (${ch >= 0 ? "+" : ""}${ch}% on ${d.prev.label})` : ""}`,
    pickLines(d.column?.picks ?? d.week?.picks, 1).slice(1).join("\n"),
    d.us ? `🇺🇸 US: ${money(d.us.stats.total)} across ${d.us.stats.count} rounds` : "",
  ];
  return lines.filter(Boolean).join("\n\n");
}
