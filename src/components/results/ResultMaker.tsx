"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { groupLinks, type LinkGroup, type LinkItem } from "@/lib/domain/lineLinks";
import { cleanUpFormat } from "@/lib/domain/resultCleanup";
import { shortLabel } from "@/lib/domain/resultLabels";
import { COMPARE_NAMES, type CompareKind, type ImageMode, type MetricDef, type MixDef, type ResultFormatV2, type RowV2 } from "@/lib/domain/resultFormat";
import type { Sheet } from "@/lib/domain/resultSheet";
import type { StatementLine } from "@/lib/domain/statements";

// The result maker's panel (SPEC §15.24): numbered sections beside the live preview. Every change goes through
// onChange; figures are never edited here. Words are edited in place on the preview (ResultImages onEdit).

const QUARTER_COMPARES: CompareKind[] = ["previousQuarter", "sameQuarterLastYear", "ytd", "fullYear"];
const HALF_COMPARES: CompareKind[] = ["previousHalf", "sameHalfLastYear", "ytd", "fullYear"];

const mixKey = (m: MixDef) => `${m.total}|${m.group ?? m.parts.join(",")}`;

/** A breakup's name from its first parts: "website, marketplaces, quick commerce…". */
function groupName(g: LinkGroup, byId: ReadonlyMap<string, StatementLine>): string {
  const names = g.children
    .slice(0, 3)
    .map((c) => (byId.get(c.id)?.label ?? "").toLowerCase())
    .filter(Boolean);
  return names.join(", ") + (g.children.length > 3 ? "…" : "");
}

const slug = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40) || "x";

function Chip({ on, onClick, disabled, children, label }: { on: boolean; onClick: () => void; disabled?: boolean; children: ReactNode; label?: string }) {
  return (
    <button type="button" className={"mk-chip" + (on ? " on" : "")} aria-pressed={on} onClick={onClick} disabled={disabled} aria-label={label}>
      {children}
    </button>
  );
}

function Section({ n, title, hint, children }: { n: number; title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="mk-sec" aria-labelledby={`mk-sec-${n}`}>
      <div className="mk-sec-head">
        <h3 id={`mk-sec-${n}`}>
          <span className="mk-n">{n}</span> {title}
        </h3>
        {hint && <span className="mk-hint">{hint}</span>}
      </div>
      {children}
    </section>
  );
}

export interface MakerProps {
  format: ResultFormatV2;
  sheet: Sheet;
  lines: StatementLine[];
  links: LinkItem[];
  /** The business map's format: its mixes and metrics are offered as chips */
  map: ResultFormatV2;
  /** Every split the business map and plan offer as a mix, drawn or not */
  mixOptions: MixDef[];
  /** The sheet for another format (the same company, quarter and figures): what a chip would draw */
  build: (f: ResultFormatV2) => Sheet;
  disabled: boolean;
  onChange: (f: ResultFormatV2) => void;
  /** Section 5's buttons (downloads and Save as result note), from the view */
  output: ReactNode;
}

