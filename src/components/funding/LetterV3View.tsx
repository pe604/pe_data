import { Fragment, type ReactNode } from "react";
import type { EarlierBox, LetterV3, RoundRow, Tile } from "@/lib/domain/fundingV3View";
import { Icon } from "./letterIcons";

// The weekly note and the monthly letter, v3 (SPEC §15.16.3, part C), as a page. Server- and client-safe: no hooks, so
// the HTML preview renders it with renderToStaticMarkup and the Funding tab shows the same page. Nothing sits behind a
// click: every round is in an open table, charts carry their own labels. Classes are lv-*, styled in globals.css.

const money = (u: number) => (u >= 1000 ? `$${(u / 1000).toFixed(2).replace(/0$/, "")}bn` : u >= 100 ? `$${Math.round(u)}M` : `$${Math.round(u * 10) / 10}M`);

/** Prose with [[Company]] markers as links to the company's first source. */
export function Rich({ text, links }: { text: string; links: Record<string, string> }) {
  return (
    <>
      {text
        .split(/(\[\[[^\]]+\]\])/)
        .filter(Boolean)
        .map((p, i) => {
          const m = /^\[\[([^\]]+)\]\]$/.exec(p);
          if (!m) return <Fragment key={i}>{p}</Fragment>;
          const name = m[1] as string;
          const href = links[name];
          return href ? (
            <a key={i} className="lv-co" href={href} target="_blank" rel="noopener noreferrer">
              {name}
            </a>
          ) : (
            <b key={i}>{name}</b>
          );
        })}
    </>
  );
}

