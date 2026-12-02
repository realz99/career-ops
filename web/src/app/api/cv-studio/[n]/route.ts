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

export async function GET(req: Request, { params }: RouteContext) {
  const n = (await params).n;
  if (new URL(req.url).searchParams.get("progress") === "1") {
    return NextResponse.json(saveProgress.get(n) ?? { active: false, stage: "idle", label: "Ready", percent: 0 });
  }
  const missing = missingDataFolderMessage();
  if (missing) return NextResponse.json({ error: missing }, { status: 400 });
  const load = await loadStudio(n);
  if (!load.ok) return NextResponse.json({ error: load.reason }, { status: NOT_FOUND[load.reason] });
  return NextResponse.json(load);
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
  try {
    // Same order as PUT. An older Save for apply must not land after the page-exit write.
    if (!putOrder.accept(load.reportNum, body.tab, body.rev)) {
      publishProgress(n, { stage: "superseded", label: "A newer CV save is already in progress", percent: 100 }, false);
      return NextResponse.json({ ok: true, superseded: true });
    }
    saveEdits(load.reportNum, parsed.edits);
    const result = await renderEditedPdf(load, parsed.edits, { onProgress: (progress) => publishProgress(n, progress) });
    if (result.ok) {
      recordPdfExport(load.reportNum, null);
      publishProgress(n, { stage: "complete", label: "CV ready for your application", percent: 100 }, false);
      return NextResponse.json(result);
    }
    const error = result.error.slice(0, 600);
    recordPdfExport(load.reportNum, { ok: false, error });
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
