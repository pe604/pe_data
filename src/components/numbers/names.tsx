"use client";

// The Numbers tab's names (SPEC §15.20, 2026-12-14): short labels by default, or every name as in the files, picked in
// the page's header and remembered per user on this device. Display only: no stored name changes.

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { nameBook, nameOf, namesFor, nameTitle, type NameBook, type NameMode, type Named, type NamedLine } from "@/lib/domain/numbersLabels";

interface Names {
  mode: NameMode;
  setMode: (m: NameMode) => void;
  book: NameBook;
  /** One label on its own */
  one: (label: string, line?: string | null) => Named;
  /** The labels of one table, legend or list (a clash keeps the full names) */
  many: <K>(items: readonly { key: K; label: string; line?: string | null }[]) => Map<K, Named>;
}

const EMPTY = nameBook([]);
const plain: Names = {
  mode: "files",
  setMode: () => {},
  book: EMPTY,
  one: (label) => ({ shown: label, full: null, aliases: [] }),
  many: (items) => new Map(items.map((it) => [it.key, { shown: it.label, full: null, aliases: [] }])),
};
const Ctx = createContext<Names>(plain);

/** Outside the Numbers page (no provider): every name as it is. */
export const useNames = () => useContext(Ctx);

const keyFor = (userId: string) => `numbers:names:${userId}`;

export function NamesProvider({ userId, lines, revenue, children }: { userId: string; lines: readonly NamedLine[]; revenue: readonly string[]; children: ReactNode }) {
  const [mode, setModeState] = useState<NameMode>("short");
  useEffect(() => {
    try {
      const v = window.localStorage.getItem(keyFor(userId));
      // Read once on mount: the stored pick only exists in the browser.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (v === "files" || v === "short") setModeState(v);
    } catch {
      // Storage blocked: the default stays
    }
  }, [userId]);
  const setMode = useCallback(
    (m: NameMode) => {
      setModeState(m);
      try {
        window.localStorage.setItem(keyFor(userId), m);
      } catch {
        // Storage blocked: the pick lasts this visit
      }
    },
    [userId],
  );
  const revKey = revenue.join("|");
  const book = useMemo(() => nameBook(lines, new Set(revKey ? revKey.split("|") : [])), [lines, revKey]);
  const value = useMemo<Names>(
    () => ({
      mode,
      setMode,
      book,
      one: (label, line) => nameOf(label, book, mode, line),
      many: (items) => namesFor(items, book, mode),
    }),
    [mode, setMode, book],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** The header switch: "Names: Short | As in files". */
export function NamesSwitch() {
  const { mode, setMode } = useNames();
  return (
    <span className="np-names">
      <span className="muted">Names:</span>
      <span className="seg-switch sm" role="radiogroup" aria-label="Names">
        <button type="button" role="radio" aria-checked={mode === "short"} onClick={() => setMode("short")}>
          Short
        </button>
        <button type="button" role="radio" aria-checked={mode === "files"} onClick={() => setMode("files")}>
          As in files
        </button>
      </span>
    </span>
  );
}

/** A row's hover: its basis note, then the name as in the files. */
export const titleWith = (note: string | undefined | null, n: Named | undefined) => [note, nameTitle(n)].filter(Boolean).join("\n") || undefined;
