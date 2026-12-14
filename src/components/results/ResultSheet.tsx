"use client";

import type { ReactNode } from "react";
import type { Sheet, SheetMix, Tile } from "@/lib/domain/resultSheet";

// The result as images (SPEC §15.24): Image 1 (the P&L table, and the Key metrics strip when there is no Image 2) and
// Image 2 (essence line, up to 2 mixes, metric tiles in groups). The same nodes are the preview and the PNGs
// (resultExport.ts). With `onEdit`, every word is editable in place (labels); figures never are.

const RAMP = ["#2F4423", "#456134", "#6E8A55", "#9CB27F", "#C2CFAE", "#DDE3D1"];
const swatch = (i: number, n: number, others: boolean) => (others ? (RAMP[RAMP.length - 1] ?? "#DDE3D1") : (RAMP[Math.min(i, Math.max(0, n - 1), RAMP.length - 2)] ?? "#456134"));

type Edit = ((id: string, text: string) => void) | undefined;

/** A word on the image: editable in place in the maker; saved into labels by its id. */
function Words({ id, text, edit, as: Tag = "span", className }: { id: string; text: string; edit: Edit; as?: "span" | "p" | "div" | "h3"; className?: string }) {
  if (!edit) return <Tag className={className}>{text}</Tag>;
  // The whole word is selected on focus (and by Cmd/Ctrl+A), so typing replaces it; keyed by its text, so a saved word
  // remounts and React never writes into a node the person has edited (2026-12-14: typing mixed old and new text).
  const selectAll = (el: HTMLElement) => {
    const sel = window.getSelection();
    if (!sel) return;
    const range = document.createRange();
    range.selectNodeContents(el);
    sel.removeAllRanges();
    sel.addRange(range);
  };
  return (
    <Tag
      key={text}
      className={className}
      data-edit={id}
      contentEditable
      suppressContentEditableWarning
      role="textbox"
      aria-label={`Edit: ${text.slice(0, 40)}`}
      onBlur={(e) => {
        const t = (e.currentTarget.textContent ?? "").replace(/\s+/g, " ").trim();
        if (t !== text) edit(id, t);
      }}
      onFocus={(e) => selectAll(e.currentTarget)}
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a") {
          e.preventDefault();
          selectAll(e.currentTarget);
          return;
        }
        if (e.key === "Escape") {
          e.currentTarget.textContent = text;
          e.currentTarget.blur();
          return;
        }
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        }
      }}
    >
      {text}
    </Tag>
  );
}

function Top({ tag, edit }: { tag: string; edit: Edit }) {
  return (
    <div className="rs2-top">
      {/* eslint-disable-next-line @next/next/no-img-element -- a fixed small logo, drawn into the PNG */}
      <img className="rs2-logo" src="/result-logo.png" alt="Niveshaay" />
      <Words id="tag" text={tag} edit={edit} className="rs2-tag" />
    </div>
  );
}

function Tiles({ tiles, cols, edit }: { tiles: Tile[]; cols: 3 | 4; edit: Edit }) {
  return (
    <div className={`rs2-tiles c${cols}`}>
      {tiles.map((t) => (
        <div className="rs2-tile" key={t.id}>
          <Words id={t.labelId} text={t.label} edit={edit} className="rs2-tile-l" as="div" />
          <div className="rs2-tile-v">{t.value}</div>
          <Words id={`metric-sub:${t.id}`} text={t.sub} edit={edit} className={`rs2-tile-s ${t.tone}`} as="div" />
        </div>
      ))}
    </div>
  );
}

