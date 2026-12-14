import "server-only";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { ReactNode } from "react";
import { ImageResponse } from "next/og";
import type { Tone } from "@/lib/domain/resultChange";
import type { Sheet, SheetMix, SheetRow, Tile } from "@/lib/domain/resultSheet";

// The result images on the server (SPEC §15.25: results made from a WhatsApp MIS are sent with no browser). The same
// built Sheet as the desk's ResultImages, drawn with next/og (flex layout, inline styles) at 1600 px wide (2x of 800).
// Text is kept to the bundled font's characters, so next/og never fetches a font from the internet for a missing glyph.

const S = 2;
const px = (n: number) => n * S;
const W = 800;
const C = { ink: "#1B2316", muted: "#5B6352", olive: "#456134", dark: "#2F4423", key: "#E4EADA", tint: "#EEF1E6", rule: "#D9DDD0", border: "#C9D1BC", hair: "#E6E7DE", good: "#2F6A12", bad: "#A3341F", sub: "#3F4738" };
const tone = (t: Tone) => (t === "good" ? C.good : t === "bad" ? C.bad : C.ink);

/** Only characters the bundled font has: Latin-1, and the few symbols results use. Anything else becomes "?". */
export const safe = (s: string) => s.replace(/[^ -~ -ÿ₹−–·…‘’“”•]/g, "?");

let logoUri: string | null = null;
const logo = () => (logoUri ??= `data:image/png;base64,${readFileSync(path.join(process.cwd(), "public/result-logo.png")).toString("base64")}`);

/** Lines a text takes at a font size in a width (an estimate on the safe side: average glyph ≈ 0.52 em). */
const linesOf = (text: string, size: number, width: number) => Math.max(1, Math.ceil((text.length * size * 0.52) / width));

function Text({ children, size, color = C.ink, bold, style }: { children: string; size: number; color?: string; bold?: boolean; style?: React.CSSProperties }) {
  return <div style={{ display: "flex", fontSize: px(size), color, fontWeight: bold ? 700 : 400, lineHeight: 1.4, ...style }}>{safe(children)}</div>;
}

function Top({ tag }: { tag: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", height: px(46) }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- next/og draws plain img elements */}
      <img src={logo()} width={px(118)} height={px(45)} alt="" />
      <Text size={13} color={C.muted} style={{ paddingTop: px(6) }}>
        {tag}
      </Text>
    </div>
  );
}

const COLS = (s: Sheet) => (s.changeOnly ? [0.4, 0.2, ...s.columns.map(() => 0.4 / s.columns.length)] : s.columns.length === 1 ? [0.4, 0.2, 0.2, 0.2] : [0.31, 0.13, 0.13, 0.15, 0.13, 0.15]);
const rowH = (r: SheetRow) => (r.look === "key" ? 42 : r.look === "heading" ? 36 : r.look === "line" ? 40 : 34);

function Table({ s }: { s: Sheet }) {
  const w = COLS(s);
  const inner = W - 80;
  const cell = (i: number, children: ReactNode, style: React.CSSProperties = {}) => (
    <div key={i} style={{ display: "flex", width: px(inner * (w[i] ?? 0.15)), justifyContent: i === 0 ? "flex-start" : "flex-end", alignItems: "center", padding: `0 ${px(12)}px`, ...style }}>
      {children}
    </div>
  );
  const head = [s.current, ...s.columns.flatMap((c) => (s.changeOnly ? [c.change] : [c.figure, c.change]))];
  return (
    <div style={{ display: "flex", flexDirection: "column", border: `${px(1)}px solid ${C.border}`, borderRadius: px(10), overflow: "hidden" }}>
      <div style={{ display: "flex", height: px(42), background: C.dark }}>
        {cell(0, <Text size={13} color="#FFFFFF" bold>₹ Cr</Text>)}
        {head.map((h, i) => cell(i + 1, <Text size={13} color="#FFFFFF" bold>{h}</Text>))}
      </div>
      {s.rows.map((r) => {
        const key = r.look === "key" || r.look === "heading";
        const sub = r.look === "sub" || r.look === "part";
        const size = key ? 16 : sub ? 13.5 : 15;
        const fig = (t: string) => <Text size={size} bold={key || r.look === "line"} color={sub ? C.sub : C.ink}>{t}</Text>;
        const chg = (t: string, tn: Tone) => <Text size={sub ? 13.5 : 14} bold color={tone(tn)}>{t}</Text>;
        const cells: ReactNode[] = [fig(r.cur.text)];
        for (const c of r.compares) {
          if (!s.changeOnly) cells.push(fig(c.figure.text));
          cells.push(chg(c.change.text, c.change.tone));
        }
        return (
          <div key={r.id} style={{ display: "flex", height: px(rowH(r)), background: key ? C.key : "#FFFFFF", borderTop: `${px(1)}px solid ${C.rule}` }}>
            {cell(0, <Text size={size} bold={key || r.look === "line"} color={sub ? C.sub : C.ink} style={{ paddingLeft: px(sub ? 14 : 0) }}>{r.label}</Text>)}
            {r.look === "heading" ? null : cells.map((c, i) => cell(i + 1, c))}
          </div>
        );
      })}
    </div>
  );
}

