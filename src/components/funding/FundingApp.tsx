"use client";

import { useEffect, useState } from "react";
import type { Region } from "@/lib/domain/fundingTaxonomy";
import { ToastProvider } from "../ui/toast";
import { FundingView } from "./FundingView";

/** The funding-only deployment (APP_MODE=funding, SPEC §15.16): the Funding tab on its own, read-only, India or US. */
export function FundingApp({ initialRegion }: { initialRegion: Region }) {
  const [region, setRegion] = useState<Region>(initialRegion);
  // Kept in the URL ("?region=us") so a reload keeps the view.
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (region === "US") p.set("region", "us");
    else p.delete("region");
    const q = p.toString() ? `?${p.toString()}` : "";
    if (q !== window.location.search) window.history.replaceState(null, "", window.location.pathname + q);
  }, [region]);
  return (
    <ToastProvider>
      <div id="app">
        <header className="top">
          <div className="brand">
            <span className="wm">Niveshaay</span>
            <span className="app">Funding tracker</span>
          </div>
        </header>
        <FundingView region={region} setRegion={setRegion} />
      </div>
    </ToastProvider>
  );
}
