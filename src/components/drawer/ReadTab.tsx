"use client";

import { usePhone } from "../phone/useLayout";
import { useCallback, useEffect, useRef, useState } from "react";
import { checkSweetSpot, getEarlierRead, getReadDetail, type ReadDetail, type ReadView } from "@/actions/read";
import { fmtDate } from "@/lib/domain/dates";
import {
  BUSINESS_TYPE_LABELS,
  BUSINESS_PART_TITLES,
  DECK_MARK_LABELS,
  EFFECT_LABELS,
  RESEARCH_GROUP_LABELS,
  type ReadTable,
  type DeckMark,
  type ReadVisual,
  type ShownReadV3,
  type ShownReadV4,
  type StaleReason,
  CHECK_STATUS_LABELS,
  CONFIDENCE_LABELS,
  FACTOR_NAMES,
  FACTOR_QUESTIONS,
  highlightLabel,
  highlightsOf,
  MIN_REASON,
  REASON_KIND_LABELS,
  RESEARCH_LISTS,
  RESEARCH_TITLES,
  safeUrl,
  SIDE_LABELS,
  SOURCE_KIND_LABELS,
  STALE_LABELS,
  VIEW_STAGE_LABELS,
  viewHidden,
  type Confidence,
  type HighlightRow,
  type Reason,
  type Source,
} from "@/lib/domain/read";
import type { CompanyRow } from "@/lib/domain/types";
import { SET_PRIORITY_TO_SEE, StageChip } from "../read/AiView";
import { ReadVisualCard } from "../read/Visuals";
import { StatusBadge } from "../thesis/ThesisView";
import { ThemePopover } from "../thesis/ThemePicker";
import { useStore } from "../store";

/** The fixed line under the AI view (SPEC §17.10): the only copy about a read that may carry a verdict word. */
export const FIXED_LINE = "Suggests what to look at first, after outside research. It is not a recommendation.";

/** Highlight chips (SPEC §17.8): under the company name in the table, in the Read tab and on the theme page. */
export function HighlightChips({ list }: { list: HighlightRow[] }) {
  if (!list.length) return null;
  return (
    <span className="fit-chips">
      {list.map((h) => (
        <span key={h.code} className={`fit-chip${h.code === "H01" ? " sweet" : ""}`} title={h.note ?? undefined}>
          {highlightLabel(h)}
        </span>
      ))}
    </span>
  );
}

/** A source date as precise as the source gave it: "14 Mar 2026", "2026-03" or "2026". */
const sourceDate = (d: string | null) => (d === null ? "" : /^\d{4}-\d{2}-\d{2}$/.test(d) ? fmtDate(d) : d);

/** Results of loading reads, one line per read (SPEC §17.11). */
export interface LoadOutcome {
  company: string | null;
  ok: boolean;
  reasons?: Reason[];
}

/** Posts read files to POST /api/reads. Returns one outcome per read, or null when the request itself failed. */
async function postReads(files: File[]): Promise<{ outcomes: LoadOutcome[] } | { error: string }> {
  const reads: unknown[] = [];
  const bad: LoadOutcome[] = [];
  for (const f of files) {
    try {
      const j: unknown = JSON.parse(await f.text());
      if (Array.isArray(j)) reads.push(...j);
      else reads.push(j);
    } catch {
      bad.push({ company: f.name, ok: false, reasons: [{ code: "NOT_JSON", at: "(file)", message: "This file is not valid JSON." }] });
    }
  }
  if (!reads.length) return { outcomes: bad };
  try {
    const res = await fetch("/api/reads", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(reads.length === 1 ? reads[0] : reads) });
    const body = (await res.json().catch(() => null)) as { results?: LoadOutcome[]; error?: string } | null;
    if (!res.ok || !body?.results) return { error: body?.error ?? "Could not load the read. Check your connection and try again." };
    return { outcomes: [...bad, ...body.results] };
  } catch {
    return { error: "Could not load the read. Check your connection and try again." };
  }
}

