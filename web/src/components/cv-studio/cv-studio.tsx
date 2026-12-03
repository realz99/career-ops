"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, Check, FileText, Loader2, RotateCcw, Undo2 } from "lucide-react";
import { cn } from "@/lib/cn";
import { BackLink } from "@/components/back-link";
import { CvPdfFileActions } from "@/components/cv-pdf-file-actions";
import { pipelineQuery } from "@/lib/pipeline-navigation.mjs";
import { arrange, renderBlocks, type BlockTree } from "@/lib/cv-studio/html-blocks.mjs";
import { applyRecordedEdit, emptyEdits, isStudioUndoKey, resolveStudio, studioReducer, type StudioAction, type StudioDoc, type StudioEdits } from "@/lib/cv-studio/studio.mjs";
import { editSaveStatus, inflightEdits, ownsStatus, postWroteEdits, shouldPutAfterPost, shouldSendEdits } from "@/lib/cv-studio/put-order.mjs";
import { SectionCard } from "./section-card";
import { CvPreview } from "./cv-preview";
import { CoverageMeter } from "./coverage-meter";
import { readSavedCliId } from "@/lib/saved-cli";

type Loaded = { ok: true; reportNum: string; company: string; file: string; tree: BlockTree; doc: StudioDoc; edits: StudioEdits; stale: boolean; hasBase: boolean; pdfExport?: { ok: false; error: string } | null };
type LoadState = { kind: "loading" } | { kind: "error"; reason: string } | { kind: "ready"; data: Loaded };
type SaveState =
  | { kind: "idle" }
  | { kind: "saving"; label: string; percent: number }
  | { kind: "saved"; pdf: string; indexed: boolean; warnings: string[]; verdict?: { score: string; decision: string } }
  | { kind: "outdated"; pdf: string }
  | { kind: "failed"; error: string };

type CoverageSuggestion = { id: string; role: string; before: string; text: string; evidence: string; keywords: string[]; added: string[]; basis?: "direct" | "logical"; rationale?: string };
type CoverageReview =
  | { kind: "idle" | "running" }
  | { kind: "failed"; error: string }
  | { kind: "ready"; suggestions: CoverageSuggestion[]; warning: string | null; before: number; after: number; total: number; remaining: string[] };

const REASONS: Record<string, { title: string; body: string }> = {
  "no-tailored-cv": { title: "No tailored CV yet", body: "Generate a tailored CV from the report page first. The Studio opens it for review once it exists." },
  "unreadable-layout": { title: "This CV layout is not supported yet", body: "The Studio reads CVs built from the career-ops templates. Open the PDF from the report page instead." },
  "no-report": { title: "Report not found", body: "There is no evaluation report with this number." },
};

const STALE = "This CV was regenerated in another tab. Reload the Studio.";
const KEEPALIVE_BYTES = 60_000;
const SAVE_ERRORS: Record<string, string> = { stale: STALE, busy: "This CV is already being saved. Wait for that save to finish." };

export function CvStudio({ n }: { n: string }) {
  const searchParams = useSearchParams();
  const listQuery = pipelineQuery(searchParams.toString());
  const autoMaximise = searchParams.get("auto") === "maximise";
  const reportHref = `/pipeline/${encodeURIComponent(n)}${listQuery ? `?${listQuery}` : ""}`;
  const [load, setLoad] = useState<LoadState>({ kind: "loading" });
  useEffect(() => {
    let live = true;
    fetch(`/api/cv-studio/${encodeURIComponent(n)}`)
      .then(async (r) => (r.ok ? { kind: "ready" as const, data: (await r.json()) as Loaded } : { kind: "error" as const, reason: ((await r.json().catch(() => ({}))) as { error?: string }).error ?? "failed" }))
      .catch(() => ({ kind: "error" as const, reason: "failed" }))
      .then((s) => live && setLoad(s));
    return () => {
      live = false;
    };
  }, [n]);

  return (
    <div className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6">
      <BackLink href={reportHref} className="inline-flex items-center gap-1.5 text-sm text-muted transition-colors hover:text-brand-text">
        <ArrowLeft className="size-4" /> Report #{n}
      </BackLink>
      {load.kind === "loading" && <div className="mt-6 h-[70vh] animate-pulse rounded-2xl bg-muted/15" aria-label="Loading the CV Studio" />}
      {load.kind === "error" && (
        <div className="mt-8 max-w-xl rounded-2xl border border-border bg-surface/40 px-6 py-5">
          <h1 className="font-display text-xl text-landing">{REASONS[load.reason]?.title ?? "The CV Studio could not open this CV"}</h1>
          <p className="mt-2 text-sm text-muted">{REASONS[load.reason]?.body ?? "Reload the page to try again."}</p>
        </div>
      )}
      {load.kind === "ready" && <Studio n={n} data={load.data} autoMaximise={autoMaximise} />}
    </div>
  );
}