function Tiles({ tiles, per }: { tiles: Tile[]; per: number }) {
  const gap = 10;
  const w = (W - 80 - gap * (per - 1)) / per;
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: px(gap) }}>
      {tiles.map((t) => (
        <div key={t.id} style={{ display: "flex", flexDirection: "column", width: px(w), height: px(78), border: `${px(1)}px solid ${C.hair}`, borderRadius: px(10), background: "#FAFAF6", padding: `${px(10)}px ${px(12)}px` }}>
          <Text size={12.5} color={C.muted} style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {t.label}
          </Text>
          <Text size={per === 4 ? 20 : 22} bold>{t.value}</Text>
          <Text size={12} bold color={t.tone === "neutral" ? C.muted : tone(t.tone)}>{t.sub}</Text>
        </div>
      ))}
    </div>
  );
}
const tilesH = (n: number, per: number) => (n ? Math.ceil(n / per) * 78 + (Math.ceil(n / per) - 1) * 10 : 0);

const RAMP = ["#2F4423", "#456134", "#6B8A55", "#97AE80", "#C2D0B2", "#DDE4D3"];
const swatch = (i: number, n: number, others: boolean) => (others ? RAMP[5] : RAMP[Math.min(i, 4)] ?? RAMP[4]) as string;

function Donut({ m }: { m: SheetMix }) {
  const size = 150;
  const r = 72;
  const ir = 46;
  const c = size / 2;
  const total = m.parts.reduce((t, p) => t + p.value, 0) || 1;
  // Each slice starts where the ones before it end (prefix sums, no mutation during render).
  const starts = m.parts.map((_, i) => m.parts.slice(0, i).reduce((t, p) => t + p.value, 0));
  const pt = (rad: number, a: number) => `${c + rad * Math.cos(a)} ${c + rad * Math.sin(a)}`;
  const paths = m.parts.map((p, i) => {
    const a0 = -Math.PI / 2 + ((starts[i] ?? 0) / total) * Math.PI * 2;
    const a1 = -Math.PI / 2 + (((starts[i] ?? 0) + p.value) / total) * Math.PI * 2;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const d = m.parts.length === 1 ? `M ${pt(r, 0)} A ${r} ${r} 0 1 1 ${pt(r, Math.PI)} A ${r} ${r} 0 1 1 ${pt(r, 0)} Z` : `M ${pt(r, a0)} A ${r} ${r} 0 ${large} 1 ${pt(r, a1)} L ${pt(ir, a1)} A ${ir} ${ir} 0 ${large} 0 ${pt(ir, a0)} Z`;
    return <path key={p.id} d={d} fill={swatch(i, m.parts.length, p.id === "others")} stroke="#FFFFFF" strokeWidth={1.5} />;
  });
  return (
    <div style={{ display: "flex", position: "relative", width: px(size), height: px(size) }}>
      <svg width={px(size)} height={px(size)} viewBox={`0 0 ${size} ${size}`}>
        {paths}
        {m.parts.length === 1 && <circle cx={c} cy={c} r={ir} fill="#FFFFFF" />}
      </svg>
      <div style={{ position: "absolute", left: 0, top: px(52), width: px(size), display: "flex", flexDirection: "column", alignItems: "center" }}>
        <Text size={20} bold>{m.sum >= 1000 ? Math.round(m.sum).toLocaleString("en-IN") : m.sum.toFixed(1)}</Text>
        <Text size={11} color={C.muted}>₹ Cr</Text>
      </div>
    </div>
  );
}

