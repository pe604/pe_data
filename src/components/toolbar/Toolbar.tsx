"use client";

import { useEffect, useMemo, useState } from "react";
import { STAGE_LABELS, STAGES } from "@/lib/domain/constants";
import { addDays, fmtDate, todayISO } from "@/lib/domain/dates";
import type { CompanyRow } from "@/lib/domain/types";
import {
  activeFilterCount,
  emptyFilters,
  filtersForTab,
  NO_READ,
  NO_THEME,
  sortsForTab,
  type Filters,
  type SetKey,
  type SortKey,
  type Tab,
  type ViewState,
} from "@/lib/domain/view";
import { IconCaret, IconSearch } from "../ui/icons";
import { Popover } from "../ui/overlay";
import { Sheet } from "../ui/sheet";
import { usePhone } from "../phone/useLayout";
import { applyFilters, pickPeople } from "@/lib/domain/view";

import { useStore } from "../store";
import { companyThemes } from "@/lib/domain/thesis";
import { VIEW_STAGE_LABELS, VIEW_STAGES } from "@/lib/domain/read";

/** PE, Research and Via: picking a person shows all their companies (pickPeople). */
const isPeopleKey = (k: string): k is "pe" | "research" | "via" => k === "pe" || k === "research" || k === "via";

type Props = { rows: CompanyRow[]; view: ViewState; setView: React.Dispatch<React.SetStateAction<ViewState>> };

type FKey = "date" | SetKey;
/** What the date filter means on a tab, where it isn't the date received. */
const DATE_LABEL: Partial<Record<Tab, string>> = { invested: "First invested", ipo: "Listed on" };
const TITLES: Record<FKey, string> = {
  date: "Date received",
  priority: "Priority",
  stage: "Stage",
  sector: "Sector",
  view: "AI view",
  theme: "Theme",
  highlight: "Highlights",
  pe: "Assigned PE",
  research: "Assigned Research",
  via: "Via",
  onedrive: "OneDrive link",
};
const BUTTONS: [FKey, string][] = [
  ["date", "Date"],
  ["priority", "Priority"],
  ["stage", "Stage"],
  ["sector", "Sector"],
  ["view", "AI view"],
  ["theme", "Theme"],
  ["highlight", "Highlights"],
  ["pe", "PE"],
  ["research", "Research"],
  ["via", "Via"],
  ["onedrive", "OneDrive"],
];