function Studio({ n, data, autoMaximise }: { n: string; data: Loaded; autoMaximise: boolean }) {
  const { doc, tree } = data;
  const [edits, dispatchEdit] = useReducer((e: StudioEdits, a: StudioAction) => studioReducer(e, a, doc), data.edits);
  const history = useRef<StudioEdits[]>([]);
  const editsRef = useRef(edits);
  const [canUndo, setCanUndo] = useState(false);
  // Handlers set these before dispatch. This effect stores the committed
  // objects. A discarded render must not write them, or a save can send an edit that was undone.
  const latestEdits = useRef(edits);
  useLayoutEffect(() => {
    latestEdits.current = edits;
    editsRef.current = edits;
  }, [edits]);
  const recordEdit = useCallback((action: StudioAction) => {
    const applied = applyRecordedEdit(latestEdits.current, action, doc, history.current);
    if (!applied.recorded) return;
    history.current = applied.history;
    latestEdits.current = applied.edits;
    editsRef.current = applied.edits;
    setCanUndo(true);
    dispatchEdit(action);
  }, [doc]);
  const undo = useCallback(() => {
    const prev = history.current.pop();
    setCanUndo(history.current.length > 0);
    if (!prev) return;
    latestEdits.current = prev;
    editsRef.current = prev;
    dispatchEdit({ type: "replace", edits: prev });
  }, []);
  const rejectedOnLoad = data.pdfExport?.ok === false;
  const [pdfRejected, setPdfRejected] = useState(rejectedOnLoad);
  const [save, setSave] = useState<SaveState>(rejectedOnLoad ? { kind: "failed", error: data.pdfExport?.error ?? "Saving failed." } : { kind: "idle" });
  const [coverageReview, setCoverageReview] = useState<CoverageReview>({ kind: "idle" });
  const autoStarted = useRef(false);

  async function findCoverageImprovements() {
    const cliId = readSavedCliId();
    if (!cliId) {
      setCoverageReview({ kind: "failed", error: "Choose an AI CLI in Config first." });
      return;
    }
    const source = latestEdits.current;
    const startingCoverage = resolveStudio(doc, source).coverage;
    setCoverageReview({ kind: "running" });
    try {
      const response = await fetch(`/api/cv-studio/${encodeURIComponent(n)}/coverage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ edits: source, cliId }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not check coverage.");
      if (latestEdits.current !== source) throw new Error("The CV changed during the check. Run it again to include your latest edits.");
      const suggestions = result.suggestions as CoverageSuggestion[];
      let completed = source;
      if (suggestions.length) {
        const use = { ...source.use };
        for (const { id, text, keywords } of suggestions) use[id] = { kind: "custom", text, keywords };
        completed = { ...source, use };
        recordEdit({ type: "replace", edits: completed });
      }
      await saveForApply(completed);
      const finalCoverage = resolveStudio(doc, completed).coverage;
      setCoverageReview({
        kind: "ready",
        suggestions,
        warning: result.warning ?? null,
        before: startingCoverage.present.length,
        after: finalCoverage.present.length,
        total: finalCoverage.present.length + finalCoverage.missing.length,
        remaining: finalCoverage.missing,
      });
    } catch (error) {
      setCoverageReview({ kind: "failed", error: error instanceof Error ? error.message : "Could not check coverage." });
    }
  }

  useEffect(() => {
    if (!autoMaximise || autoStarted.current) return;
    autoStarted.current = true;
    void findCoverageImprovements();
  }, [autoMaximise]);

  const [autosaveError, setAutosaveError] = useState<string | null>(null);
  const resolved = useMemo(() => resolveStudio(doc, edits), [doc, edits]);
  const html = useMemo(() => renderBlocks(tree, resolved.view, { added: resolved.added }), [tree, resolved]);
  const tailoredPresent = useMemo(() => resolveStudio(doc, emptyEdits(doc.sourceHash)).coverage.present, [doc]);
  const dropped = tailoredPresent.filter((k) => resolved.coverage.missing.includes(k));

  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const send = useCallback(
    (method: "PUT" | "POST", body: object, keepalive = false) => {
      const payload = JSON.stringify(body);
      const bytes = new TextEncoder().encode(payload).length;
      const start = () =>
        fetch(`/api/cv-studio/${encodeURIComponent(n)}`, {
          method,
          headers: { "Content-Type": "application/json" },
          body: payload,
          keepalive: keepalive && bytes < KEEPALIVE_BYTES,
        });
      // A keepalive request is the page-exit flush. It starts now: queued
      // behind an autosave, it might never start before the page is gone.
      // The server drops it if an older PUT from this tab lands after it.
      const sent = keepalive ? start() : queue.current.then(start);
      queue.current = Promise.all([queue.current, sent]).catch(() => {});
      return sent;
    },
    [n],
  );

  const savedJsonRef = useRef(JSON.stringify(data.edits));
  // The action that started last owns the notice. A save that returns after
  // Reset still records its edits, and it does not put its notice back.
  const statusEpoch = useRef(0);
  const autosaveUncertainRef = useRef(false);
  const savingJsonRef = useRef<string | null>(null);
  const postingJsonRef = useRef<string | null>(null);
  const tabRef = useRef(Math.random().toString(36).slice(2, 12));
  const revRef = useRef(0);
  const [, rerender] = useState(0);
  const showStatus = useCallback(() => rerender((n) => n + 1), []);

  const putEdits = useCallback(
    (payload: StudioEdits, keepalive: boolean) => {
      const serialized = JSON.stringify(payload);
      const inflight = inflightEdits(savingJsonRef.current, postingJsonRef.current, serialized);
      if (!shouldSendEdits(savedJsonRef.current, serialized, inflight, keepalive, autosaveUncertainRef.current)) return;
      savingJsonRef.current = serialized;
      showStatus();
      revRef.current += 1;
      send("PUT", { edits: payload, tab: tabRef.current, rev: revRef.current }, keepalive)
        .then((r) => {
          if (savingJsonRef.current !== serialized) return;
          savingJsonRef.current = null;
          if (!r.ok) {
            setAutosaveError(r.status === 409 ? STALE : "Autosave failed. Your latest changes are not saved yet.");
            showStatus();
            return;
          }
          // The server now holds this payload. If the edits moved on, even back
          // to what was saved before it, send them.
          const latest = JSON.stringify(editsRef.current);
          setAutosaveError(null);
          savedJsonRef.current = serialized;
          autosaveUncertainRef.current = false;
          if (latest !== serialized) putEdits(editsRef.current, keepalive);
          showStatus();
        })
        .catch(() => {
          if (savingJsonRef.current === serialized) savingJsonRef.current = null;
          // The response was lost, so the server may already hold this payload.
          // Do not send again from here. The next edit or page exit does.
          autosaveUncertainRef.current = true;
          setAutosaveError("Autosave failed. Is the dashboard still running?");
          showStatus();
        });
    },
    [showStatus, send],
  );

  useEffect(() => {
    const flush = () => putEdits(editsRef.current, true);
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [putEdits]);

  useEffect(() => {
    const serialized = JSON.stringify(edits);
    const sameAsSaved = !autosaveUncertainRef.current && serialized === savedJsonRef.current;
    if (sameAsSaved || serialized === savingJsonRef.current || serialized === postingJsonRef.current) return;
    setSave((s) => (s.kind === "saved" || s.kind === "outdated" ? { kind: "idle" } : s));
    const timer = setTimeout(() => putEdits(edits, false), 500);
    return () => clearTimeout(timer);
  }, [edits, putEdits]);

  const editsJson = JSON.stringify(edits);
  const editStatus = editSaveStatus(savedJsonRef.current, editsJson, savingJsonRef.current, postingJsonRef.current, autosaveUncertainRef.current, pdfRejected);

  const saveForApply = useCallback(async (sent: StudioEdits = editsRef.current) => {
    statusEpoch.current += 1;
    const epoch = statusEpoch.current;
    const publishStatus = (next: SaveState) => {
      if (ownsStatus(epoch, statusEpoch.current)) setSave(next);
    };
    const publishRejected = (rejected: boolean) => {
      if (ownsStatus(epoch, statusEpoch.current)) setPdfRejected(rejected);
    };
    publishStatus({ kind: "saving", label: "Starting the CV rebuild", percent: 2 });
    let finished = false;
    const readProgress = async () => {
      try {
        const response = await fetch(`/api/cv-studio/${encodeURIComponent(n)}?progress=1`, { cache: "no-store" });
        if (!response.ok || finished) return;
        const progress = (await response.json()) as { active?: boolean; label?: string; percent?: number };
        if (typeof progress.label === "string" && typeof progress.percent === "number") {
          publishStatus({ kind: "saving", label: progress.label, percent: Math.max(0, Math.min(100, progress.percent)) });
        }
      } catch {
        // The save request remains authoritative. A missed progress poll does
        // not interrupt PDF generation.
      }
    };
    void readProgress();
    const progressTimer = window.setInterval(() => void readProgress(), 400);
    const serialized = JSON.stringify(sent);
    // Save for apply writes this payload before it renders. Undo can put the
    // screen back while the request is still out, and the page-exit flush has
    // to see that payload or it will skip the restored edits.
    postingJsonRef.current = serialized;
    try {
      revRef.current += 1;
      const r = await send("POST", { op: "save", edits: sent, tab: tabRef.current, rev: revRef.current });
      const body = (await r.json()) as { pdf?: string; indexed?: boolean; warnings?: string[]; edits?: StudioEdits; verdict?: { score: string; decision: string }; error?: string; superseded?: boolean };
      finished = true;
      const wrote = postWroteEdits(r.status, body.superseded === true, body.error);
      const published = body.edits ?? sent;
      const publishedJson = JSON.stringify(published);
      // Drop the in-flight Save for apply before the follow-up PUT. Otherwise
      // the same payload looks like it is already on the wire and is skipped.
      if (postingJsonRef.current === serialized) postingJsonRef.current = null;
      if (body.edits && publishedJson !== serialized && latestEdits.current === sent) {
        recordEdit({ type: "replace", edits: published });
      }
      if (wrote) {
        savedJsonRef.current = publishedJson;
        autosaveUncertainRef.current = false;
        setAutosaveError(null);
      }
      if (shouldPutAfterPost(wrote, publishedJson, JSON.stringify(editsRef.current))) putEdits(editsRef.current, false);
      if (body.superseded) {
        publishStatus({ kind: "failed", error: "A newer edit was saved while this one was sending. Save again to export the latest." });
        return;
      }
      if (!r.ok || !body.pdf) {
        publishRejected(true);
        publishStatus({ kind: "failed", error: SAVE_ERRORS[body.error ?? ""] ?? body.error ?? "Saving failed." });
      } else if (latestEdits.current !== published) {
        publishRejected(false);
        publishStatus({ kind: "outdated", pdf: body.pdf });
      } else {
        publishRejected(false);
        publishStatus({ kind: "saved", pdf: body.pdf, indexed: body.indexed === true, warnings: body.warnings ?? [], verdict: body.verdict });
      }
    } catch {
      finished = true;
      // The response never arrived. The server may already have stored this
      // payload. Send the screen even when it still matches that payload, so a
      // later undo is measured against the write that may have landed.
      putEdits(editsRef.current, true);
      if (postingJsonRef.current === serialized) postingJsonRef.current = null;
      publishStatus({ kind: "failed", error: "Saving failed. Is the dashboard still running?" });
    } finally {
      finished = true;
      window.clearInterval(progressTimer);
    }
  }, [putEdits, recordEdit, send]);

  useEffect(() => {
    const undoShortcut = (event: KeyboardEvent) => {
      if (!isStudioUndoKey(event)) return;
      const target = event.target;
      if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement || (target instanceof HTMLElement && target.isContentEditable)) return;
      event.preventDefault();
      undo();
    };
    window.addEventListener("keydown", undoShortcut);
    return () => window.removeEventListener("keydown", undoShortcut);
  }, [undo]);

  const resetStudio = useCallback(() => {
    statusEpoch.current += 1;
    const epoch = statusEpoch.current;
    recordEdit({ type: "reset" });
    setSave({ kind: "idle" });
    void send("POST", { op: "restore-full-pdf" }).then(async (r) => {
      if (!ownsStatus(epoch, statusEpoch.current)) return;
      if (!r.ok) throw new Error("restore-full-pdf failed");
      const body = (await r.json().catch(() => ({}))) as { restored?: boolean; reason?: string };
      if (!ownsStatus(epoch, statusEpoch.current)) return;
      if (body.reason === "missing") {
        setSave({ kind: "failed", error: "Reset cleared the preview. Apply still has the shortened PDF, because the full PDF is not on disk." });
        return;
      }
      setPdfRejected(false);
      setSave({ kind: "idle" });
    }).catch(() => {
      if (!ownsStatus(epoch, statusEpoch.current)) return;
      setSave({ kind: "failed", error: "Reset cleared the preview. Apply may still have the shortened PDF." });
    });
  }, [recordEdit, send]);

  const changed = doc.sections.flatMap((s) => s.items.flatMap((i) => i.bullets)).filter((b) => b.change !== "same").length;
  const pdfHref = `/api/cv-pdf?n=${encodeURIComponent(data.reportNum)}`;

  return (
    <>
      <header className="mt-4 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-xs uppercase tracking-[0.18em] text-faint">CV Studio</p>
          <h1 className="mt-1 font-display text-3xl tracking-tight text-landing">{data.company}</h1>
          <p className="mt-1 text-sm text-muted">
            {changed} {changed === 1 ? "change" : "changes"} from your base CV. Review each one, then save the version you will send.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented label="Length" value={edits.preset.length} options={[["full", "Full"], ["one-page", "One page"]]} onChange={(v) => recordEdit({ type: "preset", preset: { length: v as "full" | "one-page" } })} />
          <Segmented label="Tone" value={edits.preset.tone} options={[["tailored", "Tailored"], ["conservative", "Conservative"]]} onChange={(v) => recordEdit({ type: "preset", preset: { tone: v as "tailored" | "conservative" } })} />
          <button type="button" onClick={undo} disabled={!canUndo} className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs text-muted transition-colors hover:border-brand/40 hover:text-brand-text disabled:opacity-40">
            <Undo2 className="size-3.5" /> Undo
          </button>
          <button type="button" onClick={resetStudio} className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs text-muted transition-colors hover:border-brand/40 hover:text-brand-text">
            <RotateCcw className="size-3.5" /> Reset
          </button>
          <p role="status" className="text-xs text-muted">{editStatus}</p>
          <button
            onClick={() => saveForApply()}
            disabled={save.kind === "saving" || coverageReview.kind === "running"}
            className="inline-flex items-center gap-1.5 rounded-full bg-brand px-4 py-1.5 text-sm font-medium text-brand-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
          >
            {save.kind === "saving" ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />} Save for apply
          </button>
        </div>
      </header>

      {save.kind === "saving" && (
        <div className="mt-4 rounded-xl border border-brand/30 bg-brand-soft/50 px-4 py-3" role="status" aria-live="polite">
          <div className="flex items-center justify-between gap-4 text-sm">
            <span className="font-medium text-foreground">{save.label}</span>
            <span className="font-mono text-xs text-muted">{save.percent}%</span>
          </div>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted/20" role="progressbar" aria-label="CV rebuild progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={save.percent}>
            <div className="h-full rounded-full bg-brand transition-[width] duration-300" style={{ width: `${save.percent}%` }} />
          </div>
        </div>
      )}

      {data.stale && <Notice tone="warn">This CV was regenerated since your last visit, so earlier edits were cleared.</Notice>}
      {!data.hasBase && <Notice tone="warn">No cv.md found, so changes cannot be compared with your base CV.</Notice>}
      {save.kind === "saved" && (
        <Notice tone={save.indexed ? "ok" : "warn"}>
          {save.indexed ? (
            <>
              Saved. Apply now uploads this version.{" "}
              <a href={pdfHref} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium underline">
                <FileText className="size-3.5" /> Open {save.pdf}
              </a>{" "}
              <CvPdfFileActions viewHref={pdfHref} className="inline-flex items-center gap-1 font-medium underline" />
            </>
          ) : (
            <>Saved {save.pdf}, but data/pdf-index.tsv was not updated, so Apply still uploads the earlier PDF.</>
          )}
          {save.warnings.filter((w) => !/cv-facts\.json/.test(w)).map((w) => (
            <span key={w} className="mt-1 block text-xs opacity-80">{w}</span>
          ))}
          {save.verdict && <span className="mt-1 block text-xs opacity-80">Verdict refreshed to {save.verdict.score} · {save.verdict.decision}.</span>}
        </Notice>
      )}
      {save.kind === "outdated" && (
        <Notice tone="warn">Saved {save.pdf} from the CV as it was when you clicked Save. You changed it since, so Save for apply again before you apply.</Notice>
      )}
      {save.kind === "failed" && <Notice tone="error">{save.error}</Notice>}
      {autosaveError && <Notice tone="error">{autosaveError}</Notice>}

      <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)]">
        <div className="space-y-4">
          <CoverageMeter coverage={resolved.coverage} dropped={dropped} onImprove={findCoverageImprovements} improving={coverageReview.kind === "running"} saving={save.kind === "saving"} />
          {coverageReview.kind === "failed" && <Notice tone="error">{coverageReview.error}</Notice>}
          {coverageReview.kind === "ready" && (
            <section aria-label="Keyword suggestions" className="rounded-2xl border border-border bg-surface/40 p-4 text-sm">
              <h2 className="font-medium text-foreground">ATS score result</h2>
              <p className="mt-1 text-sm text-foreground">
                {coverageReview.before}/{coverageReview.total} → <strong>{coverageReview.after}/{coverageReview.total}</strong>
                {coverageReview.suggestions.length > 0 ? ` · Added ${coverageReview.suggestions.reduce((total, item) => total + item.added.length, 0)} supported matches.` : " · No further supported matches were found."}
              </p>
              {coverageReview.warning && <p className="mt-1 text-xs text-muted">{coverageReview.warning}</p>}
              {coverageReview.suggestions.length ? <>
                {coverageReview.suggestions.map(suggestion => (
                  <div key={suggestion.id} className="mt-3 space-y-1 border-t border-border pt-3">
                    <p className="font-medium">{suggestion.role} · {suggestion.added.join(", ")}</p>
                    <p className="text-xs text-muted">Previous wording · {suggestion.before}</p>
                    <p className="text-foreground">{suggestion.text}</p>
                    <p className="text-xs text-muted">
                      {suggestion.basis === "logical" ? "Logical task anchored to" : "Direct evidence from"} <a href="/cv" target="_blank" rel="noreferrer" className="underline">Master CV</a> · {suggestion.evidence}
                    </p>
                    {suggestion.rationale && <p className="text-xs text-muted">Validation · {suggestion.rationale}</p>}
                  </div>
                ))}
              </> : <p className="mt-2 text-xs text-muted">The CV already uses the strongest available role matches.</p>}
              {coverageReview.remaining.length > 0 && (
                <p className="mt-3 border-t border-border pt-3 text-xs text-muted">
                  Terms still being reviewed: {coverageReview.remaining.join(", ")}.
                </p>
              )}
              <button type="button" onClick={() => setCoverageReview({ kind: "idle" })} className="ms-2 mt-3 rounded-full border border-border px-3 py-1 text-xs">Dismiss</button>
            </section>
          )}
          {arrange(doc.sections, edits.order.root).map((s, k, all) => (
            <SectionCard key={s.id} n={n} section={s} edits={edits} hidden={resolved.view.hidden} dispatch={recordEdit} siblings={all.map((x) => x.id)} first={k === 0} last={k === all.length - 1} />
          ))}
        </div>
        <div className="lg:sticky lg:top-4 lg:self-start">
          <CvPreview html={html} />
        </div>
      </div>
    </>
  );
}

function Segmented({ label, value, options, onChange }: { label: string; value: string; options: [string, string][]; onChange: (v: string) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-full border border-border p-0.5">
      {options.map(([v, text]) => (
        <button
          key={v}
          role="radio"
          aria-checked={value === v}
          onClick={() => onChange(v)}
          className={cn("rounded-full px-3 py-1 text-xs transition-colors", value === v ? "bg-brand-soft font-medium text-brand-text" : "text-muted hover:text-foreground")}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

function Notice({ tone, children }: { tone: "ok" | "warn" | "error"; children: React.ReactNode }) {
  const styles = {
    ok: "border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300",
    warn: "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300",
    error: "border-red-500/40 bg-red-500/10 text-red-800 dark:text-red-300",
  }[tone];
  return <div role={tone === "error" ? "alert" : "status"} className={cn("mt-4 rounded-xl border px-4 py-2.5 text-sm", styles)}>{children}</div>;
}