const initials = (name: string) =>
  name
    .replace(/[^A-Za-z0-9 ]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("") || "?";

/** The company's logo on white with a 1px border, over its monogram (which shows if the logo fails to load). */
export function Logo({ row, size = 36 }: { row: Pick<RoundRow, "company" | "domain" | "slug">; size?: number }) {
  return (
    <span className="lv-lg" style={{ width: size, height: size, fontSize: Math.round(size / 3.2), ["--c" as string]: `var(--fs-${row.slug})` }}>
      <span className="lv-mono" aria-hidden>
        {initials(row.company)}
      </span>
      {/* A plain img: the logo comes from Google's favicon service, which next/image would proxy through the app. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {row.domain && <img className="lv-logo" src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(row.domain)}&sz=128`} alt={`${row.company} logo`} loading="lazy" referrerPolicy="no-referrer" />}
    </span>
  );
}

function SectorChip({ icon, slug, size = 28, title }: { icon: string; slug: string; size?: number; title?: string }) {
  return (
    <span className="lv-si" title={title} style={{ width: size, height: size, ["--c" as string]: `var(--fs-${slug})` }}>
      <Icon name={icon} size={Math.round(size * 0.57)} />
    </span>
  );
}

function Tiles({ tiles, us }: { tiles: Tile[]; us?: boolean }) {
  return (
    <div className={`lv-kpis${us ? " lv-us" : ""}`} style={{ ["--n" as string]: tiles.length }}>
      {tiles.map((t, i) => (
        <div className="lv-kpi" key={i}>
          <span className="lv-kic">
            <Icon name={t.icon} size={20} />
          </span>
          <div>
            <small>{t.label}</small>
            <b>{t.value}</b>
            <span>{t.note}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

function Earlier({ box, links, title }: { box: EarlierBox; links: Record<string, string>; title: string }) {
  return (
    <aside className="lv-earlier">
      <p className="lv-eh">
        <Icon name={title === "In India so far" ? "globe" : "history"} size={15} /> {title}
      </p>
      <ul>
        {box.cards.map((c) => (
          <li key={c.id}>
            <Logo row={c} size={32} />
            <div>
              <span className="lv-d">{c.when}</span>
              <b>{c.url ? <a className="lv-co" href={c.url} target="_blank" rel="noopener noreferrer">{c.company}</a> : c.company}</b>
              <span className="lv-muted">{c.whatHappened}</span>
            </div>
          </li>
        ))}
      </ul>
      {box.note && (
        <p className="lv-en">
          <Rich text={box.note} links={links} />
        </p>
      )}
    </aside>
  );
}

function Rounds({ rows, label }: { rows: RoundRow[]; label: string }) {
  return (
    <div className="lv-allr">
      <p className="lv-ar">{label}</p>
      <table className="lv-rounds">
        <thead>
          <tr>
            <th>Company</th>
            <th>Round</th>
            <th className="lv-num">US$</th>
            <th>Lead</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>
                <div className="lv-rc">
                  <Logo row={r} size={32} />
                  <div>
                    {r.url ? (
                      <a className="lv-co" href={r.url} target="_blank" rel="noopener noreferrer">
                        {r.company}
                      </a>
                    ) : (
                      <b>{r.company}</b>
                    )}
                    {r.kind === "ACQUISITION" && (
                      <span className="lv-kind">
                        <Icon name="handshake" size={14} /> acquisition
                      </span>
                    )}
                    {r.kind === "DEBT" && (
                      <span className="lv-kind">
                        <Icon name="banknote" size={14} /> debt
                      </span>
                    )}
                    {r.flag && <span className="lv-flag">{r.flag}</span>}
                    {r.what && <div className="lv-what">{r.what}</div>}
                  </div>
                </div>
              </td>
              <td>{r.round}</td>
              <td className="lv-num">{r.amount}</td>
              <td>{r.lead}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Bars({ bars, us, caption }: { bars: LetterV3["bars"]; us?: boolean; caption: string }) {
  const max = Math.max(1, ...bars.map((b) => b.amount));
  return (
    <table className="lv-bars">
      <caption>{caption}</caption>
      <thead>
        <tr>
          <th scope="col">Sector</th>
          <th scope="col">Rounds</th>
          <th scope="col" className="lv-w">
            Money
          </th>
        </tr>
      </thead>
      <tbody>
        {bars.map((b) => (
          <tr key={b.name}>
            <th scope="row">
              <span className="lv-sl">
                <SectorChip icon={b.icon} slug={b.slug} title={b.name} />
                {b.name}
              </span>
            </th>
            <td className="lv-num">{b.count}</td>
            <td className="lv-w">
              <span className={`lv-bar${us ? " us" : ""}`} style={{ width: `${Math.max(0.6, (b.amount / max) * 100)}%` }} />
              <span className="lv-v">
                {money(b.amount)}
                <span className="lv-muted"> {b.share > 0 && b.share < 1 ? "<1" : Math.round(b.share)}%</span>
              </span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Bars by period, this one in the India colour, the 4-period average dashed, each bar labelled. */
function Trend({ d }: { d: LetterV3 }) {
  const W = 760,
    H = 210,
    B = 40,
    T = 26;
  const n = d.trend.length || 1;
  const max = Math.max(1, ...d.trend.map((t) => t.total)) * 1.12;
  const bw = W / n;
  const y = (v: number) => H - B - ((H - B - T) * v) / max;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="lv-svg" role="img" aria-label={d.trendLabel}>
      {d.trend.map((t, i) => {
        const x = i * bw + bw * 0.18,
          w = bw * 0.64;
        return (
          <g key={i}>
            <rect x={x} y={y(t.total)} width={w} height={Math.max(0, H - B - y(t.total))} rx={4} className={t.current ? "lv-bar-now" : "lv-bar-old"} />
            <text x={x + w / 2} y={y(t.total) - 6} textAnchor="middle" className={`lv-ax${t.current ? " lv-strong" : ""}`}>
              {money(t.total)}
            </text>
            <text x={x + w / 2} y={H - B + 16} textAnchor="middle" className="lv-ax">
              {t.label}
            </text>
            <text x={x + w / 2} y={H - B + 30} textAnchor="middle" className="lv-ax lv-small">
              {t.count} rounds
            </text>
          </g>
        );
      })}
      {d.avg4 != null && <line x1={0} x2={W} y1={y(d.avg4)} y2={y(d.avg4)} className="lv-avg" />}
    </svg>
  );
}

/** India round sizes on a log scale: the median labelled, the three largest named. */
function Dots({ d }: { d: LetterV3 }) {
  const W = 760,
    H = 170,
    L = 64,
    cy = 100;
  const lo = Math.log10(0.5),
    hi = Math.log10(Math.max(150, ...d.dots.map((x) => x.amount * 1.2)));
  const x = (v: number) => L + ((W - L - 20) * (Math.log10(Math.max(0.5, v)) - lo)) / (hi - lo);
  const sorted = [...d.dots].sort((a, b) => a.amount - b.amount);
  const used: Record<number, number> = {};
  const top3 = [...d.dots].sort((a, b) => b.amount - a.amount).slice(0, 3);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="lv-svg" role="img" aria-label={d.dotsTitle}>
      {[1, 10, 100, 1000]
        .filter((v) => Math.log10(v) <= hi)
        .map((v) => (
          <g key={v}>
            <line x1={x(v)} x2={x(v)} y1={10} y2={H - 26} className="lv-grid" />
            <text x={x(v)} y={H - 8} textAnchor="middle" className="lv-ax">
              {v >= 1000 ? "$1bn" : `$${v}M`}
            </text>
          </g>
        ))}
      <text x={0} y={cy + 4} className="lv-lab">
        India
      </text>
      {sorted.map((p, i) => {
        const px = x(p.amount);
        const bin = Math.round(px / 9);
        const k = (used[bin] = (used[bin] ?? 0) + 1);
        const off = (k % 2 ? 1 : -1) * (Math.floor(k / 2) % 4) * 8;
        return <circle key={i} cx={px} cy={cy + off} r={5} className="lv-dot" />;
      })}
      {d.median != null && (
        <>
          <line x1={x(d.median)} x2={x(d.median)} y1={cy - 24} y2={cy + 24} className="lv-med" />
          <text x={x(d.median)} y={cy + 40} textAnchor="middle" className="lv-ax">
            median {money(d.median)}
          </text>
        </>
      )}
      {top3.map((p, i) => {
        const px = x(p.amount),
          ly = cy - 30 - i * 20;
        return (
          <g key={p.company}>
            <line x1={px} x2={px} y1={cy - 8} y2={ly + 4} className="lv-lead" />
            <line x1={px} x2={px - 10} y1={ly + 4} y2={ly + 4} className="lv-lead" />
            <text x={px - 14} y={ly + 8} textAnchor="end" className="lv-ax">
              {p.company}, {money(p.amount)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/** A 6-month line (monthly letter only). India and the US are never on one chart. */
function Line6({ points, us, title }: { points: { label: string; total: number }[]; us?: boolean; title: string }) {
  const W = 760,
    H = 170,
    B = 30,
    T = 24,
    L = 20;
  const max = Math.max(1, ...points.map((p) => p.total)) * 1.15;
  const x = (i: number) => L + ((W - 2 * L) * i) / Math.max(1, points.length - 1);
  const y = (v: number) => H - B - ((H - B - T) * v) / max;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="lv-svg" role="img" aria-label={title}>
      <polyline points={points.map((p, i) => `${x(i)},${y(p.total)}`).join(" ")} className={`lv-line${us ? " us" : ""}`} />
      {points.map((p, i) => (
        <g key={i}>
          {us ? <rect x={x(i) - 5} y={y(p.total) - 5} width={10} height={10} transform={`rotate(45 ${x(i)} ${y(p.total)})`} className="lv-mk us" /> : <circle cx={x(i)} cy={y(p.total)} r={5} className="lv-mk" />}
          <text x={x(i)} y={y(p.total) - 10} textAnchor="middle" className="lv-ax">
            {money(p.total)}
          </text>
          <text x={x(i)} y={H - 8} textAnchor="middle" className="lv-ax">
            {p.label}
          </text>
        </g>
      ))}
    </svg>
  );
}

function Spark({ values, slug }: { values: number[]; slug: string }) {
  const max = Math.max(1, ...values);
  return (
    <svg viewBox="0 0 90 28" className="lv-spark" role="img" aria-label="Last 3 months" style={{ ["--c" as string]: `var(--fs-${slug})` }}>
      {values.map((v, i) => (
        <rect key={i} x={i * 30 + 4} y={26 - (22 * v) / max} width={22} height={(22 * v) / max} rx={2} />
      ))}
    </svg>
  );
}

function RoundCard({ row, children, small }: { row: RoundRow; children: ReactNode; small?: boolean }) {
  return (
    <article className={`lv-rk${small ? " sm" : ""}`} style={{ ["--c" as string]: `var(--fs-${row.slug})` }}>
      <div className="lv-rkh">
        <Logo row={row} size={small ? 36 : 44} />
        <span className="lv-amt">{row.amount === "undisclosed" ? "Undisclosed" : row.amount}</span>
      </div>
      {children}
    </article>
  );
}

/** The whole note or letter. `tab` leaves out the masthead (the tab has its own head). */
export function LetterV3View({ d, tab }: { d: LetterV3; tab?: boolean }) {
  const L = d.links;
  const week = d.kind === "WEEK";
  const lesson1 = d.us?.lessons[0];
  return (
    <div className="lv">
      {!tab && (
        <header className="lv-mast">
          <b>Niveshaay PE Desk</b>
          <span>Funding</span>
        </header>
      )}
      <section className="lv-page lv-p1">
        <div className="lv-hero">
          <p className="lv-eye">
            {week ? "Weekly funding note" : "Monthly funding letter"}, {d.label}
          </p>
          <h1>
            <Rich text={d.headline} links={L} />
          </h1>
          <p className="lv-stand">
            <Rich text={d.standfirst} links={L} />
          </p>
          <Tiles tiles={d.tiles} />
        </div>
        <div className={d.forUs.length ? "lv-two" : ""}>
          <div className="lv-lead">
            <p className="lv-eye">The argument</p>
            {d.argument.map((p, i) => (
              <p key={i}>
                <Rich text={p} links={L} />
              </p>
            ))}
          </div>
          {d.forUs.length > 0 && (
            <div>
              <p className="lv-eye">For us: three actions</p>
              <ol className="lv-boxes">
                {d.forUs.map((f) => (
                  <li key={f.label}>
                    <b>{f.label}.</b> <Rich text={f.text} links={L} />
                  </li>
                ))}
              </ol>
            </div>
          )}
        </div>
        {d.picks.length > 0 && (
          <>
            <p className="lv-eye lv-gap">
              <Icon name="eye" size={14} /> Rounds to know
            </p>
            <div className="lv-rtk five">
              {d.picks.map((p) => (
                <RoundCard key={p.row.id} row={p.row} small>
                  <h4>{p.row.url ? <a className="lv-co" href={p.row.url} target="_blank" rel="noopener noreferrer">{p.row.company}</a> : p.row.company}</h4>
                  <p className="lv-rka">
                    {p.row.round}
                    {p.row.lead ? `, led by ${p.row.lead}` : ""}
                  </p>
                  <p className="lv-price">{p.price}</p>
                  <p className={`lv-last${p.previous.source === "none" ? " lv-muted" : ""}`}>
                    <b>Last round</b> {p.previous.text}
                  </p>
                  <p className="lv-rkw">
                    <Rich text={p.why} links={L} />
                  </p>
                </RoundCard>
              ))}
            </div>
          </>
        )}
        {(d.passed.length > 0 || d.pipeline.length > 0) && (
          <div className="lv-passed">
            {d.passed.length > 0 && <p className="lv-eye">Companies we passed on that raised this {week ? "week" : "month"}</p>}
            <div className="lv-pgrid">
              {d.passed.map((p) => (
                <div className="lv-pp" key={p.row.id}>
                  <Logo row={p.row} size={30} />
                  <div>
                    <b>{p.row.company}</b> raised {p.row.amount === "undisclosed" ? "an undisclosed amount" : p.row.amount} ({p.row.round}
                    {p.row.lead ? `, led by ${p.row.lead}` : ""}). <span className="lv-why">{p.line}</span>
                  </div>
                </div>
              ))}
            </div>
            {d.pipeline.length > 0 && (
              <>
                <p className="lv-eye">Pipeline companies that raised</p>
                <div className="lv-pgrid">
                  {d.pipeline.map((p) => (
                    <div className="lv-pp" key={p.row.id}>
                      <Logo row={p.row} size={30} />
                      <div>
                        <b>{p.row.company}</b> raised {p.row.amount === "undisclosed" ? "an undisclosed amount" : p.row.amount} ({p.row.round}). <span className="lv-why">{p.line}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
        <div className={lesson1 ? "lv-two-one" : ""}>
          {d.signals.length > 0 && (
            <div className="lv-panel">
              <p className="lv-eye">Signals in the rounds</p>
              <ul className="lv-sig">
                {d.signals.map((s, i) => (
                  <li key={i}>
                    <span className="lv-tag">{s.tag}</span>
                    <span>
                      <Rich text={s.text} links={L} />
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {lesson1 && d.us && (
            <div className="lv-panel lv-uspanel">
              <p className="lv-eye lv-usc">From the US, for India</p>
              <p>
                <b>
                  <Rich text={lesson1.name} links={L} />
                </b>{" "}
                <Rich text={lesson1.forIndia} links={L} />
              </p>
              <p className="lv-note">
                US equity {d.us.tiles[0]?.value} across {d.us.tiles[0]?.note.split(" ")[0]} rounds; {d.us.lessons.length} lessons in appendix C.
              </p>
            </div>
          )}
        </div>
        <p className="lv-apx">{d.appendix}</p>
      </section>

      <section className="lv-page lv-break">
        <p className="lv-eye">Appendix A</p>
        <h2>The {week ? "week" : "month"} in numbers</h2>
        {d.cheques.length > 0 && (
          <div className="lv-panel">
            <p className="lv-eye">Who wrote cheques</p>
            <ul className="lv-who">
              {d.cheques.map((c) => (
                <li key={c.name}>
                  <b>{c.name}</b>
                  <span>
                    {c.detail}{" "}
                    {c.companies.map((x, i) => (
                      <Fragment key={x.name}>
                        {i > 0 && ", "}
                        {x.url ? (
                          <a className="lv-co" href={x.url} target="_blank" rel="noopener noreferrer">
                            {x.name}
                          </a>
                        ) : (
                          x.name
                        )}
                      </Fragment>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {d.trend.length > 1 && (
          <div className="lv-chart">
            <h4>{d.trendLabel}</h4>
            <p className="lv-what">
              {d.trend.length} {week ? "weeks" : "months"} on record. Dashed line: average of the 4 {week ? "weeks" : "months"} before this one{d.avg4 != null ? `, ${money(d.avg4)}` : ""}. This {week ? "week" : "month"} in green.
            </p>
            <Trend d={d} />
            <p className="lv-cap">Smaller rounds are left out so one period can be compared with another. Source: PE Desk deal list.</p>
          </div>
        )}
        {d.indiaTrend6 && (
          <div className="lv-chart">
            <h4>India equity, 6 months</h4>
            <Line6 points={d.indiaTrend6} title="India equity, 6 months" />
          </div>
        )}
        {d.dots.length > 2 && (
          <div className="lv-chart">
            <h4>{d.dotsTitle}</h4>
            <p className="lv-what">Each dot is one India equity round with a disclosed amount, US$ million, log scale</p>
            <Dots d={d} />
          </div>
        )}
        <div className="lv-chart">
          <h4>Where India&apos;s money went</h4>
          <Bars bars={d.bars} caption={`Equity by sector, US$ million, ${d.label.replace(/^Week \d+, /, "")}`} />
          <p className="lv-cap">Equity only; debt and acquisitions excluded.</p>
        </div>
      </section>

      <section className="lv-page lv-break">
        <p className="lv-eye">Appendix B</p>
        <h2>Sector by sector, largest first</h2>
        <p className="lv-h2sub">Earlier rounds appear only where they change how this {week ? "week" : "month"} reads.</p>
        {d.themes.length > 0 && (
          <div className="lv-panel lv-themes">
            <p className="lv-eye">The bets the money is making</p>
            {d.themes.map((t) => (
              <p key={t.name}>
                <b>{t.name}.</b> <Rich text={t.text} links={L} />
              </p>
            ))}
          </div>
        )}
        {d.sectors.map((s) => (
          <section className="lv-sector" key={s.name}>
            <div className="lv-sh">
              <SectorChip icon={s.icon} slug={s.slug} size={38} title={s.name} />
              <div>
                <p className="lv-eye lv-grey">{s.name}</p>
                <h3>
                  <Rich text={s.headline} links={L} />
                </h3>
                <div className="lv-pills">
                  {s.pills.map((p) => (
                    <span key={p}>{p}</span>
                  ))}
                  {s.spark && <Spark values={s.spark} slug={s.slug} />}
                </div>
              </div>
            </div>
            {s.text && (
              <p>
                <Rich text={s.text} links={L} />
              </p>
            )}
            {s.earlier && <Earlier box={s.earlier} links={L} title="Earlier in this space" />}
            {s.tagNote && <p className="lv-fix"><Rich text={s.tagNote} links={L} /></p>}
            <Rounds rows={s.rounds} label={s.tableLabel} />
          </section>
        ))}
        {d.everythingElse && (
          <section className="lv-sector">
            <div className="lv-sh">
              <SectorChip icon="shapes" slug="oth" size={38} />
              <div>
                <p className="lv-eye lv-grey">{d.everythingElse.names.join(", ")}</p>
                <h3>Everything else</h3>
                <div className="lv-pills">
                  <span>{d.everythingElse.amount}</span>
                  <span>
                    {d.everythingElse.count} round{d.everythingElse.count === 1 ? "" : "s"}
                  </span>
                </div>
              </div>
            </div>
            <Rounds rows={d.everythingElse.rounds} label={`All ${d.everythingElse.rounds.length}`} />
          </section>
        )}
      </section>

      {d.us && (
        <section className="lv-page lv-break lv-uspart">
          <p className="lv-eye lv-usc">Appendix C</p>
          <h2>The US this {week ? "week" : "month"}: lessons for India</h2>
          <Tiles tiles={d.us.tiles} us />
          {d.us.trend && (
            <div className="lv-chart">
              <h4>US equity, 6 months</h4>
              <Line6 points={d.us.trend} us title="US equity, 6 months" />
            </div>
          )}
          <h3 className="lv-sub">Lessons for India, ranked by how much they matter here</h3>
          {d.us.lessons.map((l, i) => (
            <div className={`lv-theme${l.relevance === "GAP" ? " gap" : ""}`} key={i}>
              <h4>
                Lesson {i + 1}. <Rich text={l.name} links={L} />
              </h4>
              <p className="lv-pull">
                {l.relevance === "GAP" ? "Gap in India" : `For India: ${l.relevance === "HIGH" ? "high" : "medium"}`}. <Rich text={l.forIndia} links={L} />
              </p>
              <div className="lv-uco">
                {l.companies.map((c) => (
                  <span className="lv-uc" key={c.id}>
                    <Logo row={c} size={28} />
                    <span>
                      <b>{c.url ? <a className="lv-co" href={c.url} target="_blank" rel="noopener noreferrer">{c.company}</a> : c.company}</b>
                      <em>
                        {c.amount} {c.round}
                      </em>
                    </span>
                  </span>
                ))}
              </div>
              <p>
                <Rich text={l.text} links={L} />
              </p>
              {l.echo && <Earlier box={l.echo} links={L} title="In India so far" />}
            </div>
          ))}
          {d.us.mirror && (
            <div className="lv-panel lv-uspanel">
              <p>
                <b>Proven in the US, gap in India.</b> <Rich text={d.us.mirror.gap} links={L} />
              </p>
              <p>
                <b>India already builds this.</b> <Rich text={d.us.mirror.builds} links={L} />
              </p>
            </div>
          )}
          {d.us.picks.length > 0 && (
            <>
              <h3 className="lv-sub">US rounds to know</h3>
              <div className="lv-rtk three">
                {d.us.picks.map((p) => (
                  <RoundCard key={p.row.id} row={p.row}>
                    <p className="lv-rkt">
                      <SectorChip icon={p.row.icon} slug={p.row.slug} size={22} /> {p.sub}
                    </p>
                    <h4>{p.row.url ? <a className="lv-co" href={p.row.url} target="_blank" rel="noopener noreferrer">{p.row.company}</a> : p.row.company}</h4>
                    <p className="lv-rka">
                      {p.row.round}
                      {p.row.lead ? `, led by ${p.row.lead}` : ", lead not named"}
                    </p>
                    <p className="lv-rkw">
                      <Rich text={p.why} links={L} />
                    </p>
                  </RoundCard>
                ))}
              </div>
            </>
          )}
          <div className="lv-chart">
            <h4>Where US money went</h4>
            <Bars bars={d.us.bars} us caption={`Equity by sector, US$ million, ${d.label.replace(/^Week \d+, /, "")}`} />
            <p className="lv-cap">Top 8 sectors. Form D filings excluded.</p>
          </div>
        </section>
      )}

      <section className="lv-page lv-break">
        <p className="lv-eye lv-flagc">Appendix D</p>
        <h2>Held back and checks</h2>
        <p className="lv-h2sub">Rows kept out of every total until a person confirms them.</p>
        <ul className="lv-held">
          {d.held.map((h, i) => (
            <li key={i}>
              <Icon name="triangle-alert" size={18} />
              <div>
                <b>
                  {h.company}, {h.amount} ({h.region}).
                </b>{" "}
                {h.reason}
              </div>
            </li>
          ))}
          {d.checks.map((c, i) => (
            <li key={`c${i}`}>
              <Icon name="triangle-alert" size={18} />
              <div>
                <b>Identical amounts.</b> {c}
              </div>
            </li>
          ))}
          {!d.held.length && !d.checks.length && <li className="lv-ok">Nothing held this {week ? "week" : "month"}.</li>}
        </ul>
        {d.watch.length > 0 && (
          <>
            <p className="lv-eye lv-gap">What to watch</p>
            <ol className="lv-boxes">
              {d.watch.map((w, i) => (
                <li key={i}>
                  <Rich text={w} links={L} />
                </li>
              ))}
            </ol>
          </>
        )}
        <p className="lv-note lv-gap">
          {d.unchecked.length ? `${d.unchecked.length} sentence${d.unchecked.length === 1 ? "" : "s"} failed the figure check and ${d.unchecked.length === 1 ? "was" : "were"} left out. ` : "Every figure was filled in by code from the deal list. "}
          Written by {d.writer} on {d.writtenAt}.{d.shared ? "" : ' Team version. The shareable version drops "For us" and the pipeline references.'}
        </p>
      </section>
    </div>
  );
}
