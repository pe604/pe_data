"use client";

import { failedSave, failedLoad } from "@/lib/domain/retry";
import { useCallback, useEffect, useState } from "react";
import { fixIssue, listIssues, type IssueItem } from "@/actions/figures";
import { fmtLineValue } from "@/lib/domain/misHistory";
import { useStore } from "../store";

const KIND_LABELS: Record<IssueItem["kind"], string> = {
  CONFLICT: "Files disagree",
  SUM: "Doesn't add up",
  UNIT: "Unit looks wrong",
  MAYBE_SAME: "Possible duplicate line",
  UNPLACED: "Not placed",
  MAP: "Doesn't tie",
};

/**
 * Data issues (SPEC §15.17): what the automatic reads were unsure about, for an analyst to fix. Nothing here blocked
 * the rest of a file. Collapsed to a count until opened.
 */
export function DataIssues({ companyId, version, onFixed, startOpen = false }: { companyId: string; version: number; onFixed: () => void; startOpen?: boolean }) {
  const { toast } = useStore();
  const [items, setItems] = useState<IssueItem[] | null>(null);
  const [open, setOpen] = useState(startOpen);
  const [showClosed, setShowClosed] = useState(false);

  const load = useCallback(async () => {
    const r = await listIssues(companyId).catch(failedLoad);
    if (r?.ok) setItems(r.data);
  }, [companyId]);
  useEffect(() => {
    // load() only sets state after its fetch resolves (async), not synchronously.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load, version]);

  if (!items) return null;
  const openItems = items.filter((i) => i.status === "OPEN");
  const openCount = openItems.length;
  const closed = items.filter((i) => i.status !== "OPEN");
  if (!items.length) return null;

  const fix = async (i: IssueItem, f: Parameters<typeof fixIssue>[2]) => {
    if (f.action === "use" && i.periods.length > 1 && !window.confirm(`Use this file's figures for all ${i.periods.length} periods?`)) return;
    const r = await fixIssue(companyId, i.ids, f).catch(failedSave);
    if (!r?.ok) return toast(r && !r.ok ? r.error : "Couldn't save that. Check your connection and try again.");
    toast("Fixed.");
    await load();
    onFixed();
  };
  const dismiss = (i: IssueItem) => {
    const note = window.prompt("Why is this fine? (a few words, kept in History)");
    if (note && note.trim().length >= 3) void fix(i, { action: "dismiss", note: note.trim() });
  };

  return (
    <section className="di" aria-label="Data issues">
      <button type="button" className={`di-head${openItems.length ? " warn" : ""}`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {openCount ? `${openCount} data ${openCount === 1 ? "issue" : "issues"} to check` : "No open data issues"}
        <span className="muted"> {open ? "Hide" : "Show"}</span>
      </button>
      {open && (
        <>
          <p className="hint">Files are read and saved automatically. These are the places where something didn&apos;t match; fix them here and the dashboard follows.</p>
          <ul className="di-list">
            {openItems.map((i) => (
              <li key={i.id} className="di-item">
                <span className="di-kind">{KIND_LABELS[i.kind]}</span>
                <div className="di-body">
                  <div>{i.title}</div>
                  {i.flags.length > 0 && (
                    <ul className="di-flags">
                      {i.flags.map((f, n) => (
                        <li key={n}>{f}</li>
                      ))}
                    </ul>
                  )}
                  {i.choices.length > 0 && (
                    <ul className="di-choices">
                      {i.choices.map((c, n) => (
                        <li key={n}>
                          {c.value !== null && <span className="di-val">{fmtLineValue(c.value, "INR_CR")}</span>}{" "}
                          <span>
                            {c.source}
                            {c.fileName ? `, ${c.fileName}` : ""}
                          </span>{" "}
                          <span className="muted">{c.detail}</span>
                          {c.fileId && (
                            <button className="linkbtn" type="button" onClick={() => c.fileId && void fix(i, { action: "use", fileId: c.fileId })}>
                              {i.periods.length > 1 ? "Use this file for all" : "Use this"}
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="di-acts">
                    {i.kind === "CONFLICT" && (
                      <button className="btn-ghost sm" type="button" onClick={() => void fix(i, { action: "keep" })}>
                        Keep the figures shown
                      </button>
                    )}
                    {i.candidate && (
                      <button className="btn sm" type="button" onClick={() => void fix(i, { action: "merge" })}>
                        Same line: merge into &quot;{i.candidate.label}&quot;
                      </button>
                    )}
                    <button className="btn-ghost sm" type="button" onClick={() => dismiss(i)}>
                      Dismiss
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
          {closed.length > 0 && (
            <button className="linkbtn" type="button" onClick={() => setShowClosed((s) => !s)}>
              {showClosed ? "Hide fixed and dismissed" : `Show ${closed.length} fixed and dismissed`}
            </button>
          )}
          {showClosed && (
            <ul className="di-list closed">
              {closed.map((i) => (
                <li key={i.id} className="di-item">
                  <span className="di-kind muted">{i.status === "DISMISSED" ? "Dismissed" : "Fixed"}</span>
                  <div className="di-body muted">
                    {i.title}
                    {i.note ? ` ${i.note}` : ""}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
