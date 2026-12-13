import "server-only";
// Bankers (SPEC §15.23): loading firms, people and their deals.
import { db } from "@/lib/db";
import {
  emptyBankerLinks,
  linkedInUrl,
  normPersonKey,
  sortDeals,
  statsOf,
  type BankerDeal,
  type BankerLinks,
  type FirmCard,
  type FirmPage,
  type PersonPage,
} from "@/lib/domain/bankers";
import { dateToISO } from "@/lib/domain/dates";

const dealCompany = {
  select: { id: true, name: true, status: true, stage: true, exitStage: true, dateReceived: true },
} as const;

type DealCo = { id: string; name: string; status: BankerDeal["status"]; stage: BankerDeal["stage"]; exitStage: BankerDeal["exitStage"]; dateReceived: Date | null };

const toDeal = (c: DealCo): BankerDeal => ({
  companyId: c.id,
  company: c.name,
  status: c.status,
  stage: c.stage,
  exitStage: c.exitStage,
  dateReceived: dateToISO(c.dateReceived),
});

/**
 * Links shown beside Via and in the drawer: per company its firms and people, and the Via names tied to a banker.
 * Empty (never an error) while no bankers are stored.
 */
export async function loadBankerLinks(): Promise<BankerLinks> {
  const [firms, people, via] = await Promise.all([
    db.dealFirm.findMany({ select: { companyId: true, firm: { select: { id: true, name: true } } } }),
    db.dealBanker.findMany({ select: { companyId: true, banker: { select: { id: true, name: true } } } }),
    db.banker.findMany({ where: { teamMemberId: { not: null } }, select: { id: true, teamMember: { select: { name: true } } } }),
  ]);
  if (!firms.length && !people.length && !via.length) return emptyBankerLinks();
  const out = emptyBankerLinks();
  const at = (id: string) => (out.byCompany[id] ??= { firms: [], people: [] });
  for (const f of firms) at(f.companyId).firms.push(f.firm);
  for (const p of people) at(p.companyId).people.push(p.banker);
  for (const v of Object.values(out.byCompany)) {
    v.firms.sort((a, b) => a.name.localeCompare(b.name));
    v.people.sort((a, b) => a.name.localeCompare(b.name));
  }
  for (const b of via) if (b.teamMember) out.byVia[normPersonKey(b.teamMember.name)] = b.id;
  return out;
}

/** The Bankers list: one card per firm. */
export async function loadFirmCards(): Promise<FirmCard[]> {
  const firms = await db.bankerFirm.findMany({
    select: {
      id: true,
      name: true,
      _count: { select: { people: true } },
      deals: { select: { company: dealCompany } },
    },
  });
  return firms.map((f) => ({
    id: f.id,
    name: f.name,
    people: f._count.people,
    stats: statsOf(f.deals.map((d) => toDeal(d.company))),
  }));
}

export async function loadFirmPage(id: string): Promise<FirmPage | null> {
  const f = await db.bankerFirm.findUnique({
    where: { id },
    include: {
      deals: { select: { company: dealCompany } },
      people: { select: { id: true, name: true, title: true, linkedinUrl: true } },
      dealBankers: { select: { bankerId: true, companyId: true, banker: { select: { id: true, name: true, title: true, firmId: true, linkedinUrl: true } } } },
    },
  });
  if (!f) return null;
  const deals = sortDeals(f.deals.map((d) => toDeal(d.company)));
  // People: today's people, and anyone who sent a deal while at this firm (they may have moved since).
  const counts = new Map<string, FirmPage["people"][number]>();
  for (const p of f.people) counts.set(p.id, { ...p, linkedinUrl: linkedInUrl(p.linkedinUrl ?? ""), deals: 0, current: true });
  for (const link of f.dealBankers) {
    const b = link.banker;
    const p = counts.get(b.id) ?? { id: b.id, name: b.name, title: b.title, linkedinUrl: linkedInUrl(b.linkedinUrl ?? ""), deals: 0, current: b.firmId === f.id };
    p.deals++;
    counts.set(p.id, p);
  }
  const people = [...counts.values()].sort((a, b) => Number(b.current) - Number(a.current) || b.deals - a.deals || a.name.localeCompare(b.name));
  return {
    id: f.id,
    name: f.name,
    email: f.email,
    phone: f.phone,
    linkedinUrl: f.linkedinUrl,
    notes: f.notes,
    people,
    deals,
    stats: statsOf(deals),
  };
}

export async function loadPersonPage(id: string): Promise<PersonPage | null> {
  const p = await db.banker.findUnique({
    where: { id },
    include: {
      firm: { select: { id: true, name: true } },
      deals: { select: { title: true, firm: { select: { id: true, name: true } }, company: dealCompany } },
    },
  });
  if (!p) return null;
  const deals = sortDeals(
    p.deals.map((d) => ({
      ...toDeal(d.company),
      firmThen: d.firm && d.firm.id !== p.firmId ? d.firm : null,
      title: d.title,
    })),
  );
  return {
    id: p.id,
    name: p.name,
    title: p.title,
    firm: p.firm,
    email: p.email,
    phone: p.phone,
    linkedinUrl: p.linkedinUrl,
    notes: p.notes,
    deals,
    stats: statsOf(deals),
  };
}
