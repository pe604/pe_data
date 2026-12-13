import "server-only";
import { db } from "@/lib/db";
import { isModelFile, modelText } from "@/lib/domain/modelText";
import { readWorkbook } from "@/lib/mis/excelGrid";
import { storage } from "@/lib/storage";
import { officeConvert } from "./deck";
import type { ModelInput } from "./prompt";

// The company's Excel model for its deck summary (SPEC §9.7): the newest file of kind Model that is a workbook, read
// through StorageDriver (decrypted in memory) into text. Never logs the text.

/** The newest model file of a company, or null. */
export async function newestModelFile(companyId: string) {
  const files = await db.file.findMany({
    where: { companyId, kind: "MODEL" },
    orderBy: { uploadedAt: "desc" },
    select: { id: true, originalName: true, storageKey: true },
    take: 20,
  });
  return files.find((f) => isModelFile(f.originalName)) ?? null;
}

/** The company's model as summary input, or null when it has none or it can't be read (the summary then stays deck-only). */
export async function loadModel(companyId: string): Promise<ModelInput | null> {
  const f = await newestModelFile(companyId);
  if (!f) return null;
  try {
    let data = await storage().read(f.storageKey);
    if (/\.xls$/i.test(f.originalName)) {
      const xlsx = await officeConvert(data, "xls", "xlsx", 60_000);
      if (!xlsx) return null;
      data = xlsx;
    }
    const sheets = await readWorkbook(data);
    const { text, cut } = modelText(
      sheets.map((s) => ({
        name: s.name,
        rows: [...s.rows].map(([r, cells]) => ({
          r,
          // A percentage cell shows as the sheet shows it (0.241 → 24.1%), so a margin row can be checked.
          cells: [...cells].map(([col, c]) => ({ col, text: c.pct && c.num !== null ? `${Number((c.num * 100).toFixed(4))}%` : c.text })),
        })),
      })),
    );
    return text.trim() ? { fileName: f.originalName, text, cut } : null;
  } catch {
    console.error("[summary] model unreadable", f.id);
    return null;
  }
}
