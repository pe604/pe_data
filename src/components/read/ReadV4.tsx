"use client";

// A schema 4 read (SPEC §17.5, §17.10), the "Cockpit" page: the verdict, a strip of the nine parts with their status,
// a bar that follows the reader, then every part open with its claim, evidence, table and charts. Its colours and type
// are scoped to the read (globals.css, .ck). Every string from a read is rendered as text.
import {
  ArrowUpDown,
  BadgeIndianRupee,
  ChartColumnIncreasing,
  CircleQuestionMark,
  Factory,
  FileSearch,
  Handshake,
  Mic,
  ShieldCheck,
  Target,
  TrendingUp,
  Users,
  type LucideIcon,
} from "lucide-react";
import { fmtDate } from "@/lib/domain/dates";
import {
  BEFORE_SCORECARD,
  BUSINESS_PART_TITLES,
  BUSINESS_TYPE_LABELS,
  CONFIDENCE_LABELS,
  DECIDING_NUMBERS,
  DECK_MARK_LABELS,
  STALE_LABELS,
  VIEW_STAGE_LABELS,
  type DeckMark,
  type ReadVisual,
  type ShownReadV4,
  type StaleReason,
} from "@/lib/domain/read";
import type { CompanyRow } from "@/lib/domain/types";
import { SET_PRIORITY_TO_SEE, StageChip } from "./AiView";
import { DeckTag, FIXED_LINE, Part, Points, ReadBack, ReadTableView, StageWhy, type Refs } from "./parts";
import { ReadVisualCard } from "./Visuals";

type BusinessPart = ShownReadV4["business"][number];

/** A part's icon, and the group whose colour it wears. */
const LOOKS: Record<BusinessPart["part"], { Icon: LucideIcon; group: keyof typeof GROUPS }> = {
  WHAT_IT_DOES: { Icon: Factory, group: "biz" },
  PEOPLE: { Icon: Users, group: "ppl" },
  MARKET: { Icon: TrendingUp, group: "mkt" },
  POSITION: { Icon: ChartColumnIncreasing, group: "mkt" },
  MOAT: { Icon: ShieldCheck, group: "mkt" },
  QUALITY: { Icon: BadgeIndianRupee, group: "eco" },
  INDUSTRY_CALLS: { Icon: Mic, group: "mkt" },
  DEAL_EXIT: { Icon: Handshake, group: "eco" },
  DECK_VS_PUBLIC: { Icon: FileSearch, group: "chk" },
};
const GROUPS = { biz: "Business model", ppl: "People", mkt: "Market and rivals", eco: "Economics", chk: "Check" } as const;

/** The order a reader meets the parts in: the business, its market and rivals, the team, the numbers, the deck check. A
 *  read is stored in its own fixed order (BUSINESS_PARTS); only the page sorts. */
const ORDER: BusinessPart["part"][] = ["WHAT_IT_DOES", "MARKET", "INDUSTRY_CALLS", "POSITION", "MOAT", "PEOPLE", "QUALITY", "DEAL_EXIT", "DECK_VS_PUBLIC"];

const MARK_SIGNS: Record<DeckMark, string> = { OK: "✓", MISMATCH: "✗", MISSING: "?" };
const EFFECT_WORDS: Record<ShownReadV4["questions"][number]["effect"], string> = { HELPS: "Helps", HURTS: "Hurts", MIXED: "Cuts both ways" };

/** A part's status: the deck disagrees with the record, the research has a gap, or it is covered. The first that fits. */
const statusOf = (b: BusinessPart) => (b.items.some((p) => p.mark === "MISMATCH") ? "bad" : b.gap ? "flag" : "ok");
const STATUS = { ok: "Covered", flag: "Gap in research", bad: "Deck disagrees" } as const;
const STATUS_SIGNS = { ok: "✓", flag: "!", bad: "✗" } as const;
const partId = (b: BusinessPart) => `read-${b.part.toLowerCase().replaceAll("_", "-")}`;
const CRUX = "read-crux";

/** Scrolls to a section without touching the address, which holds the dashboard's own state. */
const jump = (id: string) => ({
  href: `#${id}`,
  onClick: (e: React.MouseEvent) => {
    e.preventDefault();
    const to = document.getElementById(id);
    to?.scrollIntoView({ block: "start" });
    to?.focus({ preventScroll: true });
  },
});

