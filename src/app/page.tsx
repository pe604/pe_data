import { Dashboard } from "@/components/Dashboard";
import { FundingApp } from "@/components/funding/FundingApp";
import { periodFromQuery } from "@/lib/domain/fundingRange";
import { fundingOnly } from "@/lib/env";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth/session";
import { loadDashboard } from "@/lib/server/company";
import { traced } from "@/lib/server/perf";

export const dynamic = "force-dynamic";

export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | string[]>> }) {
  // The funding-only deployment shows the funding tracker and nothing else (no dashboard data is loaded).
  if (fundingOnly) {
    const { region, period } = await searchParams;
    return (
      <FundingApp
        initialRegion={typeof region === "string" && region.toLowerCase() === "us" ? "US" : "IN"}
        initialPeriod={typeof period === "string" ? periodFromQuery(`period=${encodeURIComponent(period)}`) : null}
      />
    );
  }
  // Not signed in (or the 10 days are up): the sign-in page (SPEC §3.1).
  const me = await currentUser();
  if (!me) redirect("/login");
  // Performance audit: timed when PERF_LOG is set (src/lib/server/perf.ts).
  const [{ result: data }, sp] = await Promise.all([traced("page:/ loadDashboard", () => loadDashboard(me)), searchParams]);
  const query = new URLSearchParams(
    Object.entries(sp).flatMap(([k, v]) => (Array.isArray(v) ? v.map((x) => [k, x]) : [[k, v]])),
  ).toString();
  return <Dashboard initial={data} query={query} />;
}