function Mix({ m, width }: { m: SheetMix; width: number }) {
  const cols = [0.52, 0.18, 0.14, 0.16];
  const cell = (i: number, children: ReactNode) => (
    <div key={i} style={{ display: "flex", width: px(width * (cols[i] ?? 0.16)), justifyContent: i === 0 ? "flex-start" : "flex-end", alignItems: "center" }}>
      {children}
    </div>
  );
  return (
    <div style={{ display: "flex", flexDirection: "column", width: px(width) }}>
      <Text size={17} bold style={{ marginBottom: px(10) }}>{m.title}</Text>
      <div style={{ display: "flex", justifyContent: "center", marginBottom: px(12) }}>
        <Donut m={m} />
      </div>
      <div style={{ display: "flex", height: px(24), borderBottom: `${px(1.5)}px solid ${C.dark}` }}>
        {cell(0, <Text size={11.5} color={C.muted}>{m.partsHead}</Text>)}
        {cell(1, <Text size={11.5} color={C.muted}>₹ Cr</Text>)}
        {cell(2, <Text size={11.5} color={C.muted}>Share</Text>)}
        {cell(3, <Text size={11.5} color={C.muted}>{m.changeHead}</Text>)}
      </div>
      {m.parts.map((p, i) => (
        <div key={p.id} style={{ display: "flex", height: px(28), borderBottom: `${px(1)}px solid ${C.hair}` }}>
          {cell(
            0,
            <div style={{ display: "flex", alignItems: "center", gap: px(8) }}>
              <div style={{ width: px(10), height: px(10), borderRadius: px(2), background: swatch(i, m.parts.length, p.id === "others") }} />
              <Text size={13}>{p.label}</Text>
            </div>,
          )}
          {cell(1, <Text size={13}>{p.value.toFixed(2)}</Text>)}
          {cell(2, <Text size={13} bold>{`${Math.round(p.share)}%`}</Text>)}
          {cell(3, <Text size={13} color={tone(p.change.tone)}>{p.change.text}</Text>)}
        </div>
      ))}
      {m.shift && <Text size={13} style={{ marginTop: px(8) }}>{m.shift}</Text>}
    </div>
  );
}
const mixH = (m: SheetMix, width: number) => 34 + 150 + 12 + 24 + m.parts.length * 28 + (m.shift ? 8 + linesOf(m.shift, 13, width) * 19 : 0);

function Foot({ lines }: { lines: string[] }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", borderTop: `${px(1)}px solid ${C.hair}`, marginTop: px(26), padding: `${px(12)}px ${px(40)}px 0` }}>
      {lines.map((l, i) => (
        <Text key={i} size={12.5} color={C.muted} style={{ lineHeight: 1.5 }}>
          {l}
        </Text>
      ))}
    </div>
  );
}
const footH = (lines: string[]) => 26 + 12 + lines.reduce((t, l) => t + linesOf(l, 12.5, W - 80) * 19, 0) + 30;

function Frame({ children, height }: { children: ReactNode; height: number }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", width: px(W), height: px(height), background: "#FFFFFF", color: C.ink }}>
      <div style={{ display: "flex", height: px(6), background: C.olive }} />
      {children}
    </div>
  );
}

