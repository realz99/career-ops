import { NextResponse } from "next/server";
import { readJsonObject } from "@/lib/json-body";
import { keywordsInText, loadStudio, missingDataFolderMessage, recordPdfExport, renderEditedPdf, restoreIndexedFullPdf, saveEdits, type StudioRenderProgress } from "@/lib/cv-studio/server";
import { acquireTrackerWrite, releaseTrackerWrite } from "@/lib/core/run-registry";
import { parseEdits } from "@/lib/cv-studio/studio.mjs";
import { createPutOrder } from "@/lib/cv-studio/put-order.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ n: string }> };

const NOT_FOUND = { "no-report": 404, "no-tailored-cv": 404, "unreadable-layout": 422 } as const;

const saving = new Set<string>();
const putOrder = createPutOrder();
const saveProgress = new Map<string, StudioRenderProgress & { active: boolean }>();

function publishProgress(n: string, progress: StudioRenderProgress, active = true) {
  saveProgress.set(n, { ...progress, active });
}

// Coverage keywords are recomputed when a draft is loaded, so compare the
// authored fields only. This guards the failure rollback from overwriting a
// newer autosave that landed while the PDF was rendering.
function comparableDraft(value: unknown) {
  const edits = value as { addedRoles?: unknown[] } & Record<string, unknown>;
  const roles = Array.isArray(edits.addedRoles)
    ? edits.addedRoles.map((role) => {
        if (!role || typeof role !== "object") return role;
        const copy = { ...(role as Record<string, unknown>) };
        delete copy.keywords;
        return copy;
      })
    : edits.addedRoles;
  return JSON.stringify({ ...edits, addedRoles: roles });
}

export async function GET(req: Request, { params }: RouteContext) {
  const n = (await params).n;
  if (new URL(req.url).searchParams.get("progress") === "1") {
    return NextResponse.json(saveProgress.get(n) ?? { active: false, stage: "idle", label: "Ready", percent: 0 });
  }
  const missing = missingDataFolderMessage();
  if (missing) return NextResponse.json({ error: missing }, { status: 400 });
  const load = await loadStudio(n);
  if (!load.ok) return NextResponse.json({ error: load.reason }, { status: NOT_FOUND[load.reason] });
  // A reload must show the CV on disk now, not the copy this tab already held.
  return NextResponse.json(load, { headers: { "Cache-Control": "no-store" } });
}

// Autosave. The edits are re-parsed against the current tailored HTML, so a
// tab left open across a regeneration cannot write edits for the old CV.
export async function PUT(req: Request, { params }: RouteContext) {
  const body = await readJsonObject<{ edits?: unknown; tab?: unknown; rev?: unknown }>(req);
  if (!body) return NextResponse.json({ error: "bad json" }, { status: 400 });
  const missing = missingDataFolderMessage();
  if (missing) return NextResponse.json({ error: missing }, { status: 400 });
  const load = await loadStudio((await params).n);
  if (!load.ok) return NextResponse.json({ error: load.reason }, { status: NOT_FOUND[load.reason] });
  const parsed = parseEdits(body.edits, load.doc.sourceHash);
  if (!parsed) return NextResponse.json({ error: "edits required" }, { status: 400 });
  if (parsed.stale) return NextResponse.json({ error: "stale" }, { status: 409 });
  // No await between this check and the write, so a newer PUT cannot land in between.
  if (!putOrder.accept(load.reportNum, body.tab, body.rev)) return NextResponse.json({ ok: true, superseded: true });
  saveEdits(load.reportNum, parsed.edits);
  return NextResponse.json({ ok: true });
}

