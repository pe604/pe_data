"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLayout, usePhone } from "../phone/useLayout";

// The phone overlay (mobile Phase 0). On compact screens a bottom sheet with a drag handle and two heights (about 55%
// and full); on medium and expanded the same component is a centred panel. Each open sheet adds a history entry, so
// Android back and iOS swipe-back close the top sheet instead of leaving the app. Sheets stack: back closes the top one.

type Entry = { close: () => void; closable: () => boolean; fromHistory: boolean };

/** Open sheets, bottom first. Entry i owns the history entry whose state has sheetDepth = i + 1. */
const stack: Entry[] = [];
/** history.back() calls queued by sheets closed from the page, not yet run. */
let pendingBack = 0;
let expectBack = 0;
let listening = false;
/** Sheets on screen (the company sheet holds a history entry but isn't one). */
let openSheets = 0;

/** Fired after a sheet's history entry was left (back, or a sheet closed from the page), so the page can re-write its URL. */
export const SHEET_POP = "sheet:pop";

const depthOf = (state: unknown): number =>
  state && typeof state === "object" && typeof (state as { sheetDepth?: unknown }).sheetDepth === "number" ? (state as { sheetDepth: number }).sheetDepth : 0;

function onPop(e: PopStateEvent) {
  const depth = depthOf(e.state);
  let ours = expectBack > 0;
  if (ours) expectBack--;
  // Close every sheet above the entry the browser went back to, top first.
  while (stack.length > depth) {
    const top = stack[stack.length - 1];
    if (!top.closable()) {
      // Busy (saving): put the entries back and keep it open.
      for (let d = depth + 1; d <= stack.length; d++) window.history.pushState({ ...(window.history.state ?? {}), sheetDepth: d }, "");
      break;
    }
    stack.pop();
    top.fromHistory = true;
    top.close();
    ours = true;
  }
  if (ours) window.dispatchEvent(new Event(SHEET_POP));
}

function listen() {
  if (listening) return;
  listening = true;
  window.addEventListener("popstate", onPop);
}

/** Leaves the history entries of sheets closed from the page (one back for several closed at once). */
function queueBack() {
  pendingBack++;
  queueMicrotask(() => {
    if (pendingBack <= 0) return;
    const n = pendingBack;
    pendingBack = 0;
    expectBack++;
    window.history.go(-n);
  });
}

/** Adds a history entry while `active`, so back calls `close` (unless `busy`). Shared by Sheet and the company sheet. */
function useEntry(
  active: boolean,
  close: React.RefObject<() => void>,
  busy: React.RefObject<boolean | undefined>,
  entryRef?: React.RefObject<Entry | null>,
) {
  useEffect(() => {
    if (!active) return;
    listen();
    const me: Entry = { close: () => close.current(), closable: () => !busy.current, fromHistory: false };
    if (entryRef) entryRef.current = me;
    stack.push(me);
    const state = { ...(window.history.state ?? {}), sheetDepth: stack.length };
    // A sheet closed in the same step (one sheet swapped for another) gives its entry to this one.
    if (pendingBack > 0) {
      pendingBack--;
      window.history.replaceState(state, "");
    } else if (expectBack === 0 && depthOf(window.history.state) === stack.length) {
      // Already on this sheet's own entry: Forward came back to it, or the page was reloaded with it open.
    } else {
      window.history.pushState(state, "");
    }
    return () => {
      const i = stack.indexOf(me);
      if (i >= 0) stack.splice(i, 1);
      if (!me.fromHistory) queueBack();
    };
  }, [active, close, busy, entryRef]);
}

/** While `active`, the browser's back button calls `onClose` instead of leaving the page (mobile Phase 2: the company sheet). */
export function useBackClose(active: boolean, onClose: () => void, busy?: boolean) {
  const close = useRef(onClose);
  const busyRef = useRef(busy);
  useEffect(() => {
    close.current = onClose;
    busyRef.current = busy;
  }, [onClose, busy]);
  useEntry(active, close, busyRef);
}

/** True while any sheet (or the company sheet) holds a history entry. */
export const sheetsOpen = () => stack.length > 0;

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