function Donut({ mix }: { mix: SheetMix }) {
  const size = 150;
  const r = 72;
  const ir = 46;
  const c = size / 2;
  const n = mix.parts.length;
  const total = mix.parts.reduce((s, p) => s + p.value, 0) || 1;
  const starts = mix.parts.map((_, i) => -Math.PI / 2 + (mix.parts.slice(0, i).reduce((s, q) => s + q.value, 0) / total) * Math.PI * 2);
  const arcs: ReactNode[] = mix.parts.map((p, i) => {
    const a0 = starts[i] ?? -Math.PI / 2;
    const a1 = a0 + (p.value / total) * Math.PI * 2;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const pt = (rad: number, a: number) => `${c + rad * Math.cos(a)} ${c + rad * Math.sin(a)}`;
    const d = n === 1 ? `M ${pt(r, 0)} A ${r} ${r} 0 1 1 ${pt(r, Math.PI)} A ${r} ${r} 0 1 1 ${pt(r, 0)} M ${pt(ir, 0)} A ${ir} ${ir} 0 1 0 ${pt(ir, Math.PI)} A ${ir} ${ir} 0 1 0 ${pt(ir, 0)}` : `M ${pt(r, a0)} A ${r} ${r} 0 ${large} 1 ${pt(r, a1)} L ${pt(ir, a1)} A ${ir} ${ir} 0 ${large} 0 ${pt(ir, a0)} Z`;
    return <path key={p.id} d={d} fill={swatch(i, n, p.id === "others")} stroke="#FFFFFF" strokeWidth={1.5} fillRule="evenodd" />;
  });
  return (
    <svg className="rs2-donut" width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${mix.title}: donut`}>
      {arcs}
      <text x={c} y={c + 2} textAnchor="middle" fontSize={20} fontWeight={700} fill="#1B2316">
        {mix.sum >= 1000 ? Math.round(mix.sum).toLocaleString("en-IN") : mix.sum.toFixed(1)}
      </text>
      <text x={c} y={c + 19} textAnchor="middle" fontSize={11} fill="#5B6352">
        ₹ Cr
      </text>
    </svg>
  );
}

function Mix({ mix, edit }: { mix: SheetMix; edit: Edit }) {
  const n = mix.parts.length;
  return (
    <div className="rs2-mix">
      <Words id={mix.labelId} text={mix.title} edit={edit} as="h3" />
      <div className="rs2-mixbody">
        <Donut mix={mix} />
        <table className="rs2-leg">
          <thead>
            <tr>
              <th scope="col">{mix.partsHead}</th>
              <th scope="col">₹ Cr</th>
              <th scope="col">Share</th>
              <th scope="col">{mix.changeHead}</th>
            </tr>
          </thead>
          <tbody>
            {mix.parts.map((p, i) => (
              <tr key={p.id}>
                <td>
                  <span className="sw" style={{ background: swatch(i, n, p.id === "others") }} />
                  <Words id={`mixpart:${mix.id}:${p.id}`} text={p.label} edit={edit} />
                </td>
                <td>{p.value >= 1000 ? Math.round(p.value).toLocaleString("en-IN") : p.value.toFixed(2)}</td>
                <td className="sh">{Math.round(p.share)}%</td>
                <td className={p.change.tone}>{p.change.text}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {mix.shift && <Words id={mix.shiftId} text={mix.shift} edit={edit} as="p" className="rs2-shift" />}
    </div>
  );
}

/** Image 2's content: the essence line, the mixes, the metric groups (also used under Image 1 for "one"). */
function Image2Body({ sheet, edit }: { sheet: Sheet; edit: Edit }) {
  const mixes = sheet.mixes.filter((m) => m.ties);
  return (
    <>
      {sheet.essence && <Words id="essence" text={sheet.essence} edit={edit} as="p" className="rs2-head" />}
      {mixes.length > 0 && (
        <div className={`rs2-mixes n${mixes.length}`}>
          {mixes.map((m) => (
            <Mix key={m.id} mix={m} edit={edit} />
          ))}
        </div>
      )}
      {sheet.groups.map((g) => (
        <section key={g.labelId}>
          <h3 className="rs2-h2">
            <Words id={g.labelId} text={g.name} edit={edit} />
          </h3>
          <Tiles tiles={g.tiles} cols={4} edit={edit} />
        </section>
      ))}
    </>
  );
}

function Table({ sheet, edit }: { sheet: Sheet; edit: Edit }) {
  const n = sheet.columns.length;
  // Widths (SPEC §15.24): label 31%, each figure 13%, each change 15%; one compare or Change only: the rest shared out.
  const cols = sheet.changeOnly ? [`${100 - 18 * (n + 1)}%`, "18%", ...sheet.columns.map(() => "18%")] : n === 2 ? ["31%", "13%", "13%", "15%", "13%", "15%"] : ["40%", "20%", "20%", "20%"];
  return (
    <table className="rs2-table">
      <colgroup>
        {cols.map((w, i) => (
          <col key={i} style={{ width: w }} />
        ))}
      </colgroup>
      <thead>
        <tr>
          <th scope="col">₹ Cr</th>
          <th scope="col" className="rs2-cur">
            {sheet.current}
          </th>
          {sheet.columns.map((c, i) => [
            sheet.changeOnly ? null : (
              <th scope="col" key={`f${i}`}>
                {c.figure}
              </th>
            ),
            <th scope="col" key={`c${i}`}>
              {c.change}
            </th>,
          ])}
        </tr>
      </thead>
      <tbody>
        {sheet.rows.map((r) => (
          <tr key={r.id} className={`rs2-row ${r.look}`} data-row={r.id}>
            <th scope="row" className="rs2-l">
              <Words id={r.labelId} text={r.label} edit={edit} />
            </th>
            <td className="rs2-cur" title={edit && r.cur.how ? r.cur.how : undefined}>
              {r.look === "heading" ? "" : r.cur.text}
            </td>
            {r.compares.map((c, i) => [
              sheet.changeOnly ? null : <td key={`f${i}`}>{r.look === "heading" ? "" : c.figure.text}</td>,
              <td key={`c${i}`} className={`rs2-chg ${c.change.tone}`}>
                {c.change.text}
              </td>,
            ])}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * The result's images, each a `.rs2` node 800 px wide: one or two, as the sheet's layout says. `onEdit` makes every word
 * editable in place (the maker); the output is the same nodes without it.
 */
export function ResultImages({ sheet, onEdit, imageRef }: { sheet: Sheet; onEdit?: (id: string, text: string) => void; imageRef?: (i: number, el: HTMLDivElement | null) => void }) {
  const two = sheet.layout.images === 2;
  const tag1 = two ? `${sheet.kindLabel} · 1 of 2` : sheet.kindLabel;
  return (
    <>
      <div className="rs2" data-image="1" ref={(el) => imageRef?.(0, el)} aria-label={`Result image 1: ${sheet.company}`}>
        <div className="rs2-in">
          <Top tag={tag1} edit={onEdit} />
          <Words id="title" text={sheet.company} edit={onEdit} as="div" className="rs2-co" />
          <p className="rs2-period">{sheet.periodLine}</p>
          {sheet.headline && <Words id="headline" text={sheet.headline} edit={onEdit} as="p" className="rs2-head" />}
          <Table sheet={sheet} edit={onEdit} />
          {sheet.layout.keyStrip && sheet.keyMetrics.length > 0 && (
            <>
              <h3 className="rs2-h2">
                <Words id="keyMetrics" text="Key metrics" edit={onEdit} />
              </h3>
              <Tiles tiles={sheet.keyMetrics} cols={3} edit={onEdit} />
            </>
          )}
          {!two && sheet.layout.image2 && <Image2Body sheet={sheet} edit={onEdit} />}
        </div>
        <div className="rs2-foot">
          <Words id="footnote" text={sheet.footnote} edit={onEdit} as="p" />
          {!two && sheet.layout.image2 && sheet.image2Note && <p>{sheet.image2Note}</p>}
          {sheet.notes.map((n, i) => (
            <p key={i}>{n}</p>
          ))}
        </div>
      </div>
      {two && (
        <div className="rs2" data-image="2" ref={(el) => imageRef?.(1, el)} aria-label={`Result image 2: ${sheet.company}`}>
          <div className="rs2-in">
            <Top tag={`${sheet.company} · ${sheet.periodLabel} · 2 of 2`} edit={onEdit} />
            <div className="rs2-co">{sheet.company}</div>
            <Words id="subtitle2" text={sheet.image2Subtitle} edit={onEdit} as="p" className="rs2-period" />
            <Image2Body sheet={sheet} edit={onEdit} />
          </div>
          <div className="rs2-foot">
            <Words id="footnote2" text={sheet.image2Note} edit={onEdit} as="p" />
          </div>
        </div>
      )}
    </>
  );
}