export function ReadV4Body({
  r,
  c,
  hidden,
  stale,
  chips,
  themeLine,
  phone,
  principles,
  refs,
}: {
  r: ShownReadV4;
  c: CompanyRow;
  hidden: boolean;
  stale: StaleReason | null;
  chips: React.ReactNode;
  themeLine: React.ReactNode;
  phone: boolean;
  principles: Record<string, string>;
  refs: Refs;
}) {
  const parts = [...r.business].sort((a, b) => ORDER.indexOf(a.part) - ORDER.indexOf(b.part));
  return (
    <div className="ck-body">
      <section aria-label="AI view">
        <header className="ck-top">
          <div>
            <h2 className="ck-name">{c.name}</h2>
            <p className="ck-kind">
              {BUSINESS_TYPE_LABELS[r.type]}, read on {fmtDate(r.readAt)}, {CONFIDENCE_LABELS[r.confidence.level].toLowerCase()}
            </p>
          </div>
          {hidden ? <span className="av-hidden">{SET_PRIORITY_TO_SEE}</span> : <StageChip stage={r.view.stage} />}
        </header>

        <div className="ck-verdict">
          <div className="ck-said">
            <p className="ck-headline">{r.verdict.headline}</p>
            <p>{r.oneLine}</p>
          </div>
          <p className="ck-catch">
            <b>The catch</b> {r.verdict.catch}
          </p>
        </div>

        <div className="ck-about">
          <div className="ck-tags">
            {!hidden && (
              <span>
                {c.priority ? `Team P${c.priority}` : "Team priority not set"}, AI view {VIEW_STAGE_LABELS[r.view.stage]}
              </span>
            )}
            {!hidden && stale && <span className="rd-stale">Out of date: {STALE_LABELS[stale].toLowerCase()}</span>}
            {themeLine}
            {chips}
          </div>
          {!hidden && (
            <p>
              <b>{r.view.reason}</b> {CONFIDENCE_LABELS[r.confidence.level]}: {r.confidence.why}
            </p>
          )}
          <div className="ck-why">
            {!hidden && <StageWhy view={r.view} refs={refs} short />}
            <p>{FIXED_LINE}</p>
          </div>
        </div>
      </section>

      <ul className="ck-strip" aria-label="Parts of the business">
        {parts.map((b) => {
          const { Icon, group } = LOOKS[b.part];
          const s = statusOf(b);
          return (
            <li key={b.part}>
              <a className={`ck-tile ck-${s} g-${group}`} {...jump(partId(b))}>
                <Icon aria-hidden="true" />
                <span>{BUSINESS_PART_TITLES[b.part]}</span>
                <em>{STATUS[s]}</em>
              </a>
            </li>
          );
        })}
      </ul>

      <nav className="ck-bar" aria-label="Jump to a part">
        {parts.map((b) => {
          const { Icon, group } = LOOKS[b.part];
          const s = statusOf(b);
          return (
            <a key={b.part} className={`ck-chip g-${group}`} title={BUSINESS_PART_TITLES[b.part]} aria-label={`${BUSINESS_PART_TITLES[b.part]}: ${STATUS[s].toLowerCase()}`} {...jump(partId(b))}>
              <Icon aria-hidden="true" />
              <i className={`ck-dot ck-${s}`} />
            </a>
          );
        })}
        <a className="ck-chip g-q" title="What decides this deal" aria-label="What decides this deal" {...jump(CRUX)}>
          <Target aria-hidden="true" />
        </a>
      </nav>

      <section aria-label="The business">
        <h3 className="ck-h">The business</h3>
        {parts.map((b) => (
          <BusinessBlock key={b.part} b={b} visuals={r.visuals?.filter((v) => v.part === b.part) ?? []} refs={refs} />
        ))}
      </section>

      <section aria-label="What decides this deal">
        <h3 className="ck-h" id={CRUX} tabIndex={-1}>
          <Target aria-hidden="true" /> What decides this deal
        </h3>
        {r.questions.map((q, i) => (
          <div key={i} className={`ck-q ck-q-${q.effect.toLowerCase()}`}>
            <h4>
              {q.q} <span className={`ck-effect ck-effect-${q.effect.toLowerCase()}`}>{EFFECT_WORDS[q.effect]}</span>
            </h4>
            <Points list={q.found} refs={refs} short />
            {q.table && <ReadTableView t={q.table} label={q.q} />}
            <p className="ck-answer">{q.so}</p>
          </div>
        ))}
      </section>

      {r.alsoWorth.length > 0 && (
        <Part phone={phone} label="Also worth knowing">
          <Points list={r.alsoWorth} refs={refs} short />
        </Part>
      )}

      <section aria-label="What would change our view">
        <h3 className="ck-h">
          <ArrowUpDown aria-hidden="true" /> What would change our view
        </h3>
        <div className="ck-flips">
          <p className="ck-up">
            <b>Moves it up</b> {r.flips.up}
          </p>
          <p className="ck-down">
            <b>Moves it down</b> {r.flips.down}
          </p>
        </div>
      </section>

      <section aria-label="What we couldn't check">
        <h3 className="ck-h">
          <CircleQuestionMark aria-hidden="true" /> What we couldn&apos;t check
        </h3>
        <ul className="rd-points ck-unchecked">
          {r.notChecked.map((q, i) => (
            <li key={i}>{q}</li>
          ))}
        </ul>
      </section>

      <ReadBack r={r} phone={phone} principles={principles} refs={refs} />
    </div>
  );
}

/**
 * A part's items under their sub-heads (2026-12-21), in the order they come; an item with no label joins the one before.
 * Empty when no item has a label, and for the deck check, which keeps its own list.
 */
