// A made-up analyst read (SPEC §17.5, schema 2) for the E2E fixtures and the POST /api/reads checks. Made-up companies
// only: real reads are confidential and never used in tests.
export type Stage = "VERY_HIGH" | "HIGH" | "MEDIUM" | "LOW" | "ON_HOLD" | "UNSURE";

/** Reasons that satisfy the stage checks of §17.7 for each stage. */
function reasonsFor(stage: Stage) {
  const thesis = { kind: "THESIS", text: "Named approvals: proof over claims.", sources: ["s3"], deck: false };
  const clock = { kind: "CLOCK", text: "The utility's next tender closes in March.", sources: ["s3"], deck: false };
  const blocker = { kind: "BLOCKER", text: "The round may already be closed.", sources: ["s4"], deck: false };
  if (stage === "VERY_HIGH") return [thesis, clock];
  if (stage === "HIGH") return [thesis];
  if (stage === "ON_HOLD") return [blocker];
  return [] as (typeof thesis)[];
}

export function madeUpRead(company: string, o: { stage?: Stage; reason?: string; theme?: string | null; readAt?: string } = {}) {
  const stage = o.stage ?? "HIGH";
  return {
    schema: 2,
    company,
    readAt: o.readAt ?? new Date().toISOString().slice(0, 10),
    thesisLabel: "1.0",
    author: "Test reader",
    deckFile: "made-up-deck.pdf",
    oneLine: "Makes smart meter enclosures for state utilities.",
    type: "INDUSTRIAL",
    view: {
      stage,
      reason: o.reason ?? "One of three approved vendors, with a tender coming up.",
      why: "Named approvals put it among few qualified makers; thin public numbers hold it back.",
      reasons: reasonsFor(stage),
    },
    confidence: { level: "MEDIUM", why: "Half of the claims have outside sources." },
    factors: [
      { key: "POSITION", finding: "One of three approved vendors in its category.", sources: ["s2", "s3"] },
      { key: "MOAT", finding: "Utility approvals take about two years.", sources: ["s1"] },
      { key: "MARKET", finding: "A large meter rollout is under way.", sources: ["s3"] },
      { key: "NUMBERS", finding: "Filings lag the plan by a year.", sources: [] as string[] },
      { key: "THESIS", finding: "Named approvals: proof over claims.", sources: [] as string[] },
    ],
    research: {
      whoElse: [
        { name: "Example Meters Ltd", what: "Meters and enclosures", scale: "About ₹400 Cr revenue", sources: ["s2"] },
        { name: "Sample Enclosures", what: "Enclosures only", scale: "Small", sources: [] as string[] },
      ],
      howHard: [{ text: "Approvals take about two years per utility.", sources: ["s3"], deck: false }],
      rank: [{ text: "Third by volume among approved vendors.", sources: [] as string[], deck: true }],
      market: [{ text: "About 250 million meters are planned nationally.", sources: ["s3"], deck: false }],
      record: [{ text: "Credit rating reaffirmed in 2026.", sources: ["s4"], deck: false }],
    },
    deckVsPublic: [
      { claim: "Approved by two state utilities", found: "Listed on one utility's vendor page", status: "PARTLY", sources: ["s3"] },
      { claim: "Largest in the region", found: "A rival reports higher volumes", status: "CONTRADICTED", sources: ["s2"] },
    ],
    thesis: [
      { code: "PR01", side: "FOR", note: "The approvals are named and dated." },
      { code: "PR02", side: "OPEN", note: "Margins depend on one input." },
    ],
    theme: { code: o.theme === undefined ? "T01" : o.theme, note: "Grid equipment." },
    highlights: [{ code: "H01", state: "SUPPORTED", note: "Approved vendor with small revenue." }],
    flags: [{ label: "Close to listing", value: "Not before 2028", sources: [] as string[] }],
    openQuestions: ["How long is the order book?"],
    notChecked: ["Filings for the latest year were not yet public."],
    sources: [
      { id: "s1", kind: "SUBJECT", publisher: "The company", title: "About us", url: "https://subject.example/about", date: "2026" },
      { id: "s2", kind: "RIVAL", publisher: "Example Meters Ltd", title: "Annual report", url: "https://rival.example/annual-report", date: "2026-03" },
      { id: "s3", kind: "GOVT", publisher: "A state utility", title: "Approved vendors", url: "https://utility.example/vendors", date: "2026-03-14" },
      { id: "s4", kind: "RATING", publisher: "A rating agency", title: "Rating rationale", url: "https://rating.example/r", date: null },
    ],
  };
}
export type MadeUpRead = ReturnType<typeof madeUpRead>;

