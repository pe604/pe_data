import { z } from "zod";
import { createJob, queueModelSummary } from "@/lib/ai/jobs";
import { isModelFile } from "@/lib/domain/modelText";
import { after } from "next/server";
import { isDeckFile } from "@/lib/ai/deck";
import { readDeckBankersQuietly } from "@/lib/server/bankerIntake";
import { AuthError, requireRole } from "@/lib/auth/session";
import { requireCompany } from "@/lib/server/access";
import { db } from "@/lib/db";
import { FILE_KIND_LABELS, FILE_KINDS, QUARTER_FILE_KINDS } from "@/lib/domain/constants";
import { isReadableFigures } from "@/lib/domain/misHistory";
import { isQuarterKey, quarterLabel } from "@/lib/domain/quarters";
import { queueRead } from "@/lib/mis/readJobs";
import type { FileItem } from "@/lib/domain/types";
import { aiConfigured, env, maxUploadBytes } from "@/lib/env";
import { UserError } from "@/lib/server/action";
import { audit } from "@/lib/server/company";
import { errorResponse } from "@/lib/server/http";
import { sniff } from "@/lib/server/upload";
import { storage } from "@/lib/storage";

export const runtime = "nodejs";

const fields = z.object({
  kind: z.enum(FILE_KINDS),
  companyId: z.string().min(1).max(40).nullable(),
  /** Start a summary job when the file is a deck. */
  summarise: z.enum(["0", "1"]).default("0"),
  /** MIS / result-note files from the quarterly tracker: the quarter they are for. */
  quarter: z.string().refine(isQuarterKey, "Invalid quarter").nullable(),
  /** A result made in Halo (the result maker): filed for the quarter, never read back into the figures. */
  made: z.enum(["0", "1"]).default("0"),
});

/**
 * Upload one file. With companyId it is attached to that company; without, it is staged
 * for the Add company flow (attached on save, discarded on cancel).
 */
export async function POST(req: Request) {
  try {
    const me = await requireRole("RESEARCH");
    // A Research login (SPEC §3.2) uploads only to a company it can see, and its upload is stored only: no summary,
    // no figures read, no bankers read (no AI spend, and no change to Numbers or the summary).
    const storeOnly = me.role === "RESEARCH";
    // Refuse oversized bodies before reading them into memory (browsers always send Content-Length).
    const len = Number(req.headers.get("content-length"));
    if (!Number.isFinite(len) || len <= 0) return Response.json({ error: "Upload size is missing." }, { status: 411 });
    if (len > maxUploadBytes + 1024 * 1024) {
      return Response.json({ error: `That file is over ${env.MAX_UPLOAD_MB} MB. Compress it and try again.` }, { status: 413 });
    }
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw new UserError("Choose a file to upload.");
    const p = fields.parse({
      kind: form.get("kind") ?? "OTHER",
      companyId: form.get("companyId") || null,
      summarise: form.get("summarise") ?? "0",
      quarter: form.get("quarter") || null,
      made: form.get("made") ?? "0",
    });
    if (storeOnly) {
      if (!p.companyId) throw new AuthError(403, "Your login can't do that.");
      await requireCompany(p.companyId);
    }
    if (p.quarter) {
      if (!p.companyId || !(QUARTER_FILE_KINDS as readonly string[]).includes(p.kind)) throw new UserError("Only MIS, result-note and other quarterly files belong to a quarter.");
      const c = await db.company.findUnique({ where: { id: p.companyId }, select: { status: true } });
      if (c?.status !== "INVESTED") throw new UserError("Quarterly files are only for companies in Invested.");
    }
    const name = file.name.replace(/[\\/]/g, "_").slice(0, 200) || "file";
    if (file.size > maxUploadBytes) throw new UserError(`That file is over ${env.MAX_UPLOAD_MB} MB. Compress it and try again.`);
    if (file.size === 0) throw new UserError("That file is empty.");
    const buf = Buffer.from(await file.arrayBuffer());
    const mime = await sniff(name, buf);
    if (!mime) throw new UserError("This file type cannot be stored. Upload a PDF, Office file, image or CSV.");
    if (p.companyId) await db.company.findUniqueOrThrow({ where: { id: p.companyId }, select: { id: true } });

    const key = await storage().put(buf);
    let saved;
    try {
      saved = await db.$transaction(async (tx) => {
        const f = await tx.file.create({
          data: {
            companyId: p.companyId,
            originalName: name,
            kind: p.kind,
            mime,
            sizeBytes: buf.length,
            storageKey: key,
            uploadedById: me.id,
            quarter: p.quarter,
          },
        });
        if (p.companyId) await audit(tx, p.companyId, me.id, [{ note: `Uploaded ${name} (${FILE_KIND_LABELS[p.kind]}${p.quarter ? `, ${quarterLabel(p.quarter)}` : ""})` }]);
        return f;
      });
    } catch (e) {
      await storage().delete(key).catch(() => undefined);
      throw e;
    }

    let jobId: string | null = null;
    const wantsSummary = p.kind === "DECK" && isDeckFile(name) && aiConfigured;
    if (wantsSummary && !storeOnly && (p.summarise === "1" || p.companyId)) {
      const busy = p.companyId
        ? await db.summaryJob.findFirst({ where: { companyId: p.companyId, status: { in: ["QUEUED", "RUNNING"] } } })
        : null;
      if (!busy) jobId = (await createJob(saved.id, p.companyId, me.id)).id;
    }

    // An Excel model for a company with a deck rewrites its summary with the model (SPEC §9.7).
    if (p.kind === "MODEL" && p.companyId && !storeOnly && aiConfigured && isModelFile(name)) jobId = await queueModelSummary(p.companyId, me.id);

    // Bankers named in a deck (SPEC §15.23): read without AI after the response; never fails the upload.
    if (p.kind === "DECK" && p.companyId && !storeOnly && isDeckFile(name)) after(() => readDeckBankersQuietly(saved.id));

    // An MIS, statements or a result note for a portfolio company is read into figures straight away, in the
    // background, and saved with no review (SPEC §15.17). A failure here never fails the upload.
    let reading = false;
    if ((p.kind === "MIS" || p.kind === "RESULT_NOTE") && p.made === "0" && p.companyId && !storeOnly && aiConfigured && isReadableFigures(name)) {
      try {
        const c = await db.company.findUnique({ where: { id: p.companyId }, select: { status: true } });
        if (c?.status === "INVESTED") {
          await queueRead(p.companyId, saved.id, me.id);
          reading = true;
        }
      } catch (e) {
        console.error("[files] could not queue MIS read", saved.id, (e as { code?: string })?.code);
      }
    }

    const item: FileItem = {
      id: saved.id,
      originalName: saved.originalName,
      kind: saved.kind,
      mime: saved.mime,
      sizeBytes: saved.sizeBytes,
      uploadedBy: me.name,
      uploadedAt: saved.uploadedAt.toISOString(),
      quarter: saved.quarter,
      via: null,
    };
    return Response.json({ file: item, jobId, reading });
  } catch (e) {
    return errorResponse(e);
  }
}
