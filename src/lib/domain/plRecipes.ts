// Per-company mappings for the Screener P&L (src/lib/domain/screenerPnl.ts), by company id: where a company's files name
// a standard row's parts in their own way (the MIS's direct and indirect employee costs, a group's sums of entities).
// Kept in code, not the database (the team's rule, 2026-12-12). Ids only: no company names in this public repo; the
// thesis notes say which company each id is. Spec ids are rows of the company's P&L layout (numbers:pnl-spec).
import { MATERIAL_EXTRAS, type PlRecipe, type PlSource } from "./screenerPnl";

const spec = (...ids: string[]): PlSource[] => ids.map((id) => ({ spec: id }));
// A part taken away: read for the arithmetic, it does not feed the row (G1).
const less = (xs: PlSource[]): PlSource[] => xs.map((x) => ({ ...x, sign: -1 as const, ref: true }));

// A group of two entities whose layout sums each row over both; the second's personnel cost sits in its corporate cost.
const groupEmp: PlSource[] = [{ std: "EMPLOYEE" }, { label: "^uae personnel cost$" }];
// The first entity alone, for the months before the second entity's files (each layout row read from its "-in" part):
// its own employee cost, the same cost blocks, and its PAT where the MIS gives one.
const firstEntity: PlRecipe = {
  rows: {
    emp: [{ std: "EMPLOYEE" }],
    oexp: [
      { all: [...spec("direct", "perf", "brand-c", "brand-d", "corp"), ...less([{ std: "EMPLOYEE" }])] },
      // An older MIS names its costs by contribution level (direct, marketing, brand, corporate: the steps from gross
      // profit to CM1, CM2, CM3 and EBITDA); together they are revenue less materials and EBITDA, less personnel.
      { all: [{ std: "REV_OPS", ref: true }, { std: "COGS", sign: -1, ref: true }, { spec: "adj", sign: -1 }, { std: "EMPLOYEE", sign: -1, ref: true }] },
    ],
    oi: [{ all: [{ spec: "intinc" }, { spec: "exc", sign: -1 }] }],
    pbt: spec("ebt"),
    pat: [{ std: "PAT" }, ...spec("pat")],
  },
};
const FIRST_ONLY = "India entity (UAE not in files)";
const twoEntityGroup: PlRecipe = {
  exclusive: true,
  // Decided by the team (2026-12-12): up to Dec-25 the first entity's figures, labelled so; the group from Jan-26; the
  // years from the audited consolidated statements. No growth from the first entity's quarters into the group's.
  part: { until: "2025-12", suffix: "-in", label: FIRST_ONLY, recipe: firstEntity },
  basis: {
    rules: [
      { to: "2025-12", label: FIRST_ONLY, grains: ["M", "Q", "H"] },
      { from: "2026-01", label: "Group (India + UAE)", grains: ["M", "Q", "H"] },
      { label: "Group (India + UAE)", grains: ["Y"] },
    ],
  },
  rows: {
    emp: [{ all: groupEmp }],
    oexp: [{ all: [...spec("direct", "perf", "brand-c", "brand-d", "corp"), ...less(groupEmp)] }],
    // Its EBITDA is before exceptional and ESOP items, which go below it with interest income.
    oi: [{ all: [{ spec: "intinc" }, { spec: "exc", sign: -1 }] }],
    pbt: spec("ebt"),
    pat: spec("pat"),
  },
};

// A platform group (two businesses): no materials; people and the rest of the costs from each business's MIS.
const platformGroup: PlRecipe = {
  nil: ["cogs"],
  rows: {
    emp: [{ std: "EMPLOYEE" }, { all: spec("people", "amc-people") }],
    oexp: [{ std: "OTHER_EXP" }, { all: [...spec("direct", "sm", "tech", "rent", "amc-var", "amc-tech", "amc-rent"), { spec: "amc-once", opt: true }] }],
  },
};

// A D2C brand's MIS: CM1 to CM3, then operating costs that hold the employee cost.
const d2cOpexEmp: PlRecipe = {
  rows: {
    emp: [{ std: "EMPLOYEE" }],
    oexp: [{ all: [...spec("ship", "comm", "mkt", "infl"), { spec: "collab", opt: true }, { spec: "opex" }, { std: "EMPLOYEE", sign: -1 }] }, { std: "OTHER_EXP" }],
  },
};

// A D2C brand's MIS: salaries in its other costs, brand marketing after them.
const d2cSalaries: PlRecipe = {
  rows: {
    emp: [{ std: "EMPLOYEE" }, { all: spec("o31", "o32") }],
    oexp: [{ std: "OTHER_EXP" }, { all: [...spec("logi", "mpc"), { spec: "odc", opt: true }, ...spec("perf", "brand", "opex"), ...less(spec("o31", "o32"))] }],
  },
};