/** A made-up read in the earlier format (schema 1, scored), as stored before 2026-11-28. Shown without its scores. */
export function madeUpReadV1(company: string) {
  const r = madeUpRead(company);
  return {
    schema: 1,
    company,
    readAt: r.readAt,
    thesisLabel: r.thesisLabel,
    author: r.author,
    deckFile: r.deckFile,
    oneLine: "An earlier read of the same company.",
    overall: { score: 7, why: "Strong position, held back by thin public numbers.", confidence: "MEDIUM", confidenceWhy: "Half of the claims have outside sources." },
    scores: [
      { key: "POSITION", score: 7.5, why: "Earlier finding on position.", sources: ["s2"] },
      { key: "MOAT", score: 6, why: "Earlier finding on the moat.", sources: ["s1"] },
      { key: "MARKET", score: 8, why: "Earlier finding on the market.", sources: ["s3"] },
      { key: "NUMBERS", score: 5, why: "Earlier finding on the numbers.", sources: [] as string[] },
      { key: "THESIS", score: 8.5, why: "Earlier finding on the thesis.", sources: [] as string[] },
    ],
    research: r.research,
    deckVsPublic: r.deckVsPublic,
    thesis: r.thesis,
    theme: r.theme,
    highlights: r.highlights,
    flags: r.flags,
    openQuestions: r.openQuestions,
    notChecked: r.notChecked,
    sources: r.sources,
  };
}

/** A made-up read in schema 3 (2026-12-15): verdict, the deal's own questions, research by group. */
export function madeUpReadV3(company: string) {
  const r = madeUpRead(company);
  return {
    schema: 3,
    company,
    readAt: r.readAt,
    thesisLabel: r.thesisLabel,
    author: r.author,
    deckFile: r.deckFile,
    oneLine: "One of three approved enclosure makers; the next tender decides the year.",
    type: "PRE_IPO",
    verdict: {
      headline: "One of three approved makers for the state utilities, with approvals that take two years to copy.",
      catch: "Filings lag the plan by a year, so the growth rests on the deck.",
    },
    view: { stage: "HIGH", reason: "Approved vendor with a tender coming up.", why: "Named approvals; thin public numbers hold it back.", reasons: [{ kind: "SPIKE", text: "Named on the utility's vendor list.", sources: ["s3"], deck: false }] },
    confidence: { level: "MEDIUM", why: "Approvals are public; volumes rest on the deck." },
    questions: [
      {
        q: "How hard is it for a rival to get approved?",
        found: [
          { text: "Approvals take about two years per utility.", sources: ["s3"], deck: false },
          { text: "Only three makers are on the vendor list.", sources: ["s3"], deck: false },
        ],
        table: { columns: ["", "Approved utilities", "Years to approve"], rows: [["The company", "2", "2"], ["Example Meters Ltd", "3", "2"]] },
        so: "Hard: the list is short and slow to join.",
        effect: "HELPS",
      },
      {
        q: "Do the filed numbers back the plan?",
        found: [{ text: "Filings lag the plan by a year.", sources: [] as string[], deck: true }],
        so: "Not yet: the plan runs ahead of what is filed.",
        effect: "HURTS",
      },
    ],
    alsoWorth: [{ text: "A rival reports higher volumes than the deck says.", sources: ["s2"], deck: false }],
    flips: { up: "A second utility lists it as approved.", down: "The next tender goes to the other two makers." },
    notChecked: ["Concalls: no listed peer discusses enclosures."],
    researchGroups: [
      { group: "FILINGS", status: "DONE", items: [{ text: "Latest filed year shows steady revenue.", sources: ["s4"], deck: false }] },
      { group: "CONCALLS", status: "FAILED", note: "No listed peer discusses enclosures.", items: [] as { text: string; sources: string[]; deck: boolean }[] },
      { group: "DECK_VS_PUBLIC", status: "DONE", items: [] as { text: string; sources: string[]; deck: boolean }[], table: { columns: ["Claim", "Found", "Verdict"], rows: [["Two utilities", "One listed", "Partly"]] } },
    ],
    thesis: r.thesis,
    theme: r.theme,
    flags: [{ label: "Tag", value: "Pre-IPO", sources: [] as string[] }],
    sources: r.sources,
  };
}

