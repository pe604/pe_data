import type { FileKind } from "@/lib/domain/constants";
import type { FileItem } from "@/lib/domain/types";

/** `reading`: an MIS whose figures are being read in the background (SPEC §15.11). */
export type UploadResult = { ok: true; file: FileItem; jobId: string | null; reading: boolean } | { ok: false; error: string };

/** POST /api/files. Without companyId the file is staged for the Add company flow. */
export async function uploadFile(
  file: File,
  opts: { kind: FileKind; companyId: string | null; summarise?: boolean; quarter?: string; made?: boolean },
): Promise<UploadResult> {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("kind", opts.kind);
  if (opts.companyId) fd.append("companyId", opts.companyId);
  if (opts.quarter) fd.append("quarter", opts.quarter);
  if (opts.summarise) fd.append("summarise", "1");
  // A result made in Halo: filed, not read back into the figures (its figures came from them).
  if (opts.made) fd.append("made", "1");
  try {
    const res = await fetch("/api/files", { method: "POST", body: fd });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: body.error ?? (res.status === 413 ? "The file is too big to upload." : `The upload failed: PE Desk answered with error ${res.status}. Try again.`) };
    return { ok: true, file: body.file, jobId: body.jobId ?? null, reading: body.reading === true };
  } catch {
    // The bytes never reached PE Desk: say why (offline, or the server didn't answer).
    return {
      ok: false,
      error: navigator.onLine === false
        ? "You're offline, so the file wasn't sent. Reconnect, then try again."
        : "PE Desk didn't answer, so the file wasn't uploaded. It may be restarting: wait a minute and try again.",
    };
  }
}