export function ResultMaker({ format: f, sheet, lines, links, map, mixOptions: offered, build, disabled, onChange, output }: MakerProps) {
  const byId = useMemo(() => new Map(lines.map((l) => [l.id, l])), [lines]);
  const groups = useMemo(() => groupLinks(links).filter((g) => g.op === "SUM" && g.children.length >= 2), [links]);
  const set = (patch: Partial<ResultFormatV2>) => onChange({ ...f, ...patch });
  const setRow = (id: string, patch: Partial<RowV2>) => set({ rows: f.rows.map((r) => (r.id === id ? ({ ...r, ...patch } as RowV2) : r)) });
  const [drag, setDrag] = useState<string | null>(null);
  const [adding, setAdding] = useState<"line" | "ratio" | "metric" | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  // The row a margin was just added to: the preview scrolls to its new row and tints it for about 1.5 s.
  const [flash, setFlash] = useState<string | null>(null);
  useEffect(() => {
    if (!flash) return;
    const el = document.querySelector<HTMLElement>(`.rs2 [data-row="${CSS.escape(flash)}"]`);
    if (!el) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" });
    el.classList.add("rs2-flash");
    const t = window.setTimeout(() => {
      el.classList.remove("rs2-flash");
      setFlash(null);
    }, 1500);
    return () => {
      window.clearTimeout(t);
      el.classList.remove("rs2-flash");
    };
  }, [flash, sheet]);

  // ─── 1 Compare with ───
  const compares = f.grain === "half" ? HALF_COMPARES : QUARTER_COMPARES;
  const toggleCompare = (c: CompareKind) => {
    const on = f.compare.includes(c);
    if (on && f.compare.length === 1) return;
    if (!on && f.compare.length >= 2) return;
    set({ compare: on ? f.compare.filter((x) => x !== c) : compares.filter((x) => x === c || f.compare.includes(x)) });
  };

  // ─── 2 Image 1 lines ───
  const rowName = (r: RowV2) => f.labels[`row:${r.id}`]?.trim() || r.label;
  const move = (id: string, to: number) => {
    const from = f.rows.findIndex((r) => r.id === id);
    if (from < 0 || to < 0 || to >= f.rows.length || from === to) return;
    const rows = [...f.rows];
    const [r] = rows.splice(from, 1);
    if (r) rows.splice(to, 0, r);
    set({ rows });
  };
  const opensFor = (r: RowV2) => (r.kind === "line" ? groups.filter((g) => g.parentId === r.lineId) : []);
  // The % control only where it does something: a shown ₹ row that isn't the revenue row and has no % row of its own.
  const pctControl = (r: RowV2): string | null => {
    const facts = sheet.rowFacts[r.id];
    if (r.hidden || (r.kind !== "line" && r.kind !== "formula") || !facts?.money || facts.hasPctRow || r.id === sheet.marginBaseId) return null;
    return facts.cost ? "+ % of revenue" : "+ margin";
  };
  const toggleMargin = (r: RowV2) => {
    setRow(r.id, { showMargin: !r.showMargin });
    if (!r.showMargin) setFlash(`${r.id}:margin`);
  };
  // Rows with no figure in any period shown are left off the image: their show box can't change it.
  const withFigures = useMemo(() => new Set(build({ ...f, rows: f.rows.map((r) => ({ ...r, hidden: false })) }).rows.map((r) => r.id)), [build, f]);
  const cleanUp = useMemo(() => cleanUpFormat(f, lines), [f, lines]);
  const termText = (r: RowV2) =>
    r.kind === "formula"
      ? r.terms.map((t, i) => `${i === 0 ? (t.sign < 0 ? "− " : "") : t.sign < 0 ? " − " : " + "}${byId.get(t.lineId)?.label ?? "?"}`).join("")
      : r.kind === "ratio"
        ? `${rowName(f.rows.find((x) => x.id === r.num) ?? r)} ÷ ${rowName(f.rows.find((x) => x.id === r.den) ?? r)}`
        : r.kind === "line"
          ? (byId.get(r.lineId)?.label ?? "")
          : "";
  const onImage = new Set(f.rows.flatMap((r) => (r.kind === "line" ? [r.lineId] : r.kind === "formula" ? r.terms.map((t) => t.lineId) : [])));
  const money = lines.filter((l) => l.unit === "INR_CR" && l.section !== "Balance sheet");
  const addLine = (lineId: string) => {
    const l = byId.get(lineId);
    if (!l) return;
    const existing = f.rows.find((r) => r.kind === "line" && r.lineId === lineId);
    if (existing) return setRow(existing.id, { hidden: false });
    const id = `l-${slug(lineId)}`;
    set({ rows: [...f.rows, { id, kind: "line", lineId, label: shortLabel(l.label, { std: l.std }), style: "normal", showMargin: false, open: null, hidden: false }] });
    setAdding(null);
  };
  const [ratio, setRatio] = useState({ num: "", den: "" });
  const addRatio = () => {
    const num = f.rows.find((r) => r.id === ratio.num);
    const den = f.rows.find((r) => r.id === ratio.den);
    if (!num || !den || num.id === den.id) return;
    const id = `r-${slug(num.id)}-${slug(den.id)}`.slice(0, 40);
    if (f.rows.some((r) => r.id === id)) return setAdding(null);
    const at = f.rows.findIndex((r) => r.id === num.id) + 1;
    const rows = [...f.rows];
    rows.splice(at, 0, { id, kind: "ratio", num: num.id, den: den.id, label: `${rowName(num)} / ${rowName(den).toLowerCase()}`, style: "sub", showMargin: false, open: null, hidden: false });
    set({ rows });
    setRatio({ num: "", den: "" });
    setAdding(null);
  };

  // ─── 4 Image 2 ───
  const mixOptions = useMemo(() => {
    const out = new Map<string, MixDef>();
    for (const m of [...f.mix, ...map.mix, ...offered]) if (!out.has(mixKey(m))) out.set(mixKey(m), m);
    const rev = f.rows.find((r) => r.kind === "line" && !r.hidden);
    if (rev?.kind === "line")
      for (const g of groups.filter((x) => x.parentId === rev.lineId)) {
        const m: MixDef = { id: `mix-${slug(g.groupId)}`.slice(0, 60), title: `${byId.get(rev.lineId)?.label ?? "Revenue"} by ${groupName(g, byId)}`.slice(0, 80), total: rev.lineId, group: g.groupId, parts: g.children.map((c) => c.id) };
        if (!out.has(mixKey(m))) out.set(mixKey(m), m);
      }
    return [...out.values()];
  }, [f.mix, f.rows, map.mix, offered, groups, byId]);
  // What each chip would draw: shown, can't draw (with the reason), or off. A chip never shows as on while nothing is drawn.
  const mixState = useMemo(() => {
    const probe = build({ ...f, mix: mixOptions.map((m, i) => ({ ...m, id: `probe-${i}` })) });
    return new Map(mixOptions.map((m, i) => {
      const b = probe.mixes.find((x) => x.id === `probe-${i}`);
      return [mixKey(m), { draws: !!b?.ties, why: b?.why ?? "doesn't draw" }] as const;
    }));
  }, [build, f, mixOptions]);
  const draws = (m: MixDef) => mixState.get(mixKey(m))?.draws ?? false;
  const drawnOn = f.mix.filter(draws);
  const toggleMix = (m: MixDef) => {
    const on = f.mix.some((x) => mixKey(x) === mixKey(m));
    if (on) return set({ mix: f.mix.filter((x) => mixKey(x) !== mixKey(m)) });
    if (!draws(m) || drawnOn.length >= 2) return;
    // A saved mix that can't draw makes way (it keeps no place on the image).
    const keep = f.mix.filter(draws);
    const id = keep.some((x) => x.id === m.id) ? `${m.id}-2`.slice(0, 60) : m.id;
    set({ mix: [...keep, { ...m, id }] });
  };
  const pies = sheet.mixes.filter((m) => m.ties).length;
  const shownTiles = sheet.groups.reduce((n, g) => n + g.tiles.length, 0);
  const tileCount = shownTiles;
  const image2Line = sheet.layout.image2
    ? `${sheet.layout.images === 1 ? "One image, Image 2's content under the table" : "Image 2"}: ${pies} ${pies === 1 ? "pie" : "pies"}, ${shownTiles} ${shownTiles === 1 ? "tile" : "tiles"}`
    : `Image 2 off: ${f.images === "one" ? "one image chosen" : `${f.mix.length ? "no mix on adds up" : "no mix on"} and only ${tileCount} ${tileCount === 1 ? "tile has" : "tiles have"} figures`}`;
  const metricOptions = useMemo(() => {
    const out = new Map<string, MetricDef>();
    for (const m of [...f.metrics, ...map.metrics]) if (!out.has(m.id)) out.set(m.id, m);
    return [...out.values()];
  }, [f.metrics, map.metrics]);
  // A metric with no figure for the quarter draws no tile.
  const metricHas = useMemo(() => {
    const s = build({ ...f, images: "two", metrics: metricOptions.slice(0, 40) });
    return new Set(s.groups.flatMap((g) => g.tiles.map((t) => t.id)));
  }, [build, f, metricOptions]);
  const toggleMetric = (m: MetricDef) => {
    const on = f.metrics.some((x) => x.id === m.id);
    if (on) return set({ metrics: f.metrics.filter((x) => x.id !== m.id), keyMetrics: f.keyMetrics.filter((k) => k !== m.id) });
    if (f.metrics.length >= 12) return;
    set({ metrics: [...f.metrics, m] });
  };
  const addMetric = (lineId: string) => {
    const l = byId.get(lineId);
    if (!l || f.metrics.length >= 12) return;
    const id = `m-${slug(lineId)}`.slice(0, 60);
    if (f.metrics.some((m) => m.id === id)) return setAdding(null);
    const group = l.section === "Balance sheet" ? "Balance sheet" : "Business metrics";
    set({ metrics: [...f.metrics, { id, label: shortLabel(l.label, { std: l.std }).slice(0, 80), group, as: "VALUE", line: l.id, num: null, den: null }] });
    setAdding(null);
  };

  const imagesNow = sheet.layout.images;
  const modes: [ImageMode, string][] = [
    ["auto", `Auto (${imagesNow} ${imagesNow === 1 ? "image" : "images"} here)`],
    ["one", "Always 1"],
    ["two", "Always 2"],
  ];

  return (
    <div className="mk" aria-label="Result maker">
      <Section n={1} title="Compare with" hint="pick up to 2">
        <div className="mk-chips" role="group" aria-label="Compare with">
          {compares.map((c) => (
            <Chip key={c} on={f.compare.includes(c)} disabled={disabled} onClick={() => toggleCompare(c)}>
              {COMPARE_NAMES[c]}
            </Chip>
          ))}
        </div>
        <div className="mk-chips" role="group" aria-label="Columns show">
          <span className="mk-k">Columns show:</span>
          <Chip on={f.compareShows === "figureAndChange"} disabled={disabled} onClick={() => set({ compareShows: "figureAndChange" })}>
            Figures and changes
          </Chip>
          <Chip on={f.compareShows === "changeOnly"} disabled={disabled} onClick={() => set({ compareShows: "changeOnly" })}>
            Change only
          </Chip>
        </div>
      </Section>

      <Section n={2} title="Image 1 · P&L lines" hint="drag to reorder">
        <ul className="mk-rows" aria-label="Image 1 lines">
          {f.rows.map((r, i) => {
            const opens = opensFor(r);
            const name = rowName(r);
            const pct = pctControl(r);
            return (
              <li
                key={r.id}
                className={"mk-row" + (r.hidden ? " off" : "") + (drag === r.id ? " dragging" : "")}
                draggable={!disabled}
                onDragStart={() => setDrag(r.id)}
                onDragEnd={() => setDrag(null)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => {
                  if (drag) move(drag, i);
                  setDrag(null);
                }}
              >
                <span className="mk-grip" aria-hidden="true">
                  ⋮⋮
                </span>
                <label className="mk-show">
                  <input
                    type="checkbox"
                    checked={!r.hidden && withFigures.has(r.id)}
                    disabled={disabled || (r.kind !== "heading" && !withFigures.has(r.id))}
                    onChange={(e) => setRow(r.id, { hidden: !e.target.checked })}
                    aria-label={`Show ${name}`}
                    title={r.kind !== "heading" && !withFigures.has(r.id) ? "No figure in any period shown" : undefined}
                  />
                  <span className={r.style === "key" ? "mk-key" : r.style === "sub" ? "mk-sub" : ""}>{name}</span>
                </label>
                {pct && (
                  <button type="button" className={"mk-margin" + (r.showMargin ? " on" : "")} aria-pressed={r.showMargin} disabled={disabled} onClick={() => toggleMargin(r)} aria-label={`${pct} for ${name}`}>
                    {pct}
                  </button>
                )}
                {opens.length > 0 && !r.hidden && (
                  <select className="mk-open" value={r.open ?? ""} disabled={disabled} onChange={(e) => setRow(r.id, { open: e.target.value || null })} aria-label={`Open ${name}`}>
                    <option value="">Parts closed</option>
                    {opens.map((g) => (
                      <option key={g.groupId} value={g.groupId}>
                        Open: {groupName(g, byId)}
                      </option>
                    ))}
                  </select>
                )}
                {r.kind === "formula" && r.terms.length >= 2 && !r.hidden && (
                  <select className="mk-open" value={r.open === "terms" ? "terms" : ""} disabled={disabled} onChange={(e) => setRow(r.id, { open: e.target.value || null })} aria-label={`Open ${name}`}>
                    <option value="">Parts closed</option>
                    <option value="terms">Open: its parts</option>
                  </select>
                )}
                <span className="mk-move">
                  <button type="button" className="icon-btn" disabled={disabled || i === 0} onClick={() => move(r.id, i - 1)} aria-label={`Move ${name} up`}>
                    ↑
                  </button>
                  <button type="button" className="icon-btn" disabled={disabled || i === f.rows.length - 1} onClick={() => move(r.id, i + 1)} aria-label={`Move ${name} down`}>
                    ↓
                  </button>
                  <button type="button" className="icon-btn" aria-expanded={menu === r.id} onClick={() => setMenu(menu === r.id ? null : r.id)} aria-label={`More for ${name}`}>
                    ⋯
                  </button>
                </span>
                {menu === r.id && (
                  <div className="mk-menu" role="group" aria-label={`${name}: rename and formula`}>
                    <label className="mk-k">
                      Name on the image
                      <input
                        className="inp"
                        value={f.labels[`row:${r.id}`] ?? r.label}
                        maxLength={120}
                        disabled={disabled}
                        onChange={(e) => {
                          const v = e.target.value;
                          const labels = { ...f.labels };
                          if (!v.trim() || v === r.label) delete labels[`row:${r.id}`];
                          else labels[`row:${r.id}`] = v;
                          set({ labels });
                        }}
                      />
                    </label>
                    {r.kind !== "heading" && <p className="mk-k mk-formula">{r.kind === "line" ? "Line: " : "= "}{termText(r)}</p>}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        <div className="mk-chips">
          {cleanUp && (
            <button type="button" className="mk-add" disabled={disabled} onClick={() => onChange(cleanUp.format)} title={cleanUp.changes.join("; ")}>
              Clean up format ({cleanUp.changes.length} {cleanUp.changes.length === 1 ? "change" : "changes"})
            </button>
          )}
          <button type="button" className="mk-add" disabled={disabled} onClick={() => setAdding(adding === "line" ? null : "line")} aria-expanded={adding === "line"}>
            + Add a line
          </button>
          <button type="button" className="mk-add" disabled={disabled} onClick={() => setAdding(adding === "ratio" ? null : "ratio")} aria-expanded={adding === "ratio"}>
            + Add a ratio
          </button>
        </div>
        {adding === "line" && (
          <select className="sel mk-pick" value="" onChange={(e) => addLine(e.target.value)} aria-label="Line to add">
            <option value="">Pick a line…</option>
            {money
              .filter((l) => !onImage.has(l.id) || f.rows.some((r) => r.kind === "line" && r.lineId === l.id && r.hidden))
              .map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
          </select>
        )}
        {adding === "ratio" && (
          <div className="mk-ratio">
            <select className="sel" value={ratio.num} onChange={(e) => setRatio({ ...ratio, num: e.target.value })} aria-label="Ratio: this line">
              <option value="">This line…</option>
              {f.rows
                .filter((r) => r.kind !== "heading" && r.kind !== "ratio")
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {rowName(r)}
                  </option>
                ))}
            </select>
            <span>÷</span>
            <select className="sel" value={ratio.den} onChange={(e) => setRatio({ ...ratio, den: e.target.value })} aria-label="Ratio: over this line">
              <option value="">Over this line…</option>
              {f.rows
                .filter((r) => r.kind !== "heading" && r.kind !== "ratio")
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {rowName(r)}
                  </option>
                ))}
            </select>
            <button type="button" className="btn" disabled={!ratio.num || !ratio.den || ratio.num === ratio.den} onClick={addRatio}>
              Add
            </button>
          </div>
        )}
      </Section>

      <Section n={3} title="Headline" hint="written from the figures, edit freely">
        <label className="mk-k" htmlFor="mk-headline">
          Headline line
        </label>
        <textarea
          id="mk-headline"
          className="mk-text"
          rows={3}
          maxLength={600}
          value={f.headline ?? sheet.autoHeadline}
          disabled={disabled}
          onChange={(e) => set({ headline: e.target.value.trim() && e.target.value !== sheet.autoHeadline ? e.target.value : null })}
        />
        {f.headline && (
          <button type="button" className="linkbtn" disabled={disabled} onClick={() => set({ headline: null })}>
            Use the sentence written from the figures
          </button>
        )}
      </Section>

      <Section n={4} title="Image 2 · mix and metrics">
        <p className="mk-summary" aria-label="Image 2 summary">
          {image2Line}
        </p>
        <div className="mk-chips" role="group" aria-label="Mix">
          <span className="mk-k">Mix:</span>
          {mixOptions.map((m) => {
            const on = f.mix.some((x) => mixKey(x) === mixKey(m));
            const st = mixState.get(mixKey(m));
            const title = f.labels[`mix:${f.mix.find((x) => mixKey(x) === mixKey(m))?.id ?? ""}`]?.trim() || m.title;
            if (!st?.draws)
              return (
                <span key={mixKey(m)} className="mk-cant">
                  <Chip on={false} disabled onClick={() => undefined} label={`${title}: can't draw, ${st?.why ?? ""}`}>
                    {title}
                  </Chip>
                  <span className="mk-why">Can&apos;t draw: {st?.why}</span>
                </span>
              );
            return (
              <Chip key={mixKey(m)} on={on} disabled={disabled || (!on && drawnOn.length >= 2)} onClick={() => toggleMix(m)}>
                {title}
              </Chip>
            );
          })}
          {!mixOptions.length && <span className="muted">No breakups in the business map yet.</span>}
        </div>
        {f.images === "one" && drawnOn.length > 0 && (
          <p className="mk-k">
            One image: the {drawnOn.length === 1 ? "pie goes" : "pies go"} under the table.{" "}
            <button type="button" className="linkbtn" disabled={disabled} onClick={() => set({ images: "two" })}>
              Make it two images
            </button>
          </p>
        )}
        <div className="mk-chips" role="group" aria-label="Metrics">
          <span className="mk-k">Metrics:</span>
          {metricOptions.map((m) => {
            const on = f.metrics.some((x) => x.id === m.id);
            const has = metricHas.has(m.id);
            return (
              <Chip key={m.id} on={on && has} disabled={disabled || (!on && !has)} onClick={() => toggleMetric(m)} label={has ? undefined : `${f.labels[`metric:${m.id}`]?.trim() || m.label}: no figure for ${sheet.periodLabel}`}>
                {f.labels[`metric:${m.id}`]?.trim() || m.label}
              </Chip>
            );
          })}
          <button type="button" className="mk-add" disabled={disabled || f.metrics.length >= 12} onClick={() => setAdding(adding === "metric" ? null : "metric")} aria-expanded={adding === "metric"}>
            + Add metric
          </button>
        </div>
        {adding === "metric" && (
          <select className="sel mk-pick" value="" onChange={(e) => addMetric(e.target.value)} aria-label="Metric to add">
            <option value="">Pick a line…</option>
            {lines
              .filter((l) => !f.metrics.some((m) => m.line === l.id))
              .map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
          </select>
        )}
      </Section>

      <Section n={5} title="Output">
        <div className="mk-chips" role="group" aria-label="Images">
          {modes.map(([m, words]) => (
            <Chip key={m} on={f.images === m} disabled={disabled} onClick={() => set({ images: m })}>
              {words}
            </Chip>
          ))}
        </div>
        {output}
      </Section>
    </div>
  );
}
