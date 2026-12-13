"use client";

// Ask (SPEC §18.5): a header button and a panel on the right (full width on phones). The person's last 20 threads, the
// open thread, "New chat". A question goes to POST /api/ask and the answer streams in; "Looking at …" lines show the
// tools as they run, and "Looked at" lists the tools and the companies the answer rests on (chips open the company file).
// Answers are rendered by the summary's safe markdown renderer. Escape closes the panel.
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { getAskThread, listAskThreads } from "@/actions/ask";
import { ASK_MAX_CHARS, ASK_MESSAGES, STARTER_QUESTIONS, type AskThreadItem, type AskTurnItem, type LookedAtItem } from "@/lib/domain/ask";
import { renderMarkdown } from "@/lib/summary/render";
import { useStore } from "../store";

/** The question being answered: what has streamed so far. */
interface Live {
  question: string;
  steps: string[];
  text: string;
  error: string | null;
}

const TOOL_NAMES: Record<string, string> = {
  overview: "Overview",
  list_companies: "Companies",
  get_company: "Company file",
  search: "Search",
  get_thesis: "Thesis",
  get_theme: "Theme page",
  list_rejections: "Rejections",
  portfolio: "Portfolio",
  numbers: "Numbers",
  compare_metrics: "Compare",
  funding: "Funding",
  events: "Events",
  waiting_for_read: "Waiting for a read",
  second_look: "Second look",
  recent_activity: "Recent activity",
};

/** Reads a server-sent event stream, calling `on` with each event's name and data. */
async function readEvents(res: Response, on: (event: string, data: unknown) => void) {
  const reader = res.body?.getReader();
  if (!reader) return;
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const event = /^event: (.+)$/m.exec(block)?.[1] ?? "message";
      const data = /^data: (.+)$/m.exec(block)?.[1];
      if (data) {
        try {
          on(event, JSON.parse(data));
        } catch {
          // a broken line is skipped
        }
      }
    }
  }
}

function LookedAt({ at, onCompany }: { at: LookedAtItem; onCompany: (id: string) => void }) {
  if (!at.tools.length && !at.companies.length) return null;
  return (
    <div className="ask-looked">
      <span className="ask-looked-h">Looked at</span>
      {at.tools.length > 0 && <span className="ask-looked-tools">{at.tools.map((t) => TOOL_NAMES[t] ?? t).join(", ")}</span>}
      {at.companies.length > 0 && (
        <span className="ask-chips">
          {at.companies.map((c) => (
            <button key={c.id} type="button" className="chip ask-chip" onClick={() => onCompany(c.id)}>
              {c.name}
            </button>
          ))}
        </span>
      )}
    </div>
  );
}

/** The header's Ask button; on phone layouts a 40px icon button (mobile Phase 0). */
export function AskButton({ icon }: { icon?: boolean } = {}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {icon ? (
        <button className="btn btn-ask icon-40" type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-expanded={open} aria-label="Ask">
          <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
            <path d="M3 4.5A1.5 1.5 0 0 1 4.5 3h9A1.5 1.5 0 0 1 15 4.5v6a1.5 1.5 0 0 1-1.5 1.5H8l-3.5 3v-3h0A1.5 1.5 0 0 1 3 10.5z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
          </svg>
        </button>
      ) : (
        <button className="btn btn-ask" type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-expanded={open}>
          <span className="btn-label-ask">Ask</span>
        </button>
      )}
      <AskPanel open={open} onClose={() => setOpen(false)} />
    </>
  );
}

function AskPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { openDrawer } = useStore();
  const [threads, setThreads] = useState<AskThreadItem[] | null>(null);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [turns, setTurns] = useState<AskTurnItem[]>([]);
  const [live, setLive] = useState<Live | null>(null);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const loadThreads = useCallback(async () => {
    const r = await listAskThreads();
    if (r.ok) setThreads(r.data);
    else setNote(r.error);
  }, []);

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => {
      void loadThreads();
      inputRef.current?.focus();
    }, 30);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(t);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose, loadThreads]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [turns, live]);

  const openThread = async (id: string) => {
    if (busy) return;
    setNote(null);
    const r = await getAskThread(id);
    if (!r.ok) return setNote(r.error);
    setThreadId(r.data.thread.id);
    setTurns(r.data.turns);
    setLive(null);
  };

  const newChat = () => {
    if (busy) return;
    setThreadId(null);
    setTurns([]);
    setLive(null);
    setNote(null);
    setQ("");
    inputRef.current?.focus();
  };

  const openCompany = (id: string) => {
    onClose();
    openDrawer(id);
  };

  const ask = async (question: string) => {
    const text = question.trim();
    if (!text || busy) return;
    if (text.length > ASK_MAX_CHARS) return setNote(ASK_MESSAGES.tooLong);
    setBusy(true);
    setNote(null);
    setQ("");
    setLive({ question: text, steps: [], text: "", error: null });
    try {
      const res = await fetch("/api/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: text, threadId }) });
      if (!res.ok || !(res.headers.get("content-type") ?? "").startsWith("text/event-stream")) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        setLive((l) => (l ? { ...l, error: body?.error ?? ASK_MESSAGES.failed } : l));
        return;
      }
      await readEvents(res, (event, data) => {
        const d = data as { label?: string; companies?: string[]; delta?: string; message?: string; answer?: string; lookedAt?: LookedAtItem; threadId?: string | null };
        if (event === "tool") {
          // Text before a tool call was the model thinking aloud: the answer starts after the tools.
          const step = `${d.label ?? "Looking"}${d.companies?.length ? `: ${d.companies.join(", ")}` : ""}…`;
          setLive((l) => (l ? { ...l, text: "", steps: [...l.steps, step] } : l));
        } else if (event === "text") setLive((l) => (l ? { ...l, text: l.text + (d.delta ?? "") } : l));
        else if (event === "error") setLive((l) => (l ? { ...l, error: d.message ?? ASK_MESSAGES.failed, text: "" } : l));
        else if (event === "done") {
          // The checked answer replaces whatever streamed.
          const turn: AskTurnItem = { id: `new-${Date.now()}`, question: text, answer: d.answer ?? "", lookedAt: d.lookedAt ?? { tools: [], companies: [] }, createdAt: new Date().toISOString() };
          setTurns((t) => [...t, turn]);
          setLive(null);
          if (d.threadId) setThreadId(d.threadId);
          void loadThreads();
        }
      });
    } catch {
      setLive((l) => (l ? { ...l, error: ASK_MESSAGES.failed } : l));
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void ask(q);
  };

  const empty = !turns.length && !live;
  return (
    <>
      <div className={`scrim ask-scrim${open ? " open" : ""}`} onClick={onClose} aria-hidden="true" />
      <aside className={`ask-panel${open ? " open" : ""}`} role="dialog" aria-modal="false" aria-label="Ask" aria-hidden={!open} inert={!open}>
        <div className="ask-head">
          <h2 className="ask-title">Ask</h2>
          <div className="ask-head-actions">
            <button type="button" className="btn ask-new" onClick={newChat} disabled={busy}>
              New chat
            </button>
            <button type="button" className="btn-ghost ask-close" onClick={onClose} aria-label="Close Ask">
              ×
            </button>
          </div>
        </div>
        <div className="ask-body">
          <nav className="ask-threads" aria-label="Your chats">
            {threads === null ? (
              <p className="muted ask-threads-empty">Loading…</p>
            ) : threads.length ? (
              <ul>
                {threads.map((t) => (
                  <li key={t.id}>
                    <button type="button" className={`ask-thread${t.id === threadId ? " on" : ""}`} onClick={() => void openThread(t.id)} aria-current={t.id === threadId ? "true" : undefined}>
                      {t.title}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted ask-threads-empty">No chats yet.</p>
            )}
          </nav>
          <div className="ask-chat">
            <div className="ask-scroll">
              {empty && (
                <div className="ask-start">
                  <p className="hint">Answers come from the dashboard&apos;s own data only. Ask gives no advice on deals.</p>
                  <div className="ask-starters">
                    {STARTER_QUESTIONS.map((s) => (
                      <button key={s} type="button" className="ask-starter" onClick={() => void ask(s)} disabled={busy}>
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {turns.map((t) => (
                <div key={t.id} className="ask-turn">
                  <p className="ask-q">{t.question}</p>
                  <div className="md ask-a" dangerouslySetInnerHTML={{ __html: renderMarkdown(t.answer) }} />
                  <LookedAt at={t.lookedAt} onCompany={openCompany} />
                </div>
              ))}
              {live && (
                <div className="ask-turn" aria-live="polite">
                  <p className="ask-q">{live.question}</p>
                  {live.steps.map((s, i) => (
                    <p key={i} className="ask-step">
                      {s}
                    </p>
                  ))}
                  {live.error ? (
                    <p className="ask-error" role="alert">
                      {live.error}
                    </p>
                  ) : live.text ? (
                    <div className="md ask-a" dangerouslySetInnerHTML={{ __html: renderMarkdown(live.text) }} />
                  ) : (
                    <p className="ask-step">Thinking…</p>
                  )}
                </div>
              )}
              {note && (
                <p className="ask-error" role="alert">
                  {note}
                </p>
              )}
              <div ref={endRef} />
            </div>
            <form className="ask-form" onSubmit={submit}>
              <textarea
                ref={inputRef}
                className="inp ask-input"
                aria-label="Your question"
                placeholder={threadId ? "Ask a follow-up" : "Ask about the pipeline, portfolio, funding or thesis"}
                value={q}
                rows={2}
                maxLength={ASK_MAX_CHARS + 100}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void ask(q);
                  }
                }}
              />
              <button type="submit" className="btn primary ask-send" disabled={busy || !q.trim()}>
                {busy ? "Asking…" : "Send"}
              </button>
            </form>
          </div>
        </div>
      </aside>
    </>
  );
}
