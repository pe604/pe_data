"use client";

// The pieces of a read that its formats share (SPEC §17.5, §17.10): a section, a table, found bullets, why this stage,
// and the back of a schema 3 or 4 read. Every string from a read is rendered as text.
import { useState } from "react";
import { fmtDate } from "@/lib/domain/dates";
import { REASON_KIND_LABELS, RESEARCH_GROUP_LABELS, safeUrl, SIDE_LABELS, SOURCE_KIND_LABELS, type ReadTable, type ShownReadV3, type ShownReadV4, type Source } from "@/lib/domain/read";

/** Numbered links to a read's sources. */
export type Refs = (ids: string[]) => React.ReactNode;

/** The fixed line under the AI view (SPEC §17.10): the only copy about a read that may carry a verdict word. */
export const FIXED_LINE = "Suggests what to look at first, after outside research. It is not a recommendation.";

/** A source date as precise as the source gave it: "14 Mar 2026", "2026-03" or "2026". */
const sourceDate = (d: string | null) => (d === null ? "" : /^\d{4}-\d{2}-\d{2}$/.test(d) ? fmtDate(d) : d);

export function SourceLine({ s }: { s: Source }) {
  const href = safeUrl(s.url);
  return (
    <>
      <span className="rd-pub">{s.publisher}</span>:{" "}
      {href ? (
        <a href={href} target="_blank" rel="noopener noreferrer">
          {s.title}
        </a>
      ) : (
        s.title
      )}
      <span className="hint">
        {s.date ? ` · ${sourceDate(s.date)}` : ""} · {SOURCE_KIND_LABELS[s.kind]}
      </span>
    </>
  );
}

/** A read section: a plain section on the desktop; on phones a heading that opens it (mobile Phase 2). */
export function Part({ label, phone, children }: { label: string; phone: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  if (!phone)
    return (
      <section aria-label={label}>
        <h3 className="sec-title">{label}</h3>
        {children}
      </section>
    );
  return (
    <section aria-label={label} className="rd-part">
      <h3 className="sec-title rd-part-h">
        <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {label}
        </button>
      </h3>
      {open && children}
    </section>
  );
}

const NUMERIC_CELL = /^[-+−~≈(]?\s?[₹$€£]?\s?\d/;

/** A small table from a read: every cell rendered as text. */
export function ReadTableView({ t, label }: { t: ReadTable; label: string }) {
  // A column whose filled cells all start with a figure (₹120 Cr, 4.5%, -2.0%) lines up on the right.
  const numeric = t.columns.map((_, j) => j > 0 && t.rows.every((row) => !row[j] || NUMERIC_CELL.test(row[j] ?? "")));
  return (
    <div className="rd-scroll">
      <table className="th-table rd-table" aria-label={label}>
        <thead>
          <tr>
            {t.columns.map((col, i) => (
              <th key={i} scope="col" className={numeric[i] ? "num" : undefined}>
                {col}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {t.rows.map((row, i) => (
            <tr key={i}>
              {row.map((cellText, j) => (j === 0 ? <th key={j} scope="row">{cellText}</th> : <td key={j} className={numeric[j] ? "num" : undefined}>{cellText}</td>))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Marks a line that rests on the deck alone. Schema 4 has a short tag; the older formats keep their words. */
export const DeckTag = ({ short }: { short?: boolean }) => (
  <span className="rd-deck" title={short ? "From the deck" : undefined}>
    {short ? "deck" : "From the deck"}
  </span>
);

/** Found bullets with their source links, as every schema 3 list shows them. */
export function Points({ list, refs, short }: { list: { text: string; sources: string[]; deck: boolean }[]; refs: Refs; short?: boolean }) {
  return (
    <ul className="rd-points">
      {list.map((p, i) => (
        <li key={i}>
          {p.text} {p.deck ? <DeckTag short={short} /> : null} {refs(p.sources)}
        </li>
      ))}
    </ul>
  );
}

/** Why the AI view is at this stage, folded: the reasons with their kind. */
export function StageWhy({ view, refs, short }: { view: ShownReadV3["view"]; refs: Refs; short?: boolean }) {
  if (!view.why && !view.reasons.length) return null;
  return (
    <details className="rd-stage-why">
      <summary>Why this stage</summary>
      <p className="rd-why">{view.why}</p>
      {view.reasons.length > 0 && (
        <ul className="av-reasons" aria-label="Reasons">
          {view.reasons.map((x, i) => (
            <li key={i}>
              <span className={`av-kind av-k-${x.kind.toLowerCase()}`}>{REASON_KIND_LABELS[x.kind]}</span>
              <span>
                {x.text} {x.deck ? <DeckTag short={short} /> : null} {refs(x.sources)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}

/** The back of a schema 3 or 4 read: the research by where it came from, the thesis, the things to know, the sources. */
export function ReadBack({ r, phone, principles, refs }: { r: ShownReadV3 | ShownReadV4; phone: boolean; principles: Record<string, string>; refs: Refs }) {
  return (
    <>
      <section aria-label="The research behind this">
        <h3 className="sec-title">The research behind this</h3>
        <div className="rd-groups">
          {r.researchGroups.map((g, i) => (
            <details key={i} className={`rd-group${g.status === "FAILED" ? " rd-group-failed" : ""}`}>
              <summary>
                {RESEARCH_GROUP_LABELS[g.group]}
                <span className="hint"> · {g.status === "FAILED" ? "Could not get" : g.items.length ? `${g.items.length} ${g.items.length === 1 ? "item" : "items"}` : "Table"}</span>
              </summary>
              {g.note && <p className={g.status === "FAILED" ? "rd-group-note bad" : "rd-group-note"}>{g.note}</p>}
              {g.items.length > 0 && <Points list={g.items} refs={refs} short={r.schema === 4} />}
              {g.table && <ReadTableView t={g.table} label={RESEARCH_GROUP_LABELS[g.group]} />}
            </details>
          ))}
        </div>
      </section>

      {/* The thesis and the things to know, where the Read tab shows them */}
      {r.thesis.length > 0 && (
        <Part phone={phone} label="Against the thesis">
          <ul className="rd-points rd-checks">
            {r.thesis.map((t, i) => (
              <li key={i}>
                <span className={`rd-side rd-${t.side.toLowerCase()}`}>{SIDE_LABELS[t.side]}</span>
                <div>
                  <div className="rd-claim">
                    <span className="muted">{t.code}</span> {principles[t.code] ?? ""}
                  </div>
                  <div className="rd-text">{t.note}</div>
                </div>
              </li>
            ))}
          </ul>
        </Part>
      )}
      {r.flags.length > 0 && (
        <Part phone={phone} label="Things to know">
          <dl className="fit-flags">
            {r.flags.map((f, i) => (
              <div key={i}>
                <dt>{f.label}</dt>
                <dd>
                  {f.value} {refs(f.sources)}
                </dd>
              </div>
            ))}
          </dl>
        </Part>
      )}

      <section aria-label="Sources">
        <h3 className="sec-title">Sources</h3>
        <ol className="rd-sources">
          {r.sources.map((s) => (
            <li key={s.id} id={`rd-src-${s.id}`}>
              <SourceLine s={s} />
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
