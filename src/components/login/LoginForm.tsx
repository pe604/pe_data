"use client";

import { useEffect, useRef, useState } from "react";
import { sendCode, signIn } from "@/actions/login";
import { CODE_LENGTH, CODE_MINUTES, LOGIN_MESSAGES, SESSION_DAYS } from "@/lib/domain/login";

// Two steps (SPEC §3.1): work email → the code from the email. Plain forms, so Enter works and the browser can offer
// the code from the email (autocomplete="one-time-code").
export function LoginForm({ mailReady, next = "/" }: { mailReady: boolean; next?: string }) {
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(
    mailReady ? null : { text: LOGIN_MESSAGES.NO_MAIL, bad: true },
  );
  const codeRef = useRef<HTMLInputElement>(null);
  const goRef = useRef<HTMLButtonElement>(null);

  // On a phone the keyboard must not cover the button: when it opens (the visual viewport shrinks) while a field here
  // has focus, bring the button into view. Nothing happens on a desktop, where the viewport never shrinks.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const fit = () => {
      const btn = goRef.current;
      if (!btn || !btn.form?.contains(document.activeElement)) return;
      if (btn.getBoundingClientRect().bottom > vv.height + vv.offsetTop - 8) btn.scrollIntoView({ block: "end", behavior: "auto" });
    };
    vv.addEventListener("resize", fit);
    return () => vv.removeEventListener("resize", fit);
  }, []);

  const askCode = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const r = await sendCode(email);
      setNote({ text: r.message, bad: !r.ok });
      if (r.ok) {
        setStep("code");
        setCode("");
        setTimeout(() => codeRef.current?.focus(), 0);
      }
    } catch {
      setNote({ text: "Something went wrong. Try again.", bad: true });
    } finally {
      setBusy(false);
    }
  };

  const check = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      // On success the action redirects to the dashboard and this never returns.
      const r = await signIn(email, code, next);
      setNote({ text: r.message, bad: true });
    } catch (err) {
      // A redirect is thrown as a special error: let Next handle it.
      if (err && typeof err === "object" && "digest" in err && String((err as { digest: unknown }).digest).startsWith("NEXT_REDIRECT")) throw err;
      setNote({ text: "Something went wrong. Try again.", bad: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <h1 className="login-title">Sign in</h1>
      {step === "email" ? (
        <form onSubmit={askCode} className="login-form">
          <label className="field">
            <span className="lbl">Work email</span>
            <input
              className="inp"
              type="email"
              name="email"
              autoComplete="email"
              inputMode="email"
              required
              autoFocus
              placeholder="name@niveshaay.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={!mailReady}
            />
          </label>
          <button ref={goRef} className="btn primary login-go" type="submit" disabled={busy || !mailReady}>
            {busy ? "Sending…" : "Send code"}
          </button>
        </form>
      ) : (
        <form onSubmit={check} className="login-form">
          <p className="hint">
            Code sent to <strong>{email}</strong>. It works for {CODE_MINUTES} minutes.
          </p>
          <label className="field">
            <span className="lbl">{CODE_LENGTH}-digit code</span>
            <input
              ref={codeRef}
              autoFocus
              className="inp login-code"
              type="text"
              name="code"
              autoComplete="one-time-code"
              inputMode="numeric"
              pattern={`[0-9 ]{${CODE_LENGTH},${CODE_LENGTH + 2}}`}
              maxLength={CODE_LENGTH + 2}
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </label>
          <button ref={goRef} className="btn primary login-go" type="submit" disabled={busy}>
            {busy ? "Checking…" : "Sign in"}
          </button>
          <div className="login-alt">
            <button className="btn-ghost" type="button" onClick={() => void askCode()} disabled={busy}>
              Send a new code
            </button>
            <button
              className="btn-ghost"
              type="button"
              onClick={() => {
                setStep("email");
                setNote(null);
              }}
              disabled={busy}
            >
              Use another email
            </button>
          </div>
        </form>
      )}
      {note && (
        <p className={note.bad ? "login-note bad" : "login-note"} role={note.bad ? "alert" : "status"}>
          {note.text}
        </p>
      )}
      <p className="hint login-foot">You stay signed in on this browser. Only {SESSION_DAYS} days without opening the dashboard ask for a new code.</p>
    </>
  );
}