function body2(s: Sheet): { node: ReactNode; height: number } {
  const two = s.mixes.length === 2;
  const mw = two ? (W - 80 - 32) / 2 : W - 80;
  const mixesH = s.mixes.length ? Math.max(...s.mixes.map((m) => mixH(m, mw))) : 0;
  const groupsH = s.groups.reduce((t, g) => t + 34 + tilesH(g.tiles.length, 4) + 18, 0);
  const essence = s.essence ? 18 + linesOf(s.essence, 15, W - 116) * 22 + 30 : 0;
  return {
    height: essence + mixesH + (s.mixes.length ? 26 : 0) + groupsH,
    node: (
      <div style={{ display: "flex", flexDirection: "column" }}>
        {s.essence && (
          <div style={{ display: "flex", background: C.tint, borderRadius: px(12), padding: `${px(15)}px ${px(18)}px`, marginBottom: px(18) }}>
            <Text size={15}>{s.essence}</Text>
          </div>
        )}
        {s.mixes.length > 0 && (
          <div style={{ display: "flex", gap: px(32), marginBottom: px(26) }}>
            {s.mixes.map((m) => (
              <Mix key={m.id} m={m} width={mw} />
            ))}
          </div>
        )}
        {s.groups.map((g) => (
          <div key={g.name} style={{ display: "flex", flexDirection: "column", marginBottom: px(18) }}>
            <Text size={17} bold style={{ marginBottom: px(10) }}>{g.name}</Text>
            <Tiles tiles={g.tiles} per={4} />
          </div>
        ))}
      </div>
    ),
  };
}

async function png(node: ReactNode, height: number): Promise<Buffer> {
  const r = new ImageResponse(<Frame height={height}>{node}</Frame>, { width: px(W), height: px(height) });
  return Buffer.from(await r.arrayBuffer());
}

/** The result as PNGs: one, or two when the sheet's layout says so (§15.24). */
export async function renderSheet(s: Sheet): Promise<Buffer[]> {
  const two = s.layout.images === 2;
  const headH = 30 + 46 + 16 + 44 + 26 + 18;
  const headline = s.headline ? linesOf(s.headline, 16, W - 116) * 24 + 30 + 18 : 0;
  const tableH = 42 + s.rows.reduce((t, r) => t + rowH(r) + 1, 0) + 2;
  const keyH = s.layout.keyStrip && s.keyMetrics.length ? 24 + 34 + tilesH(s.keyMetrics.length, 3) : 0;
  const foot1 = [s.footnote, ...s.notes, ...(!two && s.layout.image2 && s.image2Note ? [s.image2Note] : [])].filter(Boolean);
  const b2 = !two && s.layout.image2 ? body2(s) : null;
  const h1 = headH + headline + tableH + keyH + (b2 ? 26 + b2.height : 0) + footH(foot1);
  const image1 = (
    <div style={{ display: "flex", flexDirection: "column", padding: `${px(24)}px ${px(40)}px 0` }}>
      <Top tag={two ? `${s.kindLabel} · 1 of 2` : s.kindLabel} />
      <Text size={38} bold style={{ marginTop: px(16), lineHeight: 1.1 }}>{s.company}</Text>
      <Text size={13.5} color={C.muted} style={{ marginBottom: px(18) }}>{s.periodLine}</Text>
      {s.headline && (
        <div style={{ display: "flex", background: C.tint, borderRadius: px(12), padding: `${px(15)}px ${px(18)}px`, marginBottom: px(18) }}>
          <Text size={16} style={{ lineHeight: 1.5 }}>{s.headline}</Text>
        </div>
      )}
      <Table s={s} />
      {keyH > 0 && (
        <div style={{ display: "flex", flexDirection: "column", marginTop: px(24) }}>
          <Text size={17} bold style={{ marginBottom: px(10) }}>Key metrics</Text>
          <Tiles tiles={s.keyMetrics} per={3} />
        </div>
      )}
      {b2 && <div style={{ display: "flex", marginTop: px(26) }}>{b2.node}</div>}
    </div>
  );
  const out = [
    await png(
      <div style={{ display: "flex", flexDirection: "column" }}>
        {image1}
        <Foot lines={foot1} />
      </div>,
      h1,
    ),
  ];
  if (two) {
    const b = body2(s);
    const top = 30 + 46 + 16 + 44 + 26 + 18;
    const h2 = top + b.height + footH([s.image2Note]);
    out.push(
      await png(
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", flexDirection: "column", padding: `${px(24)}px ${px(40)}px 0` }}>
            <Top tag={`${s.company} · ${s.periodLabel} · 2 of 2`} />
            <Text size={38} bold style={{ marginTop: px(16), lineHeight: 1.1 }}>{s.company}</Text>
            <Text size={13.5} color={C.muted} style={{ marginBottom: px(18) }}>{s.image2Subtitle}</Text>
            {b.node}
          </div>
          <Foot lines={[s.image2Note]} />
        </div>,
        h2,
      ),
    );
  }
  return out;
}