function subheadsOf(b: BusinessPart): { label: string; items: BusinessPart["items"] }[] {
  if (b.part === "DECK_VS_PUBLIC" || !b.items.some((x) => x.label)) return [];
  const out: { label: string; items: BusinessPart["items"] }[] = [];
  for (const x of b.items) {
    const last = out[out.length - 1];
    if (last && (!x.label || x.label === last.label)) last.items.push(x);
    else out.push({ label: x.label ?? "", items: [x] });
  }
  return out;
}

/** One part of the business, open: what it says, what is missing, what it rests on, its table and its charts. */
function BusinessBlock({ b, visuals, refs }: { b: BusinessPart; visuals: ReadVisual[]; refs: Refs }) {
  const { Icon, group } = LOOKS[b.part];
  const title = BUSINESS_PART_TITLES[b.part];
  const s = statusOf(b);
  const subheads = subheadsOf(b);
  // The numbers' scorecard sits after the deciding numbers and the money flow; every other table follows its sub-heads.
  const early = b.part === "QUALITY" ? subheads.filter((g) => BEFORE_SCORECARD.includes(g.label)) : [];
  const rest = subheads.filter((g) => !early.includes(g));
  const table = b.table && <ReadTableView t={b.table} label={title} />;
  const sub = (g: (typeof subheads)[number], i: number) => (
    <div key={i} className="ck-sub">
      <h5>{g.label}</h5>
      {b.part === "QUALITY" && g.label === DECIDING_NUMBERS ? <NumberCards items={g.items} refs={refs} /> : <Points list={g.items} refs={refs} short />}
      <VisualGroup list={visuals.filter((v) => v.label === g.label)} />
    </div>
  );
  return (
    <section className={`ck-part g-${group}`} aria-labelledby={partId(b)}>
      <header>
        <span className="ck-badge">
          <Icon aria-hidden="true" />
        </span>
        <div>
          <span className="ck-group">{GROUPS[group]}</span>
          <h4 id={partId(b)} tabIndex={-1}>
            {title}
          </h4>
        </div>
        <span className={`ck-status ck-${s}`}>
          <span aria-hidden="true">{STATUS_SIGNS[s]}</span> {STATUS[s]}
        </span>
      </header>
      {b.read && <p className="ck-lead">{b.read}</p>}
      {b.gap && (
        <p className="ck-gap">
          <b>Not found:</b> {b.gap}
        </p>
      )}
      {subheads.length > 0 ? (
        <>
          {early.map(sub)}
          {early.length > 0 && table}
          {rest.map(sub)}
        </>
      ) : (
        b.items.length > 0 && (b.part === "DECK_VS_PUBLIC" ? <DeckChecks items={b.items} refs={refs} /> : <Points list={b.items} refs={refs} short />)
      )}
      {early.length === 0 && table}
      <VisualGroup list={visuals.filter((v) => !subheads.some((g) => g.label === v.label))} />
    </section>
  );
}

/** Flows full width, the rest two to a row on a wide card so a diagram never fills a laptop screen on its own. */
function VisualGroup({ list }: { list: ReadVisual[] }) {
  if (list.length === 0) return null;
  // Flows and money flows take the full width; the other charts sit two to a row.
  const wide = (v: ReadVisual) => v.kind === "FLOW" || v.kind === "MONEYFLOW";
  const flows = list.filter(wide);
  const rest = list.filter((v) => !wide(v));
  return (
    <>
      {flows.map((v, i) => (
        <ReadVisualCard key={`f${i}`} v={v} />
      ))}
      {rest.length > 0 && (
        <div className={rest.length >= 2 ? "ck-vizrow two" : "ck-vizrow"}>
          {rest.map((v, i) => (
            <ReadVisualCard key={`r${i}`} v={v} />
          ))}
        </div>
      )}
    </>
  );
}

/** The numbers that decide the deal, a card each: the item's figure large when it has one, then its text. */
function NumberCards({ items, refs }: { items: BusinessPart["items"]; refs: Refs }) {
  return (
    <ul className="ck-nums">
      {items.map((p, i) => (
        <li key={i}>
          {p.figure && <strong>{p.figure}</strong>}
          <span>
            {p.text} {p.deck ? <DeckTag short /> : null} {refs(p.sources)}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The deck against the record: a checklist, each line marked as matching, not matching or left out of the deck. */
function DeckChecks({ items, refs }: { items: BusinessPart["items"]; refs: Refs }) {
  return (
    <ul className="ck-checks">
      {items.map((p, i) => (
        <li key={i}>
          {p.mark && (
            <span className={`ck-mark ck-mark-${p.mark.toLowerCase()}`} role="img" aria-label={DECK_MARK_LABELS[p.mark]} title={DECK_MARK_LABELS[p.mark]}>
              {MARK_SIGNS[p.mark]}
            </span>
          )}
          <span>
            {p.text} {p.deck ? <DeckTag short /> : null} {refs(p.sources)}
          </span>
        </li>
      ))}
    </ul>
  );
}
