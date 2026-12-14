"use client";

import { saveBlob } from "./download";

/** Downloads the Excel export (the header's Export button and the phone menu). Returns false when it failed. */
export async function exportExcel(): Promise<boolean> {
  try {
    const res = await fetch("/api/export");
    if (!res.ok) throw new Error();
    const name = /filename\*=UTF-8''([^;]+)/.exec(res.headers.get("Content-Disposition") ?? "")?.[1];
    await saveBlob(await res.blob(), name ? decodeURIComponent(name) : "Niveshaay PE Desk.xlsx");
    return true;
  } catch {
    return false;
  }
}

export const EXPORT_FAILED = "The Excel file could not be created. Reload the page and try again.";
