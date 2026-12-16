"use client";

import { useId, useState } from "react";
import { isISODate, todayISO } from "@/lib/domain/dates";
import type { CompanyRow } from "@/lib/domain/types";
import { Modal, ModalHead } from "../ui/overlay";

/** Move to IPO (SPEC §10.3): the listing date, today or earlier. On a listed company it corrects the date. */
export function ListModal({ c, onSubmit, onCancel }: { c: CompanyRow; onSubmit: (listedOn: string) => Promise<boolean>; onCancel: () => void }) {
  const id = useId();
  const today = todayISO();
  const [v, setV] = useState(c.listedAt ?? today);
  const [busy, setBusy] = useState(false);
  const ok = isISODate(v) && v <= today && v !== c.listedAt;
  const held = c.status === "INVESTED";
  const sub = c.listedAt
    ? undefined
    : held
      ? "It leaves the Invested list. Its rounds, numbers, results and news carry on, and its amount still counts in the total invested."
      : "It leaves the pipeline as a company we don't hold. If we invested in it, choose Invest first, then Move to IPO.";
  const save = async () => {
    if (!ok || busy) return;
    setBusy(true);
    if (!(await onSubmit(v))) setBusy(false);
  };
  return (
    <Modal onClose={onCancel} busy={busy} labelledBy={id}>
      <ModalHead id={id} title={c.listedAt ? `Listing date of ${c.name}` : `Move ${c.name} to IPO`} sub={sub} />
      <div className="m-content">
        <label className="field" style={{ margin: 0 }}>
          <span>Listed on</span>
          <input className="inp" type="date" value={v} max={today} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void save()} autoFocus />
        </label>
      </div>
      <div className="m-foot">
        <button className="btn" type="button" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button className="btn primary" type="button" disabled={!ok || busy} onClick={() => void save()}>
          {busy ? "Saving…" : c.listedAt ? "Save date" : "Move to IPO"}
        </button>
      </div>
    </Modal>
  );
}
