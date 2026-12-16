"use client";

import { useMemo, useState, useTransition } from "react";
import { signOut } from "@/actions/login";
import { CostsModal } from "../bars/CostsModal";
import { ManageTeamModal } from "../bars/ManageTeamModal";
import { RemindersModal } from "../bars/RemindersModal";
import { useStore } from "../store";
import { EXPORT_FAILED, exportExcel } from "../ui/exportExcel";
import { ConfirmModal } from "../ui/overlay";
import { Sheet } from "../ui/sheet";

// The top-bar menu on phones, foldables and tablets (mobile Phase 0): what the desktop keeps in its tabs, header and
// PE row (Ask stays in the header). Sign out sits at the bottom and asks first.

type Opened = "team" | "reminders" | "costs" | "signout" | null;

export function PhoneMenu({
  open,
  onClose,
  rejectedCount,
  onRejected,
  ipoCount,
  onIpo,
  onThesis,
}: {
  open: boolean;
  onClose: () => void;
  rejectedCount: number;
  onRejected: () => void;
  ipoCount: number;
  onIpo: () => void;
  onThesis: () => void;
}) {
  const { access, team, openAdd, toast, me } = useStore();
  const [opened, setOpened] = useState<Opened>(null);
  const [exporting, setExporting] = useState(false);
  const [leaving, startLeaving] = useTransition();
  const peNames = useMemo(
    () =>
      team
        .filter((t) => t.peRank !== null)
        .sort((a, b) => (a.peRank ?? 0) - (b.peRank ?? 0))
        .map((t) => t.name),
    [team],
  );

  const pick = (fn: () => void) => () => {
    onClose();
    fn();
  };

  return (
    <>
      {open && (
        <Sheet onClose={onClose} label="Menu" className="menu-sheet">
          <div className="menu-head">
            <span className="menu-who">{me.name}</span>
          </div>
          <ul className="menu-list" role="list">
            {access.rejected && (
              <li>
                <button type="button" onClick={pick(onRejected)}>
                  <span>Rejected</span>
                  <span className="menu-n">{rejectedCount}</span>
                </button>
              </li>
            )}
            {access.invested && (
              <li>
                <button type="button" onClick={pick(onIpo)}>
                  <span>IPO</span>
                  <span className="menu-n">{ipoCount}</span>
                </button>
              </li>
            )}
            {access.thesis && (
              <li>
                <button type="button" onClick={pick(onThesis)}>
                  Thesis
                </button>
              </li>
            )}
            {access.edit && (
              <li>
                <button type="button" onClick={pick(openAdd)}>
                  Add company
                </button>
              </li>
            )}
            {access.admin && (
              <>
                <li>
                  <button
                    type="button"
                    disabled={exporting}
                    onClick={async () => {
                      setExporting(true);
                      const ok = await exportExcel();
                      setExporting(false);
                      if (!ok) toast(EXPORT_FAILED);
                      else onClose();
                    }}
                  >
                    {exporting ? "Preparing the Excel file…" : "Export to Excel"}
                  </button>
                </li>
                <li>
                  <button type="button" onClick={pick(() => setOpened("team"))}>
                    PE team
                  </button>
                </li>
                <li>
                  <button type="button" onClick={pick(() => setOpened("reminders"))}>
                    WhatsApp reminders
                  </button>
                </li>
                <li>
                  <button type="button" onClick={pick(() => setOpened("costs"))}>
                    Running costs
                  </button>
                </li>
              </>
            )}
            <li className="menu-out">
              <button type="button" onClick={pick(() => setOpened("signout"))}>
                Sign out
              </button>
            </li>
          </ul>
        </Sheet>
      )}
      {opened === "team" && <ManageTeamModal initial={peNames} onClose={() => setOpened(null)} />}
      {opened === "reminders" && <RemindersModal onClose={() => setOpened(null)} />}
      {opened === "costs" && <CostsModal onClose={() => setOpened(null)} />}
      {opened === "signout" && (
        <ConfirmModal
          title="Sign out of PE Desk?"
          text="You’ll need a new code from your email to sign in again."
          okLabel={leaving ? "Signing out…" : "Sign out"}
          onCancel={() => setOpened(null)}
          onOk={() => startLeaving(() => signOut())}
        />
      )}
    </>
  );
}
