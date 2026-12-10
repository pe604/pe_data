"use client";

import { useEffect, useState } from "react";
import type { Region } from "@/lib/domain/fundingTaxonomy";
import { ToastProvider } from "../ui/toast";
import { FundingView } from "./FundingView";

/** The funding-only deployment (APP_MODE=funding, SPEC §15.16): the Funding tab on its own, read-only, India or US. */
export function FundingApp({ initialRegion, initialPeriod }: { initialRegion: Region; initialPeriod: string | null }) {
  const [region, setRegion] = useState<Region>(initialRegion);
  const [period, setPeriod] = useState<string | null>(initialPeriod);
  // Kept in the URL ("?region=us&period=L90") so a reload keeps the view (SPEC §15.16.2).
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (region === "US") p.set("region", "us");
    else p.delete("region");
    if (period) p.set("period", period);
    else p.delete("period");
    const q = p.toString() ? `?${p.toString()}` : "";
    if (q !== window.location.search) window.history.replaceState(null, "", window.location.pathname + q);
  }, [region, period]);
  return (
    <ToastProvider>
      <div id="app">
        <header className="top">
          <div className="brand">
            <span className="wm">Niveshaay</span>
            <span className="app">Funding tracker</span>
          </div>
        </header>
        <FundingView region={region} setRegion={setRegion} period={period} setPeriod={setPeriod} />
      </div>
    </ToastProvider>
  );
}