export async function POST(req: Request, { params }: RouteContext) {
  const n = (await params).n;
  const body = await readJsonObject<{ op?: string; edits?: unknown; text?: unknown; tab?: unknown; rev?: unknown }>(req);
  if (!body) return NextResponse.json({ error: "bad json" }, { status: 400 });
  const missing = missingDataFolderMessage();
  if (missing) return NextResponse.json({ error: missing }, { status: 400 });
  if (body.op === "keywords") {
    if (typeof body.text !== "string" || body.text.length > 2000) return NextResponse.json({ error: "text required" }, { status: 400 });
    const keywords = await keywordsInText(n, body.text);
    return keywords ? NextResponse.json({ keywords }) : NextResponse.json({ error: "no-report" }, { status: 404 });
  }
  if (body.op === "restore-full-pdf") {
    const load = await loadStudio(n);
    if (!load.ok) return NextResponse.json({ error: load.reason }, { status: NOT_FOUND[load.reason] });
    // Save for apply holds this set for the whole render. Reset must not
    // publish the full PDF and then lose the race to that render's index write.
    if (saving.has(load.reportNum)) return NextResponse.json({ error: "busy" }, { status: 409 });
    saving.add(load.reportNum);
    try {
      return NextResponse.json(await restoreIndexedFullPdf(load.reportNum));
    } catch (err) {
      if (err instanceof Error && err.name === "LockTimeoutError") return NextResponse.json({ error: "busy" }, { status: 409 });
      throw err;
    } finally {
      saving.delete(load.reportNum);
    }
  }
  if (body.op !== "save") return NextResponse.json({ error: "unknown op" }, { status: 400 });
  const load = await loadStudio(n);
  if (!load.ok) return NextResponse.json({ error: load.reason }, { status: NOT_FOUND[load.reason] });
  const parsed = parseEdits(body.edits, load.doc.sourceHash);
  if (!parsed) return NextResponse.json({ error: "edits required" }, { status: 400 });
  if (parsed.stale) return NextResponse.json({ error: "stale" }, { status: 409 });
  if (saving.has(load.reportNum)) return NextResponse.json({ error: "busy" }, { status: 409 });
  saving.add(load.reportNum);
  publishProgress(n, { stage: "queued", label: "Starting the CV rebuild", percent: 2 });
  const token = acquireTrackerWrite();
  // No draft write happens before the render. If the file still matches this
  // baseline after rendering, no autosave landed and the successful result may
  // be saved; if it changed, keep the newer draft.
  const baselineEdits = load.edits;
  try {
    // Same order as PUT. An older Save for apply must not land after the page-exit write.
    if (!putOrder.accept(load.reportNum, body.tab, body.rev)) {
      publishProgress(n, { stage: "superseded", label: "A newer CV save is already in progress", percent: 100 }, false);
      return NextResponse.json({ ok: true, superseded: true });
    }
    // Do not write the draft before the render. A rejected PDF must leave the
    // previously saved CV untouched, and renderEditedPdf is passed save:false
    // so only this route decides whether the successful result may land.
    const result = await renderEditedPdf(load, parsed.edits, { onProgress: (progress) => publishProgress(n, progress), save: false });
    if (result.ok) {
      // A page-exit autosave may have landed while the PDF was rendering. Keep
      // that newer draft; the response marks the rendered edits as outdated.
      const current = await loadStudio(load.reportNum);
      if (!current.ok || comparableDraft(current.edits) === comparableDraft(baselineEdits)) {
        saveEdits(load.reportNum, result.edits);
      }
      recordPdfExport(load.reportNum, null);
      publishProgress(n, { stage: "complete", label: "CV ready for your application", percent: 100 }, false);
      return NextResponse.json(result);
    }
    const error = result.error.slice(0, 600);
    // The rejected payload never touched the saved draft. The response carries
    // the failure; the previous CV and its PDF state stay as they were.
    publishProgress(n, { stage: "failed", label: "The CV could not be saved", percent: 100 }, false);
    return NextResponse.json({ error }, { status: 422 });
  } catch (error) {
    publishProgress(n, { stage: "failed", label: "The CV rebuild stopped unexpectedly", percent: 100 }, false);
    throw error;
  } finally {
    saving.delete(load.reportNum);
    releaseTrackerWrite(token);
    setTimeout(() => saveProgress.delete(n), 5_000);
  }
}
