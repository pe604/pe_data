"use client";

import { useEffect, useRef, useState } from "react";
import { connectorAccess, revokeConnector, type ConnectorAccess as Row } from "@/actions/oauth";
import { fmtTime } from "@/lib/domain/dates";
import { useStore } from "../store";

/** People signed in to the Claude connector, each with Remove access (SPEC §18.4.1). Loaded when the list opens. */
export function ConnectorAccess() {
  const { toast } = useStore();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const toastRef = useRef(toast);

  useEffect(() => {
    toastRef.current = toast;
  }, [toast]);

  useEffect(() => {
    let live = true;
    void connectorAccess().then((r) => {
      if (!live) return;
      if (r.ok) setRows(r.data);
      else toastRef.current(r.error);
    });
    return () => {
      live = false;
    };
  }, []);

  const revoke = async (p: Row) => {
    setBusy(p.userId);
    const r = await revokeConnector(p.userId);
    setBusy(null);
    if (!r.ok) return toast(r.error);
    setRows((rs) => (rs ?? []).filter((x) => x.userId !== p.userId));
    toast(`Claude connector access removed for ${p.name}.`);
  };

  return (
    <section className="conn-access" aria-label="Claude connector access">
      <h3 className="conn-access-h">Claude connector</h3>
      {rows === null ? (
        <p className="muted">Loading…</p>
      ) : rows.length ? (
        <ul className="mlist">
          {rows.map((p) => (
            <li key={p.userId}>
              <span className="nm">{p.name}</span>
              <span className="muted conn-when">Last used {fmtTime(p.lastUsed)}</span>
              <button className="btn" type="button" disabled={busy === p.userId} onClick={() => void revoke(p)}>
                Remove access
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">Nobody is signed in to the Claude connector.</p>
      )}
    </section>
  );
}
