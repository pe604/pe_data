"use client";

import { useEffect, useState } from "react";
import {
  confirmWaCode,
  createWaGroup,
  getWaSettings,
  removeWaNumber,
  sendWaCode,
  sendWaInvite,
  setWaAutoSend,
  setWaAutoSendHours,
  type WaSettings,
} from "@/actions/waCloud";
import { fmtWhatsapp } from "@/lib/domain/reminders";
import type { ActionResult } from "@/lib/domain/types";
import { useStore } from "../store";
import { Modal, ModalHead } from "../ui/overlay";

/** "14 Dec, 3:05 pm" in India time. */
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const day = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

/**
 * Settings · WhatsApp (SPEC §15.25), admin only: connection, team numbers (verify / remove), the results group and its
 * invite link, templates, send without review by company and its delay, unknown numbers (7 days), and the last 100
 * events. No figures or message text anywhere here.
 */
export function WaSettingsModal({ onClose }: { onClose: () => void }) {
  const { toast } = useStore();
  const [s, setS] = useState<WaSettings | null>(null);
  const [busy, setBusy] = useState("");
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [subject, setSubject] = useState("Niveshaay results");
  const [inviteTo, setInviteTo] = useState("");
  const [hours, setHours] = useState("");

  useEffect(() => {
    void getWaSettings().then((r) => (r.ok ? setS(r.data) : toast(r.error)));
  }, [toast]);

  const act = async (key: string, f: () => Promise<ActionResult<WaSettings>>, done?: string) => {
    setBusy(key);
    const r = await f();
    setBusy("");
    if (!r.ok) return toast(r.error);
    setS(r.data);
    if (done) toast(done);
  };

  const verified = s?.members.filter((m) => m.verifiedAt) ?? [];

  return (
    <Modal onClose={onClose} size="wide" labelledBy="wa-title" busy={!!busy}>
      <ModalHead id="wa-title" title="Settings · WhatsApp" sub="The results number: team members forward an MIS, Halo files it, reads it and sends the result to review." onClose={onClose} />
      <div className="m-content cost wa">
        {!s ? (
          <p className="muted">Loading…</p>
        ) : (
          <>
            <section>
              <h3 className="cost-h">Connection</h3>
              {s.configured ? (
                <p className="wa-ok">Connected. {s.webhookUrl ? <>Webhook: <code>{s.webhookUrl}</code></> : "Set APP_URL to show the webhook address."}</p>
              ) : (
                <div className="banner info" role="status">
                  Not connected. WA_TOKEN, WA_PHONE_ID, WA_APP_SECRET and WA_VERIFY_TOKEN go in the server&rsquo;s settings; nothing is sent or received until all four are set.
                </div>
              )}
              <p className="hint cost-note">Templates to approve in WhatsApp Manager: {s.templates.join(", ")}.</p>
            </section>

            <section>
              <h3 className="cost-h">Team numbers</h3>
              <p className="hint cost-note">Only verified numbers of people with a desk login can send. Numbers are saved under Reminders; a changed number needs verifying again.</p>
              <ul className="wa-list">
                {s.members.map((m) => (
                  <li key={m.id} className="wa-row">
                    <strong>{m.name}</strong>
                    <span className="tnum">{m.number ? fmtWhatsapp(m.number) : <span className="muted">No number</span>}</span>
                    {m.verifiedAt ? (
                      <>
                        <span className="wa-tag ok">Verified {day(m.verifiedAt)}</span>
                        <button className="btn-ghost sm danger-text" type="button" disabled={!!busy} onClick={() => void act(`rm-${m.id}`, () => removeWaNumber(m.id), `${m.name} can no longer send.`)}>
                          Remove
                        </button>
                      </>
                    ) : !m.hasLogin ? (
                      <span className="muted">No desk login</span>
                    ) : m.number ? (
                      <>
                        <button className="btn sm" type="button" disabled={!!busy || !s.configured} onClick={() => void act(`code-${m.id}`, () => sendWaCode(m.id), `Code sent to ${m.name}.`)}>
                          {busy === `code-${m.id}` ? "Sending…" : m.codeSent ? "Send a new code" : "Send code"}
                        </button>
                        {m.codeSent && (
                          <span className="wa-code">
                            <label>
                              <span className="sr-only">Code {m.name} received</span>
                              <input
                                className="inp tnum"
                                inputMode="numeric"
                                maxLength={6}
                                placeholder="6-digit code"
                                value={codes[m.id] ?? ""}
                                onChange={(e) => setCodes((c) => ({ ...c, [m.id]: e.target.value.replace(/\D/g, "") }))}
                              />
                            </label>
                            <button className="btn sm primary" type="button" disabled={!!busy || (codes[m.id] ?? "").length !== 6} onClick={() => void act(`ok-${m.id}`, () => confirmWaCode(m.id, codes[m.id] ?? ""), `${m.name}'s number is verified.`)}>
                              Verify
                            </button>
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="muted">Save a number under Reminders first</span>
                    )}
                  </li>
                ))}
              </ul>
            </section>

            <section>
              <h3 className="cost-h">Results group</h3>
              {s.groups.length === 0 ? (
                <p className="muted">No group yet. Approved results have nowhere to go until one is made.</p>
              ) : (
                <ul className="wa-list">
                  {s.groups.map((g) => (
                    <li key={g.id} className="wa-row">
                      <strong>{g.subject}</strong>
                      <span className="tnum">{g.members == null ? "Members unknown" : `${g.members} of 8 members`}</span>
                      <label>
                        <span className="sr-only">Send the invite link to</span>
                        <select className="sel sm" value={inviteTo} onChange={(e) => setInviteTo(e.target.value)}>
                          <option value="">Send invite link to…</option>
                          {verified.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <button className="btn sm" type="button" disabled={!!busy || !inviteTo || !s.configured} onClick={() => void act(`inv-${g.id}`, () => sendWaInvite(g.id, inviteTo), "Invite link sent.")}>
                        Send invite link
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {(s.groups.length === 0 || s.groups.every((g) => (g.members ?? 0) >= 8)) && (
                <div className="wa-row wa-new">
                  <label>
                    <span className="sr-only">Group name</span>
                    <input className="inp" maxLength={100} value={subject} onChange={(e) => setSubject(e.target.value)} />
                  </label>
                  <button className="btn sm primary" type="button" disabled={!!busy || !subject.trim() || !s.configured} onClick={() => void act("group", () => createWaGroup(subject), "Group created.")}>
                    {busy === "group" ? "Creating…" : s.groups.length ? "Add a second group" : "Create the group"}
                  </button>
                </div>
              )}
            </section>

            <section>
              <h3 className="cost-h">Send without review</h3>
              <p className="hint cost-note">
                Only when the read has no data flags on the result&rsquo;s lines, the default format is locked, every mix ties and it isn&rsquo;t a revision; otherwise the result goes to review. The reviewers get a notice with a Hold button.
              </p>
              <div className="wa-row">
                <label>
                  Send after{" "}
                  <input className="inp tnum wa-hours" type="number" min={0.25} max={48} step={0.25} value={hours || String(s.autoSendHours)} onChange={(e) => setHours(e.target.value)} /> hours
                </label>
                {hours && Number(hours) !== s.autoSendHours && (
                  <button className="btn sm primary" type="button" disabled={!!busy} onClick={() => void act("hours", () => setWaAutoSendHours(Number(hours)), "Delay saved.").then(() => setHours(""))}>
                    Save
                  </button>
                )}
              </div>
              <ul className="wa-list">
                {s.companies.map((c) => (
                  <li key={c.id} className="wa-row">
                    <label className="ck">
                      <input type="checkbox" checked={c.autoSend} disabled={!!busy} onChange={(e) => void act(`auto-${c.id}`, () => setWaAutoSend(c.id, e.target.checked))} />
                      {c.name}
                    </label>
                    {c.autoSend && !c.locked && <span className="hint warn-text">Format not locked, so results still go to review</span>}
                  </li>
                ))}
              </ul>
            </section>

            <section>
              <h3 className="cost-h">From an unknown number</h3>
              <p className="hint cost-note">Not downloaded, read or answered. Dropped after 7 days.</p>
              {s.unknown.length === 0 ? (
                <p className="muted">None in the last 7 days.</p>
              ) : (
                <table className="inv-table cost-table">
                  <thead>
                    <tr>
                      <th>When</th>
                      <th>Number</th>
                      <th>File</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.unknown.map((u, i) => (
                      <tr key={i}>
                        <td className="tnum">{when(u.at)}</td>
                        <td className="tnum">{fmtWhatsapp(u.number)}</td>
                        <td>{u.fileName ?? "–"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>

            <section>
              <h3 className="cost-h">Last 100 events</h3>
              {s.log.length === 0 ? (
                <p className="muted">Nothing yet.</p>
              ) : (
                <table className="inv-table cost-table">
                  <thead>
                    <tr>
                      <th>When</th>
                      <th>Company</th>
                      <th>Step</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.log.map((l, i) => (
                      <tr key={i}>
                        <td className="tnum">{when(l.at)}</td>
                        <td>{l.company ?? "–"}</td>
                        <td>{l.step}</td>
                        <td>{l.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          </>
        )}
      </div>
    </Modal>
  );
}