export function Sheet({
  onClose,
  children,
  footer,
  label,
  labelledBy,
  busy,
  full,
  size,
  className,
}: {
  onClose: () => void;
  children: React.ReactNode;
  /** Sticky footer (Apply, Save). */
  footer?: React.ReactNode;
  label?: string;
  labelledBy?: string;
  /** While true, back, Esc and the backdrop don't close it. */
  busy?: boolean;
  /** Open at full height on a phone. */
  full?: boolean;
  /** Panel width on medium and expanded screens: "" 560px, wide 760px, full 1000px. */
  size?: "" | "wide" | "full";
  className?: string;
}) {
  const { layout } = useLayout();
  const bottom = layout === "compact" || layout === "desk"; // desk only if a sheet is opened on a resize to desk
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  const busyRef = useRef(busy);
  const entry = useRef<Entry | null>(null);
  const [snap, setSnap] = useState<"half" | "full">(full || size === "full" ? "full" : "half");
  const [drag, setDrag] = useState<number | null>(null);
  const [kb, setKb] = useState(0);
  useEffect(() => {
    close.current = onClose;
    busyRef.current = busy;
  }, [onClose, busy]);

  // History entry: pushed on open, left on close.
  useEntry(true, close, busyRef, entry);

  // Focus: into the sheet on open (unless a field took it with autoFocus), back where it was on close; Tab stays inside.
  useLayoutEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const el = ref.current;
    const t = setTimeout(() => {
      if (el && !el.contains(document.activeElement)) el.focus({ preventScroll: true });
    }, 0);
    return () => {
      clearTimeout(t);
      prev?.focus?.({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== entry.current) return; // only the top sheet
      const el = ref.current;
      if (!el) return;
      if (e.key === "Escape") {
        e.stopPropagation();
        if (!busyRef.current) close.current();
        return;
      }
      if (e.key !== "Tab") return;
      const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((n) => n.offsetParent !== null || n === document.activeElement);
      if (!items.length) {
        e.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === el)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", key, true);
    return () => document.removeEventListener("keydown", key, true);
  }, []);

  // The page behind doesn't scroll while a sheet is open.
  useEffect(() => {
    openSheets++;
    document.documentElement.classList.add("sheet-open");
    return () => {
      openSheets--;
      if (!openSheets) document.documentElement.classList.remove("sheet-open");
    };
  }, []);

  // The on-screen keyboard: keep the sheet (and its footer) above it.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const fit = () => setKb(Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)));
    fit();
    vv.addEventListener("resize", fit);
    vv.addEventListener("scroll", fit);
    return () => {
      vv.removeEventListener("resize", fit);
      vv.removeEventListener("scroll", fit);
    };
  }, []);

  // Drag the handle: up for full height, down for half or to close. A tap toggles the two heights.
  const start = useRef<{ y: number; moved: boolean } | null>(null);
  const dragged = useRef(false);
  const onDown = (e: React.PointerEvent) => {
    if (!bottom) return;
    start.current = { y: e.clientY, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    const s = start.current;
    if (!s) return;
    const dy = e.clientY - s.y;
    if (Math.abs(dy) > 6) s.moved = true;
    if (s.moved) setDrag(dy);
  };
  const onUp = (e: React.PointerEvent) => {
    const s = start.current;
    start.current = null;
    setDrag(null);
    if (!s) return;
    const dy = e.clientY - s.y;
    dragged.current = s.moved;
    if (!s.moved) return;
    if (dy < -40) setSnap("full");
    else if (dy > 80) {
      if (snap === "full" && !full && size !== "full") setSnap("half");
      else if (!busyRef.current) close.current();
    }
  };

  const cls = ["sheet", bottom ? "sheet-bottom" : "sheet-panel", size || "", bottom && snap === "full" ? "is-full" : "", className ?? ""]
    .filter(Boolean)
    .join(" ");
  return createPortal(
    <div className={bottom ? "sheet-root at-bottom" : "sheet-root at-centre"} style={kb ? ({ "--kb": `${kb}px` } as React.CSSProperties) : undefined}>
      <div
        className="sheet-scrim"
        aria-hidden="true"
        onClick={() => {
          if (!busyRef.current) close.current();
        }}
      />
      <div
        ref={ref}
        className={cls}
        role="dialog"
        aria-modal="true"
        aria-label={labelledBy ? undefined : label}
        aria-labelledby={labelledBy}
        tabIndex={-1}
        style={drag !== null ? { transform: `translateY(${Math.max(drag, -40)}px)`, transition: "none" } : undefined}
      >
        {bottom && (
          <button
            type="button"
            className="sheet-grab"
            aria-label={snap === "full" ? "Make smaller" : "Make full height"}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={() => {
              start.current = null;
              setDrag(null);
            }}
            onClick={() => {
              if (dragged.current) {
                dragged.current = false;
                return;
              }
              if (full || size === "full") return;
              setSnap((v) => (v === "full" ? "half" : "full"));
            }}
          >
            <span aria-hidden="true" />
          </button>
        )}
        <div className="sheet-scroll">{children}</div>
        {footer && <div className="sheet-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** On phones and tablets `children` open in a full sheet (Back closes it); on a computer they stay in the page as before. */
export function SheetOnPhone({ onClose, label, className, children }: { onClose: () => void; label: string; className?: string; children: React.ReactNode }) {
  const phone = usePhone();
  if (!phone) return <>{children}</>;
  return (
    <Sheet onClose={onClose} label={label} full className={className}>
      {children}
    </Sheet>
  );
}
