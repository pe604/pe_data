"use client";

import { useState } from "react";
import { allowConnector, refuseConnector } from "@/actions/oauth";

/** Allow or refuse Claude's access to the PE Desk as the signed-in person (SPEC §18.4.1). */
export function ConsentForm({ id, client, returnHost, name }: { id: string; client: string; returnHost: string; name: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const answer = async (allow: boolean) => {
    setBusy(true);
    setError(null);
    const r = allow ? await allowConnector(id) : await refuseConnector(id);
    if (!r.ok) {
      setBusy(false);
      setError(r.error);
      return;
    }
    window.location.assign(r.data.url);
  };

  return (
    <div className="login-form">
      <h1 className="login-title">Allow Claude</h1>
      <p className="hint">
        <strong>{client}</strong> wants to use the PE Desk as <strong>{name}</strong>: read deals, numbers, funding and the thesis, and load analyst
        reads. It will return to <strong>{returnHost}</strong>.
      </p>
      <p className="hint">You stay connected while you use it. 30 days without use, or access removed from the PE team list, ends it.</p>
      <button className="btn primary login-go" type="button" disabled={busy} onClick={() => void answer(true)}>
        Allow
      </button>
      <div className="login-alt">
        <button className="btn-ghost" type="button" disabled={busy} onClick={() => void answer(false)}>
          Don&apos;t allow
        </button>
      </div>
      {error ? (
        <p className="login-note bad" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