// A food maker's MIS: manpower and indirect salary, supply chain, packaging, fixed and indirect expenses.
const foodMaker: PlRecipe = {
  rows: {
    emp: [{ std: "EMPLOYEE" }, { all: spec("manpower", "isal") }],
    oexp: [{ std: "OTHER_EXP" }, { all: spec("supply", "pack", "fixed", "iexp") }, { all: [...spec("supply", "pack"), { spec: "fixed-old" }, { spec: "iexp" }] }],
  },
};

// A maker whose MIS COGS already holds the change in inventories and direct labour, and whose EBITDA counts its other
// operating income (not in its revenue line); overheads hold the non-production employees.
const nonProdEmp = "^employee benefit expenses non production$";
const makerMis: PlRecipe = {
  rows: {
    cogs: [{ all: [{ std: "COGS" }, { label: "^change in inventory of fg", opt: true }] }, { std: "COGS" }],
    emp: [{ std: "EMPLOYEE" }, { label: nonProdEmp }],
    oexp: [{ std: "OTHER_EXP" }, { all: [{ label: "^total overheads$" }, { label: nonProdEmp, sign: -1 }] }],
    opinc: [{ label: "^other operating income$" }],
  },
};

// A trader whose COGS already holds its direct expenses: only the indirect expenses are other expenses.
const cogsHoldsDirect: PlRecipe = { rows: { oexp: [{ std: "OTHER_EXP" }, { label: "^indirect expenses$" }] } };

// A stays business's MIS: employee cost sits in its cluster expenses and its central expenses (fixed, variable, new
// hires); the rest of both blocks, and its direct expenses, are other expenses.
const centralEmp: PlSource[] = [{ std: "EMPLOYEE" }, ...spec("r122", "r123"), { spec: "r124", opt: true }];
const staysMis: PlRecipe = {
  rows: {
    emp: [{ all: centralEmp }],
    oexp: [{ all: [...spec("de", "ce", "cx"), ...less(centralEmp)] }],
  },
};

// A lender's MIS: its total expenses are the employee cost and the other operating costs its layout lists under them.
const lenderMis: PlRecipe = { nil: ["cogs"], rows: { oexp: [{ std: "OTHER_EXP" }, { all: [{ spec: "exp" }, { std: "EMPLOYEE", sign: -1, ref: true }] }] } };

// A maker whose older MIS gives employee, admin and selling costs as one line, and an EBITDA without the indirect
// income its later layout adds (taken where it ties to Sales − Expenses).
const olderMisTogether: PlRecipe = { together: "^employee general admin (and )?selling exp", opTies: [{ std: "EBITDA" }] };

// A maker's group MIS whose gross profit is after its direct expenses, and whose EBITDA is gross profit less admin and
// selling, employee and other expenses: other expenses are the direct, admin and selling and other expenses (the
// audited statement's: other manufacturing, admin and selling and other expenses). Never the bare other-expenses line.
const directAdminOther: PlRecipe = {
  rows: {
    oexp: [
      { all: [...spec("direct", "admin"), { spec: "opex", opt: true }] },
      { all: [{ label: "^other manufacturing expenses$" }, { label: "^administrative and selling expenses$" }, { std: "OTHER_EXP", opt: true }] },
    ],
  },
};

// A maker whose provisional statement lists its direct expenses on their own line between materials and employee cost
// (its total expenses tie only with them): they are part of the cost of materials, from the same file only (G17).
const directWithMaterials: PlRecipe = { rows: { cogs: [{ all: [{ std: "COGS" }, ...MATERIAL_EXTRAS, { label: "^direct expenses$", opt: true }] }] } };

export const PL_RECIPES: Readonly<Record<string, PlRecipe>> = {
  cmv6jr952002801qis05papmk: olderMisTogether,
  cmv6jr8l5001g01qi7h334ls3: twoEntityGroup,
  cmv6jr8fi001801qiooa63p9s: platformGroup,
  cmv6jr8xz001y01qi4mviby9m: d2cOpexEmp,
  cmv6jr88d000y01qixlvtebry: d2cSalaries,
  cmv6jr8wl001w01qi05zir7r8: foodMaker,
  cmv6jr8ze002001qiwhjmmcmx: makerMis,
  cmv6jr8b8001201qighcnu4mj: cogsHoldsDirect,
  cmupmy9qz001u01s41e40sjfl: staysMis,
  cmv6jr929002401qingm71i54: lenderMis,
  cmv6jr805000w01qixvw4h3b8: directAdminOther,
  cmv6jr8gw001a01qi70ocgibw: directWithMaterials,
};

export const recipeFor = (companyId: string): PlRecipe | null => PL_RECIPES[companyId] ?? null;