/** "Load a read": a file picker for .json reads, posting to the same route a chat session uses (SPEC §17.11). */
export function LoadRead({ onLoaded, label = "Load a read" }: { onLoaded?: () => void | Promise<void>; label?: string }) {
  const { toast, refresh } = useStore();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [outcomes, setOutcomes] = useState<LoadOutcome[] | null>(null);
  return (
    <div className="rd-load">
      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        multiple
        hidden
        aria-label="Read files"
        onChange={async (e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (!files.length) return;
          setBusy(true);
          const r = await postReads(files);
          setBusy(false);
          if ("error" in r) return toast(r.error);
          setOutcomes(r.outcomes);
          if (r.outcomes.some((o) => o.ok)) {
            await refresh();
            await onLoaded?.();
          }
        }}
      />
      <button className="btn sm" type="button" disabled={busy} onClick={() => input.current?.click()}>
        {busy ? "Loading…" : label}
      </button>
      {outcomes && (
        <ul className="rd-outcomes" role="status" aria-label="Load results">
          {outcomes.map((o, i) => (
            <li key={i} className={o.ok ? "ok" : "bad"}>
              <b>{o.company ?? "A read"}</b>: {o.ok ? "loaded" : "not loaded"}
              {!o.ok && o.reasons && (
                <ul>
                  {o.reasons.map((x, j) => (
                    <li key={j}>{x.message}</li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Company file → Read (SPEC §17.10), in the order the spec lists. The AI view suggests what to look at first; it never
 * decides, and no number from a read is shown. Every string from a read is rendered as text.
 */
export function ReadTab({ c }: { c: CompanyRow }) {
  const { toast, mutate, themes, access } = useStore();
  // A Research login reads the read (SPEC §3.2): no theme (the thesis is the PE team's), no loading, no checking.
  const ro = !access.edit;
  const [data, setData] = useState<{ id: string; d: ReadDetail } | null>(null);
  const [earlier, setEarlier] = useState<ReadView | null>(null);
  const [themePop, setThemePop] = useState<HTMLElement | null>(null);
  const [checking, setChecking] = useState(false);
  const live = useRef(true);
  // Phones (mobile Phase 2): the AI view and what was found lead; the later sections fold away, Sources stays open.
  const phone = usePhone();

  const load = useCallback(async () => {
    const r = await getReadDetail(c.id).catch(() => null);
    if (!live.current) return;
    if (r?.ok) setData({ id: c.id, d: r.data });
    else toast(r && !r.ok ? r.error : "Could not load the read. Check your connection and try again.");
  }, [c.id, toast]);

  useEffect(() => {
    live.current = true;
    // load() only sets state after its fetch resolves (async), not synchronously.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    return () => {
      live.current = false;
    };
  }, [load, c.read]);

  const d = data?.id === c.id ? data.d : null;
  if (!d) return <p className="muted">Loading…</p>;

  const theme = themes.find((t) => t.code === c.themeCode) ?? null;
  const themeLine = !access.thesis ? null : (
    <div className="fit-theme">
      <span className="muted">Theme</span>
      <button type="button" className="meta-btn" onClick={(e) => setThemePop(e.currentTarget)}>
        {theme ? theme.name : "No theme"}
      </button>
      {theme && <StatusBadge status={theme.status} />}
      {themePop && <ThemePopover c={c} anchor={themePop} onClose={() => setThemePop(null)} />}
    </div>
  );

  if (!d.active) {
    return (
      <div className="fit">
        {themeLine}
        <div className="empty" style={{ padding: "40px 12px" }}>
          <p>No read yet.</p>
          {!ro && <LoadRead onLoaded={load} />}
        </div>
      </div>
    );
  }

  const shown = earlier ?? d.active;
  const isEarlier = earlier !== null;
  const r = shown.read;
  const nums = new Map(r.sources.map((s, i) => [s.id, i + 1]));
  const byId = new Map(r.sources.map((s) => [s.id, s]));
  const highlights = isEarlier ? highlightsOf(r, !!theme?.priority) : c.highlights;
  const sweet = highlights.find((h) => h.code === "H01");
  const stale = !isEarlier ? c.read?.stale : null;
  const hidden = viewHidden(c.priority);
  const refs = (ids: string[]) => <SourceRefs ids={ids} nums={nums} byId={byId} />;

  return (
    <div className="fit rd">
      {isEarlier && (
        <div className="fit-job" role="status">
          An earlier read, from {fmtDate(r.readAt)}. Read only.{" "}
          <button className="linkbtn" type="button" onClick={() => setEarlier(null)}>
            Back to the current read
          </button>
        </div>
      )}

      {r.schema === 3 || r.schema === 4 ? (
        <ReadV3Body r={r} c={c} hidden={hidden} stale={stale ?? null} highlights={highlights} themeLine={themeLine} phone={phone} principles={d.principles} refs={refs} />
      ) : (
      <>
      {/* 1. The AI view, the team's priority beside it, why, and the reasons */}
      <section className="av-block" aria-label="AI view">
        {r.schema === 1 || !r.view ? (
          <p className="av-hidden">Earlier format: this read has no AI view. Its research and findings are below.</p>
        ) : hidden ? (
          <p className="av-hidden">{SET_PRIORITY_TO_SEE}</p>
        ) : (
          <>
            <div className="av-head">
              <StageChip stage={r.view.stage} />
              <span className="av-line">{r.view.reason}</span>
            </div>
            <div className="av-team">
              {c.priority ? `Team P${c.priority}` : "Team priority not set"} · AI view {VIEW_STAGE_LABELS[r.view.stage]}
              {stale && <span className="rd-stale">Out of date: {STALE_LABELS[stale].toLowerCase()}</span>}
            </div>
            <p className="rd-why">{r.view.why}</p>
            {r.view.reasons.length > 0 && (
              <ul className="av-reasons" aria-label="Reasons">
                {r.view.reasons.map((x, i) => (
                  <li key={i}>
                    <span className={`av-kind av-k-${x.kind.toLowerCase()}`}>{REASON_KIND_LABELS[x.kind]}</span>
                    <span>
                      {x.text} {x.deck ? <span className="rd-deck">From the deck</span> : null} {refs(x.sources)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>

      {/* 2. The fixed line */}
      <p className="fit-fixed">{FIXED_LINE}</p>

      {/* 3. One line, kind of business, highlights, theme, confidence */}
      <p className="rd-one">{r.oneLine}</p>
      {r.type && <p className="hint">Kind of business: {BUSINESS_TYPE_LABELS[r.type]}</p>}
      <div className="fit-means">
        <HighlightChips list={highlights} />
        {!isEarlier && !ro && sweet && sweet.state !== "CHECKED" && !checking && (
          <button className="linkbtn" type="button" onClick={() => setChecking(true)}>
            Mark small qualified vendor as checked
          </button>
        )}
      </div>
      {checking && (
        <NoteForm
          label="How was it checked?"
          placeholder="e.g. Called the buyer's vendor cell, confirmed the approval"
          okLabel="Mark as checked"
          onCancel={() => setChecking(false)}
          onSave={async (note) => {
            const ok = await mutate(c.id, {}, () => checkSweetSpot(c.id, note));
            if (ok) {
              setChecking(false);
              await load();
            }
            return !!ok;
          }}
        />
      )}
      {themeLine}
      <div className="rd-top">
        <ConfidenceChip confidence={r.confidence.level} why={r.confidence.why} />
        {r.schema === 1 && stale && <span className="rd-stale">Out of date: {STALE_LABELS[stale].toLowerCase()}</span>}
      </div>
      <p className="hint rd-conf-why">{r.confidence.why}</p>

      {/* 4. What was found: the five questions, no score */}
      <section aria-label="What was found">
        <h3 className="sec-title">What was found</h3>
        <ul className="fit-list">
          {r.factors.map((f) => (
            <li key={f.key} className="fit-row rd-factor">
              <div className="fit-head">
                <span className="fit-name">{FACTOR_NAMES[f.key]}</span>
              </div>
              <div className="ev-why">{FACTOR_QUESTIONS[f.key]}</div>
              <div className="rd-text">
                {f.finding} {refs(f.sources)}
              </div>
            </li>
          ))}
        </ul>
      </section>

      {/* 5. Who else does this */}
      <Part phone={phone} label="Who else does this">
        <div className="rd-scroll">
          <table className="th-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>What they do</th>
                <th>Scale</th>
                <th>Sources</th>
              </tr>
            </thead>
            <tbody>
              {r.research.whoElse.map((w, i) => (
                <tr key={i}>
                  <td>{w.name}</td>
                  <td>{w.what}</td>
                  <td>{w.scale}</td>
                  <td className="num">{refs(w.sources)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Part>

      {/* 6. How hard, where it ranks, market, public record */}
      {RESEARCH_LISTS.map((l) => (
        <Part key={l} phone={phone} label={RESEARCH_TITLES[l]}>
          {r.research[l].length ? (
            <ul className="rd-points">
              {r.research[l].map((p, i) => (
                <li key={i}>
                  {p.text} {p.deck ? <span className="rd-deck">From the deck</span> : null} {refs(p.sources)}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">Nothing found. See Not checked.</p>
          )}
        </Part>
      ))}

      {/* 7. Deck against the public record */}
      {r.deckVsPublic.length > 0 && (
        <Part phone={phone} label="Deck against the public record">
          <ul className="rd-points rd-checks">
            {r.deckVsPublic.map((x, i) => (
              <li key={i}>
                <span className={`rd-status rd-${x.status.toLowerCase().replace("_", "-")}`}>{CHECK_STATUS_LABELS[x.status]}</span>
                <div>
                  <div className="rd-claim">{x.claim}</div>
                  <div className="rd-text">
                    {x.found} {refs(x.sources)}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </Part>
      )}

      {/* 8. Against the thesis */}
      {r.thesis.length > 0 && (
        <Part phone={phone} label="Against the thesis">
          <ul className="rd-points rd-checks">
            {r.thesis.map((t, i) => (
              <li key={i}>
                <span className={`rd-side rd-${t.side.toLowerCase()}`}>{SIDE_LABELS[t.side]}</span>
                <div>
                  <div className="rd-claim">
                    <span className="muted">{t.code}</span> {d.principles[t.code] ?? ""}
                  </div>
                  <div className="rd-text">{t.note}</div>
                </div>
              </li>
            ))}
          </ul>
        </Part>
      )}

      {/* 9. Things to know */}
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

      {/* 10. Questions and what was not checked */}
      {r.openQuestions.length > 0 && (
        <Part phone={phone} label="Questions for the founder">
          <ul className="rd-points">
            {r.openQuestions.map((q, i) => (
              <li key={i}>{q}</li>
            ))}
          </ul>
        </Part>
      )}
      <Part phone={phone} label="Not checked">
        <ul className="rd-points">
          {r.notChecked.map((q, i) => (
            <li key={i}>{q}</li>
          ))}
        </ul>
      </Part>

      {/* 11. Sources */}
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
      )}

      {/* 12. Footer: who read it, Load a read, Earlier reads */}
      <footer className="fit-foot">
        <span className="hint">
          Read by {r.author} on {fmtDate(r.readAt)}, thesis version {shown.thesisLabel}
          {r.deckFile ? `, from ${r.deckFile}` : ""}
        </span>
        {!isEarlier && !ro && <LoadRead onLoaded={load} />}
      </footer>
      {d.earlier.length > 0 && (
        <Part phone={phone} label="Earlier reads">
          <ul className="rd-earlier">
            {d.earlier.map((e) => (
              <li key={e.id}>
                <button
                  className="linkbtn"
                  type="button"
                  onClick={async () => {
                    const x = await getEarlierRead(c.id, e.id).catch(() => null);
                    if (x?.ok) setEarlier(x.data);
                    else toast(x && !x.ok ? x.error : "Could not open that read.");
                  }}
                >
                  {fmtDate(e.readAt)}: {e.stage ? `AI view ${VIEW_STAGE_LABELS[e.stage]}` : "Earlier format"}
                </button>{" "}
                <span className="hint">loaded by {e.loadedBy} on {fmtDate(e.loadedAt.slice(0, 10))}</span>
              </li>
            ))}
          </ul>
        </Part>
      )}
    </div>
  );
}

export function ConfidenceChip({ confidence, why }: { confidence: Confidence; why?: string }) {
  return (
    <span className={`rd-conf rd-conf-${confidence.toLowerCase()}`} title={why}>
      {CONFIDENCE_LABELS[confidence]}
    </span>
  );
}

/** Numbered source links. A URL is checked again before it is rendered (SPEC §17.12). */
function SourceRefs({ ids, nums, byId }: { ids: string[]; nums: Map<string, number>; byId: Map<string, Source> }) {
  if (!ids.length) return null;
  return (
    <span className="rd-refs">
      {ids.map((id) => {
        const n = nums.get(id);
        const s = byId.get(id);
        const href = s ? safeUrl(s.url) : null;
        if (!n || !s) return null;
        return href ? (
          <a key={id} href={href} target="_blank" rel="noopener noreferrer" aria-label={`Source ${n}: ${s.publisher}`}>
            {n}
          </a>
        ) : (
          <span key={id}>{n}</span>
        );
      })}
    </span>
  );
}

function SourceLine({ s }: { s: Source }) {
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

function NoteForm({ label, placeholder, okLabel, onSave, onCancel }: { label: string; placeholder: string; okLabel: string; onSave: (note: string) => Promise<boolean>; onCancel: () => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="fit-form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (note.trim().length < MIN_REASON) return;
        setBusy(true);
        await onSave(note.trim());
        setBusy(false);
      }}
    >
      <label className="field">
        <span>{label}</span>
        <textarea className="inp" rows={2} placeholder={placeholder} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="fit-form-acts">
        <button className="btn-ghost sm" type="button" onClick={onCancel}>
          Cancel
        </button>
        <button className="btn primary sm" type="submit" disabled={note.trim().length < MIN_REASON || busy}>
          {okLabel}
        </button>
      </div>
    </form>
  );
}

/** A read section: a plain section on the desktop; on phones a heading that opens it (mobile Phase 2). */
function Part({ label, phone, children }: { label: string; phone: boolean; children: React.ReactNode }) {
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

/** A small table from a schema 3 read: every cell rendered as text. */
function ReadTableView({ t, label }: { t: ReadTable; label: string }) {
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

/** Found bullets with their source links, as every schema 3 list shows them. */
function Points({ list, refs }: { list: { text: string; sources: string[]; deck: boolean }[]; refs: (ids: string[]) => React.ReactNode }) {
  return (
    <ul className="rd-points">
      {list.map((p, i) => (
        <li key={i}>
          {p.text} {p.deck ? <span className="rd-deck">From the deck</span> : null} {refs(p.sources)}
        </li>
      ))}
    </ul>
  );
}

const MARK_SIGNS: Record<DeckMark, string> = { OK: "✓", MISMATCH: "✗", MISSING: "not in deck" };

/** "The business" of a schema 4 read (2026-12-16): nine parts, all open, each with its visuals, items, table, "So:" and "Gap:". */
function Business({ parts, visuals, refs }: { parts: ShownReadV4["business"]; visuals: ReadVisual[]; refs: (ids: string[]) => React.ReactNode }) {
  return (
    <section aria-label="The business">
      <h3 className="sec-title">The business</h3>
      <div className="rd-biz">
        {parts.map((b) => {
          const title = BUSINESS_PART_TITLES[b.part];
          return (
            <details key={b.part} className="rd-biz-part" open>
              <summary>
                <h4>{title}</h4>
              </summary>
              {visuals.map((v, i) => (v.part === b.part ? <ReadVisualCard key={i} v={v} /> : null))}
              {b.items.length > 0 && (
                <ul className={`rd-points${b.part === "DECK_VS_PUBLIC" ? " rd-marks" : ""}`}>
                  {b.items.map((p, i) => (
                    <li key={i}>
                      {p.mark && (
                        <span className={`rd-mark rd-mark-${p.mark.toLowerCase()}`} role="img" aria-label={DECK_MARK_LABELS[p.mark]} title={DECK_MARK_LABELS[p.mark]}>
                          {MARK_SIGNS[p.mark]}
                        </span>
                      )}
                      <span>
                        {p.text} {p.deck ? <span className="rd-deck">From the deck</span> : null} {refs(p.sources)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {b.table && <ReadTableView t={b.table} label={title} />}
              {b.read && (
                <p className="rd-biz-so">
                  <b>So:</b> {b.read}
                </p>
              )}
              {b.gap && (
                <p className="rd-gap">
                  <b>Gap:</b> {b.gap}
                </p>
              )}
            </details>
          );
        })}
      </div>
    </section>
  );
}

/**
 * A schema 3 or 4 read (2026-12-15, 2026-12-16; schema 4 adds "The business" before the questions), in the spec's order: the stage and the verdict, the deal's own questions, also worth
 * knowing, what would change the view, what could not be checked, the research by where it came from, then the thesis,
 * the things to know and the sources. Every string from a read is rendered as text.
 */
function ReadV3Body({
  r,
  c,
  hidden,
  stale,
  highlights,
  themeLine,
  phone,
  principles,
  refs,
}: {
  r: ShownReadV3 | ShownReadV4;
  c: CompanyRow;
  hidden: boolean;
  stale: StaleReason | null;
  highlights: HighlightRow[];
  themeLine: React.ReactNode;
  phone: boolean;
  principles: Record<string, string>;
  refs: (ids: string[]) => React.ReactNode;
}) {
  return (
    <>
      {/* 1. The stage, then the verdict */}
      <section className="av-block" aria-label="AI view">
        {hidden ? (
          <p className="av-hidden">{SET_PRIORITY_TO_SEE}</p>
        ) : (
          <>
            <div className="av-head">
              <StageChip stage={r.view.stage} />
              <span className="av-line">{r.view.reason}</span>
            </div>
            <div className="av-team">
              {c.priority ? `Team P${c.priority}` : "Team priority not set"} · AI view {VIEW_STAGE_LABELS[r.view.stage]}
              {stale && <span className="rd-stale">Out of date: {STALE_LABELS[stale].toLowerCase()}</span>}
            </div>
          </>
        )}
        <p className="rd-verdict">{r.verdict.headline}</p>
        <p className="rd-catch">
          <span className="rd-catch-label">The catch:</span> {r.verdict.catch}
        </p>
        {!hidden && (r.view.why || r.view.reasons.length > 0) && (
          <details className="rd-stage-why">
            <summary>Why this stage</summary>
            <p className="rd-why">{r.view.why}</p>
            {r.view.reasons.length > 0 && (
              <ul className="av-reasons" aria-label="Reasons">
                {r.view.reasons.map((x, i) => (
                  <li key={i}>
                    <span className={`av-kind av-k-${x.kind.toLowerCase()}`}>{REASON_KIND_LABELS[x.kind]}</span>
                    <span>
                      {x.text} {x.deck ? <span className="rd-deck">From the deck</span> : null} {refs(x.sources)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </details>
        )}
      </section>

      <p className="fit-fixed">{FIXED_LINE}</p>
      <p className="rd-one">{r.oneLine}</p>
      <p className="hint">Kind of business: {BUSINESS_TYPE_LABELS[r.type]}</p>
      <div className="fit-means">
        <HighlightChips list={highlights} />
      </div>
      {themeLine}
      <div className="rd-top">
        <ConfidenceChip confidence={r.confidence.level} why={r.confidence.why} />
      </div>
      <p className="hint rd-conf-why">{r.confidence.why}</p>

      {/* Schema 4: the business, before the questions */}
      {r.schema === 4 && <Business parts={r.business} visuals={r.visuals ?? []} refs={refs} />}

      {/* 2. The deal's own questions */}
      <section aria-label={r.schema === 4 ? "What decides this deal" : "The questions"}>
        <h3 className="sec-title">{r.schema === 4 ? "What decides this deal" : "The questions"}</h3>
        <ol className="rd-qs">
          {r.questions.map((q, i) => (
            <li key={i} className="rd-q">
              <h4 className="rd-q-h">{q.q}</h4>
              <Points list={q.found} refs={refs} />
              {q.table && <ReadTableView t={q.table} label={q.q} />}
              <p className="rd-so">
                <span className={`rd-effect rd-effect-${q.effect.toLowerCase()}`}>{EFFECT_LABELS[q.effect]}</span>
                <span>
                  <b>So:</b> {q.so}
                </span>
              </p>
            </li>
          ))}
        </ol>
      </section>

      {/* 3. Also worth knowing */}
      {r.alsoWorth.length > 0 && (
        <Part phone={phone} label="Also worth knowing">
          <Points list={r.alsoWorth} refs={refs} />
        </Part>
      )}

      {/* 4. What would change our view */}
      <Part phone={phone} label="What would change our view">
        <dl className="fit-flags rd-flips">
          <div>
            <dt>Up</dt>
            <dd>{r.flips.up}</dd>
          </div>
          <div>
            <dt>Down</dt>
            <dd>{r.flips.down}</dd>
          </div>
        </dl>
      </Part>

      {/* 5. What we couldn't check */}
      <Part phone={phone} label="What we couldn't check">
        <ul className="rd-points">
          {r.notChecked.map((q, i) => (
            <li key={i}>{q}</li>
          ))}
        </ul>
      </Part>

      {/* 6. The research behind this, one fold per group */}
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
              {g.items.length > 0 && <Points list={g.items} refs={refs} />}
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

      {/* 7. Sources */}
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