export function Toolbar({ rows, view, setView }: Props) {
  const { themes } = useStore();
  const [open, setOpen] = useState<{ k: FKey; el: HTMLElement } | null>(null);
  const [q, setQ] = useState(view.f.q);
  const f = view.f;
  const setF = (patch: Partial<Filters>) => setView((v) => ({ ...v, f: { ...v.f, ...patch } }));

  // Debounced search.
  useEffect(() => {
    const t = setTimeout(() => setView((v) => (v.f.q === q ? v : { ...v, f: { ...v.f, q } })), 120);
    return () => clearTimeout(t);
  }, [q, setView]);
  // Follow external changes to the query (e.g. Clear all) without an effect.
  const [prevQ, setPrevQ] = useState(f.q);
  if (f.q !== prevQ) {
    setPrevQ(f.q);
    if (f.q !== q) setQ(f.q);
  }

  const options = useMemo(() => {
    const collect = (k: "pe" | "research" | "via") => {
      const set = new Set<string>();
      rows.forEach((c) => c[k].forEach((n) => set.add(n)));
      f[k].forEach((x) => set.add(x));
      return [...set].sort((a, b) => a.localeCompare(b)).map((s) => [s, s] as [string, string]);
    };
    const sectors = new Set(rows.map((c) => c.sector).filter((s): s is string => !!s));
    f.sector.forEach((s) => sectors.add(s));
    return {
      priority: [["1", "P1"], ["2", "P2"], ["3", "P3"], ["4", "P4"], ["5", "P5"], ["unset", "Unset"]] as [string, string][],
      stage: STAGES.map((s) => [s, STAGE_LABELS[s]] as [string, string]),
      onedrive: [["linked", "Link saved"], ["missing", "Link missing"]] as [string, string][],
      sector: [...sectors].sort().map((s) => [s, s] as [string, string]),
      // The stages, then "No read" (SPEC §17.10). Plain Medium only while a read still has it. A filter, never a sort.
      view: [...VIEW_STAGES.filter((s) => s !== "MEDIUM" || f.view.includes(s) || rows.some((c) => c.read?.stage === s)).map((s) => [s, VIEW_STAGE_LABELS[s]] as [string, string]), [NO_READ, "No read"] as [string, string]],
      // Theme names in thesis order, then "No theme" (SPEC §17.10)
      highlight: [["H01", "Small qualified vendor"], ["H02", "Priority theme"]] as [string, string][],
      theme: [...companyThemes(themes).map((t) => [t.code, t.name] as [string, string]), [NO_THEME, "No theme"] as [string, string]],
      pe: collect("pe"),
      research: collect("research"),
      via: collect("via"),
    } satisfies Record<SetKey, [string, string][]>;
  }, [rows, f, themes]);

  const count = (k: FKey) => (k === "date" ? (f.from || f.to ? 1 : 0) : f[k].length);
  const any = activeFilterCount(f) > 0;
  const phone = usePhone();

  if (phone)
    return (
      <PhoneToolbar
        rows={rows}
        view={view}
        setView={setView}
        q={q}
        setQ={setQ}
        options={options}
        setF={setF}
      />
    );

  return (
    <div className="toolbar">
      <div className="search">
        <IconSearch />
        <input type="search" placeholder={view.tab === "invested" || view.tab === "ipo" ? "Search companies and updates" : "Search companies and comments"} aria-label="Search" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {BUTTONS.filter(([k]) => k === "date" || filtersForTab(view.tab).includes(k)).map(([k, label]) => {
        const n = count(k);
        return (
          <button
            key={k}
            className={"fbtn" + (n ? " on" : "")}
            type="button"
            aria-expanded={open?.k === k}
            onClick={(e) => {
              const el = e.currentTarget;
              setOpen((o) => (o?.k === k ? null : { k, el }));
            }}
          >
            {label}
            {n > 0 && <span className="ct">{n}</span>}
            <IconCaret />
          </button>
        );
      })}
      {any && (
        <button
          className="linkbtn"
          type="button"
          onClick={() => {
            setQ("");
            setOpen(null);
            setView((v) => ({ ...v, f: emptyFilters() }));
          }}
        >
          Clear all
        </button>
      )}
      <span className="tb-spacer" />
      <label className="sortwrap">
        Sort
        <select
          className="sel"
          aria-label="Sort"
          value={view.sort}
          onChange={(e) => setView((v) => ({ ...v, sort: e.target.value as SortKey }))}
        >
          {sortsForTab(view.tab).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
      </label>

      {open && (
        <Popover anchor={open.el} onClose={() => setOpen(null)} width={open.k === "date" ? 300 : 260} label={TITLES[open.k]}>
          <h4>{(open.k === "date" && DATE_LABEL[view.tab]) || TITLES[open.k]}</h4>
          {open.k === "date" ? (
            <>
              <div className="grid2">
                <label className="field" style={{ margin: 0 }}>
                  <span>From</span>
                  <input className="inp" type="date" value={f.from} onChange={(e) => setF({ from: e.target.value })} />
                </label>
                <label className="field" style={{ margin: 0 }}>
                  <span>To</span>
                  <input className="inp" type="date" value={f.to} onChange={(e) => setF({ to: e.target.value })} />
                </label>
              </div>
              <div className="presets">
                {[7, 30, 90].map((d) => (
                  <button key={d} type="button" onClick={() => setF({ from: addDays(todayISO(), -d), to: "" })}>
                    Last {d} days
                  </button>
                ))}
              </div>
              <div className="foot">
                <button className="btn-ghost sm" type="button" onClick={() => setF({ from: "", to: "" })}>
                  Clear
                </button>
              </div>
            </>
          ) : (
            <CheckList
              options={options[open.k]}
              selected={f[open.k]}
              onChange={(sel) => setF(isPeopleKey(open.k) ? pickPeople(f, open.k, sel) : ({ [open.k]: sel } as Partial<Filters>))}
            />
          )}
        </Popover>
      )}
    </div>
  );
}

function CheckList({
  options,
  selected,
  onChange,
}: {
  options: [string, string][];
  selected: string[];
  onChange: (v: string[]) => void;
}) {
  if (!options.length)
    return (
      <p className="muted" style={{ margin: "4px 0", fontSize: 13 }}>
        Nothing to filter by yet.
      </p>
    );
  return (
    <>
      {options.map(([v, l]) => (
        <label className="ck" key={v}>
          <input
            type="checkbox"
            checked={selected.includes(v)}
            onChange={(e) => onChange(e.target.checked ? [...selected, v] : selected.filter((x) => x !== v))}
          />
          {l}
        </label>
      ))}
      <div className="foot">
        <button className="btn-ghost sm" type="button" onClick={() => onChange([])}>
          Clear
        </button>
      </div>
    </>
  );
}

// ─── Phones (mobile Phase 1) ────────────────────────────────────────────────

/** The filter sheet's sections, in this order (AI view sits with Highlights). */
const PHONE_ORDER: FKey[] = ["priority", "stage", "sector", "theme", "highlight", "view", "pe", "research", "via", "onedrive", "date"];

function PhoneToolbar({
  rows,
  view,
  setView,
  q,
  setQ,
  options,
  setF,
}: {
  rows: CompanyRow[];
  view: ViewState;
  setView: Props["setView"];
  q: string;
  setQ: (v: string) => void;
  options: Record<SetKey, [string, string][]>;
  setF: (patch: Partial<Filters>) => void;
}) {
  const [sheet, setSheet] = useState<"filters" | "sort" | null>(null);
  const f = view.f;
  const shown = (k: FKey) => k === "date" || filtersForTab(view.tab).includes(k);
  const keys = PHONE_ORDER.filter(shown);
  const n = activeFilterCount(f) - (f.q ? 1 : 0);
  const sorts = sortsForTab(view.tab);
  const sortLabel = sorts.find(([k]) => k === view.sort)?.[1] ?? "Sort";
  const matching = useMemo(() => applyFilters(rows, f, null, view.tab).length, [rows, f, view.tab]);
  const noun = view.tab === "pipeline" ? (matching === 1 ? "deal" : "deals") : matching === 1 ? "company" : "companies";
  const label = (k: SetKey, v: string) => options[k].find(([x]) => x === v)?.[1] ?? v;
  const dateLabel = DATE_LABEL[view.tab] ?? "Date";

  // Active filters as removable chips under the search.
  const chips: { key: string; text: string; remove: () => void }[] = [];
  if (f.from || f.to) chips.push({ key: "date", text: f.from && f.to ? `${dateLabel}: ${fmtDate(f.from)} to ${fmtDate(f.to)}` : f.from ? `${dateLabel}: from ${fmtDate(f.from)}` : `${dateLabel}: to ${fmtDate(f.to)}`, remove: () => setF({ from: "", to: "" }) });
  for (const k of keys)
    if (k !== "date") for (const v of f[k]) chips.push({ key: `${k}:${v}`, text: label(k, v), remove: () => setF({ [k]: f[k].filter((x) => x !== v) } as Partial<Filters>) });

  return (
    <div className="toolbar ptool">
      <div className="search">
        <IconSearch />
        <input type="search" placeholder={view.tab === "invested" || view.tab === "ipo" ? "Search companies and updates" : "Search companies and comments"} aria-label="Search" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="ptool-row">
        <button className={"fbtn" + (n ? " on" : "")} type="button" aria-haspopup="dialog" onClick={() => setSheet("filters")}>
          Filters
          {n > 0 && <span className="ct">{n}</span>}
        </button>
        <button className="fbtn ptool-sort" type="button" aria-haspopup="dialog" aria-label={`Sort: ${sortLabel}`} onClick={() => setSheet("sort")}>
          <span className="ptool-sort-l">{sortLabel}</span>
          <IconCaret />
        </button>
      </div>
      {chips.length > 0 && (
        <ul className="fchips" aria-label="Active filters">
          {chips.map((c) => (
            <li key={c.key}>
              <button type="button" className="fchip" aria-label={`Remove filter ${c.text}`} onClick={c.remove}>
                <span>{c.text}</span>
                <span aria-hidden="true">×</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {sheet === "filters" && (
        <Sheet
          onClose={() => setSheet(null)}
          label="Filters"
          full
          footer={
            <>
              <button
                className="btn"
                type="button"
                onClick={() => setView((v) => ({ ...v, f: { ...emptyFilters(), q: v.f.q, fund: v.f.fund, toConfirm: v.f.toConfirm } }))}
              >
                Clear
              </button>
              <button className="btn primary" type="button" onClick={() => setSheet(null)}>
                Show {matching} {noun}
              </button>
            </>
          }
        >
          <div className="fsheet">
            <h2 className="fsheet-h">Filters</h2>
            {keys.map((k) => {
              const c = k === "date" ? (f.from || f.to ? 1 : 0) : f[k].length;
              return (
                <details key={k} className="fsec" open={c > 0 || undefined}>
                  <summary>
                    <span>{k === "date" ? (DATE_LABEL[view.tab] ?? "Date received") : TITLES[k]}</span>
                    {c > 0 && <span className="ct">{c}</span>}
                  </summary>
                  <div className="fsec-body pop sheet-pop">
                    {k === "date" ? (
                      <>
                        <div className="grid2">
                          <label className="field" style={{ margin: 0 }}>
                            <span>From</span>
                            <input className="inp" type="date" value={f.from} onChange={(e) => setF({ from: e.target.value })} />
                          </label>
                          <label className="field" style={{ margin: 0 }}>
                            <span>To</span>
                            <input className="inp" type="date" value={f.to} onChange={(e) => setF({ to: e.target.value })} />
                          </label>
                        </div>
                        <div className="presets">
                          {[7, 30, 90].map((d) => (
                            <button key={d} type="button" onClick={() => setF({ from: addDays(todayISO(), -d), to: "" })}>
                              Last {d} days
                            </button>
                          ))}
                        </div>
                      </>
                    ) : (
                      <CheckList options={options[k]} selected={f[k]} onChange={(sel) => setF(isPeopleKey(k) ? pickPeople(f, k, sel) : ({ [k]: sel } as Partial<Filters>))} />
                    )}
                  </div>
                </details>
              );
            })}
          </div>
        </Sheet>
      )}
      {sheet === "sort" && (
        <Sheet onClose={() => setSheet(null)} label="Sort">
          <ul className="menu-list" role="list">
            {sorts.map(([k, l]) => (
              <li key={k}>
                <button
                  type="button"
                  aria-pressed={view.sort === k}
                  onClick={() => {
                    setView((v) => ({ ...v, sort: k as SortKey }));
                    setSheet(null);
                  }}
                >
                  <span>{l}</span>
                  {view.sort === k && <span className="menu-n">✓</span>}
                </button>
              </li>
            ))}
          </ul>
        </Sheet>
      )}
    </div>
  );
}
