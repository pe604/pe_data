"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  getMaker,
  listVersions,
  markNoteSaved,
  resetToDefault,
  resetToMap,
  restoreVersion,
  saveForQuarter,
  setDefault,
  setMakerLock,
  type MakerSetup,
} from "@/actions/resultMaker";
import { todayISO } from "@/lib/domain/dates";
import { lastEndedQuarter, quarterLabel, quarterOptions } from "@/lib/domain/quarters";
import { carryForward, defaultDiff, isQuarterOnlyLabel } from "@/lib/domain/resultDefaults";
import { resultQuarters, type ResultFormatV2 } from "@/lib/domain/resultFormat";
import { buildSheet, formatQuarters, imageNames } from "@/lib/domain/resultSheet";
import type { CompanyRow } from "@/lib/domain/types";
import type { DefaultVersion } from "@/lib/server/resultDefaults";
import { useStore } from "../store";
import { ConfirmModal, Modal, ModalHead } from "../ui/overlay";
import { uploadFile } from "../ui/upload";
import { ResultMaker } from "./ResultMaker";
import { nodePng } from "./resultExport";
import { ResultImages } from "./ResultSheet";
import { decideWaReview } from "@/actions/waCloud";
import { usePhone } from "../phone/useLayout";

/** The 800 px images, scaled down to the width they're given (the export draws the node itself, at its own size). */
function Scaled({ children }: { children: ReactNode }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ scale: 1, height: 0 });
  useLayoutEffect(() => {
    const o = outer.current;
    const i = inner.current;
    if (!o || !i) return;
    const fit = () => {
      const scale = Math.min(1, o.clientWidth / 800);
      setBox({ scale, height: i.offsetHeight * scale });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(o);
    ro.observe(i);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={outer} className="mk-scaled" style={{ height: box.height || undefined }}>
      <div ref={inner} className="mk-scaled-in" style={{ transform: `scale(${box.scale})` }}>
        {children}
      </div>
    </div>
  );
}

const shortDate = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
const firstName = (name: string) => name.split(/\s+/)[0] ?? name;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Where a quarter starts: its own saved format, else the live default carried forward, else the business map. */
const startOf = (s: MakerSetup): ResultFormatV2 => s.quarter ?? carryForward(s.live?.format ?? s.map);

/** Invested tab → Results (SPEC §15.24): the result maker, beside a live preview of the images. */
export function ResultsView({ companies, initialId }: { companies: CompanyRow[]; initialId?: string | null }) {
  const { toast, openDrawer } = useStore();
  const options = useMemo(() => companies.map((c) => ({ id: c.id, name: c.name })).sort((a, b) => a.name.localeCompare(b.name)), [companies]);
  const [companyId, setCompanyId] = useState(() => (initialId && options.some((c) => c.id === initialId) ? initialId : (options[0]?.id ?? "")));
  const quarters = useMemo(() => quarterOptions(todayISO(), 12), []);
  const [base, setBase] = useState(() => lastEndedQuarter(todayISO()));
  // On a new company the quarter moves to its latest with figures, once.
  const pickQuarter = useRef(true);
  const [setup, setSetup] = useState<MakerSetup | null>(null);
  const [draft, setDraft] = useState<ResultFormatV2 | null>(null);
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<"png" | "xlsx" | "save" | "share" | null>(null);
  // Phones and tablets (mobile Phase 4): send the images straight to WhatsApp or mail through the share sheet.
  const phone = usePhone();
  const canShare = phone && typeof navigator !== "undefined" && typeof navigator.share === "function";
  const [ask, setAsk] = useState<"default" | "note" | "versions" | null>(null);
  const images = useRef<(HTMLDivElement | null)[]>([]);

  useEffect(() => {
    if (!companyId) return;
    let live = true;
    void getMaker(companyId, base).then((r) => {
      if (!live) return;
      if (!r.ok) return toast(r.error);
      if (pickQuarter.current) {
        pickQuarter.current = false;
        // The latest quarter with a figure for the format's own revenue row (SPEC §15.24, 2026-12-14), not for any line.
        const f0 = startOf(r.data);
        const best = formatQuarters({ format: { ...f0, rows: f0.rows.map((x) => ({ ...x, hidden: false })) }, company: r.data.company, business: r.data.business, lines: r.data.lines, links: r.data.links, basis: r.data.basis }, quarters)[0];
        if (best && best !== base) return setBase(best);
      }
      setSetup(r.data);
      setDraft(startOf(r.data));
    });
    return () => {
      live = false;
    };
  }, [companyId, base, quarters, toast]);

  const sheet = useMemo(
    () =>
      setup && draft && setup.base === base
        ? buildSheet({ format: draft, company: setup.company, business: setup.business, lines: setup.lines, links: setup.links, base, issueKeys: new Set(setup.issueKeys), basis: setup.basis })
        : null,
    [setup, draft, base],
  );
  const withData = useMemo(() => new Set(setup ? resultQuarters(setup.lines, quarters) : []), [setup, quarters]);
  const locked = setup?.locked ?? false;
  const company = setup?.company ?? options.find((c) => c.id === companyId)?.name ?? "";

  // What differs from the company default (or the business map), and from what's saved for this quarter.
  const baseline = setup ? carryForward(setup.live?.format ?? setup.map) : null;
  const changes = draft && baseline ? defaultDiff(baseline, carryForward(draft)) : [];
  const quarterWords = !!draft && (!!draft.headline || !!draft.essence || Object.keys(draft.labels).some(isQuarterOnlyLabel));
  const changedFromDefault = changes.length > 0 || quarterWords;
  const dirty = !!setup && !!draft && !same(draft, startOf(setup));

  const apply = (r: Awaited<ReturnType<typeof getMaker>>, msg: string) => {
    if (!r.ok) return toast(r.error);
    setSetup(r.data);
    setDraft(startOf(r.data));
    toast(msg);
  };
  const act = async (fn: () => Promise<Awaited<ReturnType<typeof getMaker>>>, msg: string) => {
    setBusy(true);
    try {
      apply(await fn(), msg);
    } finally {
      setBusy(false);
    }
  };

  const edit = (id: string, text: string) => {
    if (!draft || locked) return;
    const t = text.trim();
    if (id === "title") return setDraft({ ...draft, title: t || company });
    if (id === "headline") return setDraft({ ...draft, headline: t && t !== sheet?.autoHeadline ? t : null });
    if (id === "essence") return setDraft({ ...draft, essence: t && t !== sheet?.autoEssence ? t : null });
    const labels = { ...draft.labels };
    if (t) labels[id] = t.slice(0, 400);
    else delete labels[id];
    setDraft({ ...draft, labels });
  };

  // ─── Output: a download also saves the result as the quarter's note (once per result); Save as result note saves without one. ───
  // The result made from these figures and this format: a download saves it as the quarter's note once (SPEC §15.24).
  const resultSig = async () => {
    const bytes = new TextEncoder().encode(JSON.stringify({ base, sheet }));
    return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
  };
  // Whether the result on screen is the one saved as the note (worked out off the render: it is a hash).
  const [shown, setShown] = useState<{ sheet: typeof sheet; base: string; sig: string } | null>(null);
  useEffect(() => {
    let on = true;
    if (sheet) void resultSig().then((sig) => on && setShown({ sheet, base, sig }));
    return () => {
      on = false;
    };
    // resultSig reads base and sheet
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, sheet]);
  const current = !!sheet && (setup?.notes[base]?.length ?? 0) > 0 && shown?.sheet === sheet && shown.base === base && shown.sig === setup?.noteSig;
  // Files already saved for the quarter and this result is a different one: its files are marked revised.
  const revised = (setup?.notes[base]?.length ?? 0) > 0 && !current;
  const names = sheet ? imageNames(sheet.company, sheet.periodLabel, sheet.layout.images, revised) : [];
  const xlsxName = sheet ? `${sheet.company} result ${sheet.periodLabel}${revised ? " (revised)" : ""}.xlsx` : "";
  const pngs = async () => {
    const nodes = images.current.slice(0, names.length).filter((n): n is HTMLDivElement => !!n);
    if (!nodes.length || nodes.length !== names.length) throw new Error("no preview");
    const blobs: Blob[] = [];
    for (const n of nodes) blobs.push(await nodePng(n));
    return blobs;
  };
  const excel = async () => {
    const res = await fetch(`/api/results/${encodeURIComponent(companyId)}/excel`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ base, format: draft }),
    });
    if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "The Excel file could not be made. Try again.");
    return res.blob();
  };
  const saveBlob = (blob: Blob, name: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  /** After a download: the result is saved as the quarter's note too, unless this exact result is saved already. */
  const autoSave = async (what: string) => {
    if ((setup?.notes[base]?.length ?? 0) > 0 && (await resultSig()) === setup?.noteSig) return toast(`${what}. It is already saved as ${quarterLabel(base)}'s result note.`);
    await saveNote(true);
    toast(`${what}, and saved as ${quarterLabel(base)}'s result note${revised ? " (revised)" : ""}.`);
  };
  const downloadImages = async () => {
    const blobs = await pngs();
    blobs.forEach((b, i) => saveBlob(b, names[i] ?? `${company}.png`));
    await autoSave(blobs.length === 1 ? "Image downloaded" : "Images downloaded");
  };
  const downloadExcel = async () => {
    saveBlob(await excel(), xlsxName);
    await autoSave("Excel downloaded");
  };
  const saveNote = async (quiet = false) => {
    if (!draft) return;
    // The note is made from the format on screen: keep it with the quarter first (unless nothing changed).
    if (dirty && !locked) {
      const r = await saveForQuarter(companyId, base, draft);
      if (!r.ok) throw new Error(r.error);
      setSetup(r.data);
    }
    const [blobs, xlsx] = await Promise.all([pngs(), excel()]);
    const files = [...blobs.map((b, i) => new File([b], names[i] ?? "result.png", { type: "image/png" })), new File([xlsx], xlsxName, { type: xlsx.type })];
    for (const f of files) {
      const up = await uploadFile(f, { kind: "RESULT_NOTE", companyId, quarter: base, made: true });
      if (!up.ok) throw new Error(up.error);
    }
    const marked = await markNoteSaved(companyId, base, await resultSig());
    if (!marked.ok) throw new Error(marked.error);
    if (!quiet) toast(`Saved the result as ${quarterLabel(base)}'s result note (${blobs.length === 1 ? "image" : `${blobs.length} images`} and Excel).`);
    const r = await getMaker(companyId, base);
    if (r.ok) setSetup(r.data);
  };
  /** Shares the images through the phone's share sheet; it saves nothing (Save as result note does). */
  const shareImages = async () => {
    const blobs = await pngs();
    const files = blobs.map((b, i) => new File([b], names[i] ?? "result.png", { type: "image/png" }));
    if (navigator.canShare && !navigator.canShare({ files })) return files.forEach((f) => saveBlob(f, f.name));
    try {
      await navigator.share({ files, title: names[0] ?? "Result" });
    } catch (e) {
      // Closing the share sheet is not an error.
      if (e instanceof Error && e.name === "AbortError") return;
      throw e;
    }
  };
  const run = async (what: "png" | "xlsx" | "save" | "share", fn: () => Promise<void>) => {
    setOut(what);
    try {
      await fn();
    } catch (e) {
      toast(e instanceof Error && e.message !== "no preview" ? e.message : "That didn't work. Try again.");
    } finally {
      setOut(null);
    }
  };

  if (!options.length) return <p className="muted">No Invested companies yet.</p>;

  const live = setup?.live ?? null;
  const badge = !live
    ? `Default format for ${company}, built from its business map`
    : `Default · v${live.version} · ${firstName(live.setBy)} · ${shortDate(live.setAt)}${live.summary.startsWith("Reset to business map") ? " · business map" : ""}`;

  const output = (
    <div className="rv-out">
      {canShare && (
        <button className="btn primary" type="button" disabled={!!out || !sheet} onClick={() => void run("share", shareImages)}>
          {out === "share" ? "Drawing…" : names.length > 1 ? "Share images" : "Share image"}
        </button>
      )}
      <button className="btn primary" type="button" disabled={!!out || !sheet} onClick={() => void run("png", downloadImages)}>
        {out === "png" ? "Drawing…" : names.length > 1 ? "Download images" : "Download image"}
      </button>
      <button className="btn" type="button" disabled={!!out || !sheet} onClick={() => void run("xlsx", downloadExcel)}>
        {out === "xlsx" ? "Building…" : "Download Excel"}
      </button>
      <button className="btn" type="button" disabled={!!out || !sheet || current} onClick={() => (revised ? setAsk("note") : void run("save", () => saveNote()))}>
        {out === "save" ? "Saving…" : current ? `Saved as result note (${quarterLabel(base)})` : `Save as result note (${quarterLabel(base)})`}
      </button>
    </div>
  );

  return (
    <div className="pview rv mk-view">
      <div className="pview-head mk-top">
        <label className="sortwrap">
          Company
          <select
            className="sel"
            value={companyId}
            onChange={(e) => {
              pickQuarter.current = true;
              setSetup(null);
              setDraft(null);
              setCompanyId(e.target.value);
            }}
            aria-label="Company"
          >
            {options.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="sortwrap">
          Quarter
          <select className="sel" value={base} onChange={(e) => setBase(e.target.value)} aria-label="Result quarter" disabled={!setup}>
            {quarters.map((q) => (
              <option key={q} value={q}>
                {quarterLabel(q)}
                {withData.has(q) ? "" : " (no figures)"}
              </option>
            ))}
          </select>
        </label>
        {setup && (
          <span className="mk-badge" role="status" aria-label="Default in use">
            {badge}
          </span>
        )}
        {setup && (locked || changedFromDefault || setup.quarter) && (
          <span className={"rv-status" + (locked ? " locked" : changedFromDefault ? " dirty" : "")} role="status" aria-label="Format status">
            {locked ? "Format locked" : changedFromDefault ? "Changed from default" : "Saved for this quarter"}
          </span>
        )}
        <span className="tb-spacer" />
        {setup && draft && (
          <div className="mk-actions">
            {!locked && (
              <>
                <button className="btn" type="button" disabled={busy || !dirty} onClick={() => void act(() => saveForQuarter(companyId, base, draft), `Saved for ${quarterLabel(base)}.`)}>
                  Save for this quarter
                </button>
                <button className="btn primary" type="button" disabled={busy || changes.length === 0} onClick={() => setAsk("default")}>
                  Set as default for {company}
                </button>
                <button
                  className="btn"
                  type="button"
                  disabled={busy || (!setup.quarter && !dirty)}
                  onClick={() => (setup.quarter ? void act(() => resetToDefault(companyId, base), "Back to the default.") : setDraft(startOf(setup)))}
                >
                  Reset to default
                </button>
              </>
            )}
            <button className="btn" type="button" disabled={busy} onClick={() => setAsk("versions")}>
              Earlier defaults
            </button>
            <button
              className="btn"
              type="button"
              disabled={busy || (!locked && dirty)}
              title={!locked && dirty ? "Save or reset your changes first" : undefined}
              onClick={() => void act(() => setMakerLock(companyId, base, !locked), locked ? "Format unlocked." : "Format locked. Every quarter starts from it until unlocked.")}
            >
              {locked ? "Unlock format" : "Lock format"}
            </button>
          </div>
        )}
      </div>

      {setup?.review && <WaReviewStrip review={setup.review} onDecided={() => void getMaker(companyId, base).then((r) => r.ok && setSetup(r.data))} />}

      {setup && (setup.reads.reading > 0 || setup.reads.toReview > 0) && (
        <p className="rv-reads" role="status">
          {setup.reads.toReview > 0 && `Figures from ${setup.reads.toReview} MIS ${setup.reads.toReview === 1 ? "file are" : "files are"} read and waiting for your review. `}
          {setup.reads.reading > 0 && `${setup.reads.reading} MIS ${setup.reads.reading === 1 ? "file is" : "files are"} still being read. `}
          <button className="linkbtn" type="button" onClick={() => openDrawer(companyId, "mis")}>
            Review in the company file
          </button>
        </p>
      )}
      {!setup || !draft || !sheet ? (
        <p className="muted">Loading…</p>
      ) : !setup.lines.length ? (
        <div className="empty">
          <h3>No figures for {company} yet</h3>
          <p>An MIS is read automatically when it&apos;s uploaded; review and save its figures in the company file (Numbers), or paste them from Excel there. Then build the result here.</p>
          <button className="btn" type="button" onClick={() => openDrawer(companyId, "mis")}>
            Open company file
          </button>
        </div>
      ) : (
        <div className="rv-grid mk-grid">
          <div className="rv-builder">
            {locked && <p className="hint">The format is locked, so every quarter comes out the same. Unlock it to make changes.</p>}
            <ResultMaker
              format={draft}
              sheet={sheet}
              lines={setup.lines}
              links={setup.links}
              map={setup.map}
              mixOptions={setup.mixOptions}
              build={(f) => buildSheet({ format: f, company: setup.company, business: setup.business, lines: setup.lines, links: setup.links, base, issueKeys: new Set(setup.issueKeys), basis: setup.basis })}
              disabled={locked || busy}
              onChange={setDraft}
              output={output}
            />
          </div>
          <div className="rv-preview" aria-label={`Result preview: ${sheet.company}`}>
            <p className="hint">Live preview. Click any label, headline or footnote in the image to edit it in place.</p>
            {sheet.missing.length > 0 && (
              <p className="warn-text" role="status">
                {sheet.missing.length} {sheet.missing.length === 1 ? "line has" : "lines have"} no figure for {sheet.periodLabel} (shown as –): {sheet.missing.map((m) => m.split(":")[0]).join(", ")}.{" "}
                <button className="linkbtn" type="button" onClick={() => openDrawer(companyId, "mis")}>
                  Add figures in the company file
                </button>
              </p>
            )}
            <div className="mk-images">
              <Scaled>
                <ResultImages
                  sheet={sheet}
                  onEdit={locked ? undefined : edit}
                  imageRef={(i, el) => {
                    images.current[i] = el;
                  }}
                />
              </Scaled>
            </div>
          </div>
        </div>
      )}

      {ask === "default" && draft && (
        <ConfirmModal
          title={`Set as default for ${company}?`}
          text={`${changes.length ? changes.join("; ").replace(/^./, (c) => c.toUpperCase()) + ". " : ""}From the next result on (and for ${quarterLabel(base)}), the result starts from it. Earlier defaults stay and can be restored.`}
          okLabel="Set as default"
          onOk={() => {
            setAsk(null);
            void act(() => setDefault(companyId, base, draft), `Default for ${company} saved.`);
          }}
          onCancel={() => setAsk(null)}
        />
      )}
      {ask === "note" && (
        <ConfirmModal
          title={`Add to ${quarterLabel(base)}'s result note?`}
          text={`It already has: ${(setup?.notes[base] ?? []).join(", ")}. The new files are added alongside, marked revised; nothing is replaced.`}
          okLabel="Add them"
          onOk={() => {
            setAsk(null);
            void run("save", () => saveNote());
          }}
          onCancel={() => setAsk(null)}
        />
      )}
      {ask === "versions" && setup && (
        <Versions
          companyId={companyId}
          company={company}
          setup={setup}
          base={base}
          locked={locked}
          onClose={() => setAsk(null)}
          onRestore={(vid) => {
            setAsk(null);
            void act(() => restoreVersion(companyId, base, vid), "Restored. It is the live default again.");
          }}
          onResetMap={() => {
            setAsk(null);
            void act(() => resetToMap(companyId, base), "Default reset to the business map. Earlier defaults can restore it.");
          }}
        />
      )}
    </div>
  );
}

/** Earlier defaults: the versions, newest first; open one to preview; Restore makes it live again. */
function Versions({
  companyId,
  company,
  setup,
  base,
  locked,
  onClose,
  onRestore,
  onResetMap,
}: {
  companyId: string;
  company: string;
  setup: MakerSetup;
  base: string;
  locked: boolean;
  onClose: () => void;
  onRestore: (id: string) => void;
  onResetMap: () => void;
}) {
  const id = useId();
  const { toast } = useStore();
  const [list, setList] = useState<DefaultVersion[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void listVersions(companyId).then((r) => {
      if (!live) return;
      if (!r.ok) return toast(r.error);
      setList(r.data);
    });
    return () => {
      live = false;
    };
  }, [companyId, toast]);
  const shown = list?.find((v) => v.id === open) ?? null;
  const sheet = useMemo(
    () =>
      shown
        ? buildSheet({ format: carryForward(shown.format), company: setup.company, business: setup.business, lines: setup.lines, links: setup.links, base, issueKeys: new Set(setup.issueKeys), basis: setup.basis })
        : null,
    [shown, setup, base],
  );
  return (
    <Modal onClose={onClose} labelledBy={id} size="wide">
      <ModalHead id={id} title={`Earlier defaults for ${company}`} sub="The live version is used for every new quarter. Open one to preview it." onClose={onClose} />
      <div className="m-body mk-versions">
        {!list ? (
          <p className="muted">Loading…</p>
        ) : !list.length ? (
          <p className="muted">No default set yet: {company} uses the format built from its business map.</p>
        ) : (
          <ul aria-label="Versions">
            {list.map((v) => (
              <li key={v.id} className={v.isLive ? "live" : ""}>
                <button type="button" className="linkbtn" aria-expanded={open === v.id} onClick={() => setOpen(open === v.id ? null : v.id)}>
                  Version {v.version}
                </button>{" "}
                <span className="muted">
                  {v.setBy} · {shortDate(v.setAt)}
                  {v.isLive ? " · live" : ""}
                </span>
                <div>{v.summary}</div>
                {!v.isLive && !locked && (
                  <button type="button" className="btn" onClick={() => onRestore(v.id)} aria-label={`Restore version ${v.version}`}>
                    Restore
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {sheet && (
          <div className="mk-images" aria-label={`Preview of version ${shown?.version}`}>
            <Scaled>
              <ResultImages sheet={sheet} />
            </Scaled>
          </div>
        )}
      </div>
      <div className="m-foot">
        {!locked && list && list.some((v) => v.isLive) && (
          <button type="button" className="btn" onClick={onResetMap}>
            Reset to business map
          </button>
        )}
        <span className="tb-spacer" />
        <button type="button" className="btn" onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  );
}

/** "14 Dec, 3:05 pm" in India time. */
const at = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

/** A result made from a WhatsApp MIS (SPEC §15.25): its review status, and Approve and send / Hold while it waits. */
function WaReviewStrip({ review: r, onDecided }: { review: NonNullable<MakerSetup["review"]>; onDecided: () => void }) {
  const { toast } = useStore();
  const [busy, setBusy] = useState(false);
  const waiting = r.status === "WAITING" || r.status === "AUTO_PENDING";
  const decide = async (d: "approve" | "hold") => {
    setBusy(true);
    const res = await decideWaReview(r.id, d);
    setBusy(false);
    if (!res.ok) return toast(res.error);
    toast(res.data.status === "SENT" ? "Sent to the results group." : res.data.status === "HELD" ? "Held. Nothing was sent." : "Approved.");
    onDecided();
  };
  const words =
    r.status === "WAITING"
      ? `From WhatsApp (${r.sender}): waiting for review`
      : r.status === "AUTO_PENDING"
        ? `From WhatsApp (${r.sender}): sends without review${r.sendAt ? ` at ${at(r.sendAt)}` : ""} unless held`
        : r.status === "SENT"
          ? `From WhatsApp (${r.sender}): approved by ${r.approvedBy ?? "–"}, sent ${r.sentAt ? at(r.sentAt) : ""}`
          : r.status === "APPROVED"
            ? `From WhatsApp (${r.sender}): approved by ${r.approvedBy ?? "–"}, no results group to send to`
            : `From WhatsApp (${r.sender}): held, not sent`;
  return (
    <div className={"wa-review" + (r.status === "SENT" ? " sent" : "")} role="status" aria-label="WhatsApp review">
      <span>
        {words}
        {r.revised ? " · Revised" : ""}
      </span>
      {waiting && (
        <>
          <button className="btn sm primary" type="button" disabled={busy} onClick={() => void decide("approve")}>
            Approve and send
          </button>
          <button className="btn sm" type="button" disabled={busy} onClick={() => void decide("hold")}>
            Hold
          </button>
        </>
      )}
    </div>
  );
}
