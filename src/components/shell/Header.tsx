"use client";

import { useState } from "react";
import { signOut } from "@/actions/login";
import { useStore } from "../store";
import { IconChat, IconCoin, IconDownload, IconPlus } from "../ui/icons";
import { saveBlob } from "../ui/download";
import { AskButton } from "../ask/AskPanel";
import { CostsModal } from "../bars/CostsModal";
import { WaSettingsModal } from "../bars/WaSettingsModal";

export function Header() {
  const { openAdd, toast, me, access } = useStore();
  const [busy, setBusy] = useState(false);
  const [costs, setCosts] = useState(false);
  const [wa, setWa] = useState(false);

  const exportExcel = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/export");
      if (!res.ok) throw new Error();
      const name = /filename\*=UTF-8''([^;]+)/.exec(res.headers.get("Content-Disposition") ?? "")?.[1];
      await saveBlob(await res.blob(), name ? decodeURIComponent(name) : "Niveshaay PE Desk.xlsx");
    } catch {
      toast("The Excel file could not be created. Reload the page and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <header className="top">
      <div className="brand">
        {/* eslint-disable-next-line @next/next/no-img-element -- a small static logo from /public */}
        <img className="brand-logo" src="/rocket-48.png" srcSet="/rocket-96.png 2x, /rocket-144.png 3x" alt="" width={48} height={48} />
        <span className="wm">Niveshaay</span>
        <span className="app">PE Desk</span>
      </div>
      <div className="top-right">
        {/* Ask (SPEC §18.5): a panel that answers from the dashboard's own data. Ask, Costs, Export and Add company
            are for the PE team only (SPEC §3.2). */}
        {access.admin && <AskButton />}
        {/* Running costs (SPEC §15.21) */}
        {access.admin && (
        <button className="btn btn-costs" type="button" onClick={() => setCosts(true)} aria-haspopup="dialog" aria-label="Running costs">
          <IconCoin />
          <span className="btn-label">Costs</span>
        </button>
        )}
        {/* Settings · WhatsApp (SPEC §15.25): the Admin role only, like adding sectors (the actions check it too) */}
        {me.role === "ADMIN" && (
        <button className="btn btn-wa" type="button" onClick={() => setWa(true)} aria-haspopup="dialog" aria-label="Settings · WhatsApp">
          <IconChat />
          <span className="btn-label">WhatsApp</span>
        </button>
        )}
        {access.admin && (
        <button className="btn btn-export" type="button" onClick={exportExcel} disabled={busy} aria-label={busy ? "Preparing the Excel file" : "Export to Excel"}>
          <IconDownload />
          <span className="btn-label">{busy ? "Preparing…" : "Export to Excel"}</span>
        </button>
        )}
        {access.edit && (
        <button className="btn primary btn-add" type="button" onClick={openAdd} aria-label="Add company">
          <IconPlus />
          <span className="btn-label">Add company</span>
        </button>
        )}
        {/* Signed in for 10 days (SPEC §3.1); Sign out ends the session at once. */}
        <form action={signOut} className="signout">
          <span className="signout-name" title={me.email}>
            {me.name}
          </span>
          <button className="btn-ghost signout-btn" type="submit">
            Sign out
          </button>
        </form>
      </div>
      {costs && <CostsModal onClose={() => setCosts(false)} />}
      {wa && <WaSettingsModal onClose={() => setWa(false)} />}
    </header>
  );
}