type MadeUpItem = { text: string; sources: string[]; deck: boolean; mark?: string; label?: string; figure?: string };
type MadeUpPart = { part: string; items: MadeUpItem[]; table?: { columns: string[]; rows: string[][] }; read?: string; gap?: string };

/** A made-up read in schema 4 (2026-12-16): schema 3 plus the nine parts of the business. */
export function madeUpReadV4(company: string) {
  const out = (text: string, ...sources: string[]): MadeUpItem => ({ text, sources, deck: false });
  const deck = (text: string): MadeUpItem => ({ text, sources: [], deck: true });
  const business: MadeUpPart[] = [
    { part: "WHAT_IT_DOES", items: [deck("Makes meter enclosures, paid per unit.")], read: "One product line sold to two utilities." },
    { part: "PEOPLE", items: [out("The founder ran a utility's purchasing team.", "s3")], read: "Knows how the customer orders." },
    { part: "MARKET", items: [out("Utilities are replacing old meters.", "s3")], read: "Demand follows tenders.", gap: "No independent market size was found." },
    { part: "POSITION", items: [out("Third of three on the vendor list.", "s3")], table: { columns: ["Company", "Revenue", "Margin"], rows: [["The company", "₹10 Cr", "8%"], ["Example Meters Ltd", "₹20 Cr", "9%"]] }, read: "Smaller than its nearest rival." },
    { part: "MOAT", items: [out("Proven: named on the vendor list.", "s3"), deck("Claimed: the lowest failure rate.")], read: "The approval is the moat." },
    { part: "QUALITY", items: [deck("Margins held for three years.")], table: { columns: ["Test", "Company", "Peers", "Verdict"], rows: [["Gross margin", "30%", "28%", "Level"]] }, read: "Level with peers on margin." },
    { part: "INDUSTRY_CALLS", items: [], gap: "No listed rival discusses enclosures." },
    { part: "DEAL_EXIT", items: [deck("Raising to add a second line.")], read: "The entry price is not given." },
    {
      part: "DECK_VS_PUBLIC",
      items: [
        { ...out("Revenue matches the filing.", "s4"), mark: "OK" },
        { ...out("The deck counts two utilities, the list shows one.", "s3"), mark: "MISMATCH" },
        { ...out("A new bank charge.", "s4"), mark: "MISSING" },
      ],
      read: "Close to the record, with one gap.",
    },
  ];
  return { ...madeUpReadV3(company), schema: 4, business };
}

/** Made-up visuals for a schema 4 read: one of each kind. The made-up company is highlighted. */
export const madeUpVisuals = () => [
  {
    part: "WHAT_IT_DOES",
    kind: "FLOW",
    title: "It makes the box; the utility's contractor fits it",
    source: "Deck page 4.",
    rows: [
      [
        { label: "Sheet steel", sub: ["bought in"], highlight: false },
        { label: "The company", sub: ["cuts and seals", "margin 30%"], highlight: true },
        { label: "Contractor", sub: ["fits the meter"], highlight: false },
        { label: "Utility", highlight: false },
      ],
      [{ label: "Spares", highlight: false }, { label: "Repair shops", sub: ["small orders"], highlight: false }],
    ],
    note: "Most of the value sits in the approval, not the steel.",
  },
  {
    part: "WHAT_IT_DOES",
    kind: "STACKED_BARS",
    title: "Enclosures grew while spares stood still",
    source: "Deck page 6.",
    unit: "₹ Cr",
    categories: ["FY24", "FY25", "FY26"],
    series: [
      { name: "Enclosures", values: [4, 6, 8], highlight: true },
      { name: "Spares", values: [2, 2, 2], highlight: false },
    ],
  },
  {
    part: "POSITION",
    kind: "SCATTER",
    title: "Smaller than its rivals, with a level margin",
    source: "Filings, latest year.",
    x: { label: "Revenue", unit: "₹ Cr" },
    y: { label: "Margin", unit: "%" },
    points: [
      { label: "The company", x: 10, y: 8, highlight: true },
      { label: "Example Meters", x: 20, y: 9, highlight: false },
      { label: "Sample Boxes", x: 20.5, y: 9.1, highlight: false },
    ],
  },
  {
    part: "QUALITY",
    kind: "BARS",
    title: "Profit has not turned into cash",
    source: "Filings, latest two years.",
    unit: "₹ Cr",
    categories: ["EBITDA, two years", "Operating cash flow, two years"],
    series: [{ name: "The company", values: [3, -1], highlight: true }],
  },
];
