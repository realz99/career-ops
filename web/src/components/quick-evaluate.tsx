"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Loader2, Plus, Sparkles } from "lucide-react";
import { useJobs } from "@/components/jobs/job-store";
import { CostBadge } from "@/components/cost/cost-badge";
import { EvaluationOptions, useEvaluationOptions } from "@/components/evaluation-options";
import { FULL_EVALUATION } from "@/lib/evaluation-options.mjs";
import { parseEvaluationPosting } from "@/lib/evaluation-posting.mjs";
import { usePipeline } from "@/components/pipeline/pipeline-provider";
import { JobProgress } from "@/components/jobs/job-progress";
import { PasteJobForm } from "@/components/paste-job-form";
import { ADD_JOB_TABS, tabForKey } from "@/lib/paste-job.mjs";
import {
  QUICK_EVALUATE_DRAFT_KEY,
  clearDraft,
  quickEvaluateDraftFrom,
  readDraft,
  sessionStorageOrNull,
  writeDraft,
} from "@/lib/paste-draft.mjs";

const URL_HINT = "Paste a full job-posting URL (https://…).";

const TAB_LABELS = { link: "Link", paste: "Paste text" } as const;
type AddJobTab = keyof typeof TAB_LABELS;

// Auto-pipeline, one click: paste a job URL → fire a real evaluation worker
// (the same kind:"evaluate" that runs modes/oferta.md + writes the A–F report +
// tracker row). The worker pills + assistant cards show progress.
//
// "Add to pipeline" is the other answer to a pasted URL: record it in the Inbox
// (data/pipeline.md, plus jds/ when a JD is pasted) through the core's
// capture-jd.mjs and do nothing else — no worker, no tokens. It never calls
// startJob; Evaluate stays a separate, deliberate click.
//
// The Link tab carries the fork's description box: it is scored when the
// evaluator must work from text, saved with "Add to pipeline", and prefilled
// when Copilot hands an advert over via #copilot=<uuid>. The Paste text tab is
// upstream's form for a job description with no URL at all.
export function QuickEvaluate() {
  const { startJob, jobs } = useJobs();
  const { refetch } = usePipeline();
  const [url, setUrl] = useState("");
  const [description, setDescription] = useState("");
  const [jobId, setJobId] = useState<string | null>(null);
  const [hint, setHint] = useState("");
  const [hintLink, setHintLink] = useState(false);
  const [captureTitle, setCaptureTitle] = useState<string | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [saving, setSaving] = useState(false);
  const { sections, setSections } = useEvaluationOptions();
  const [tab, setTab] = useState<AddJobTab>("link");
  const [draftReady, setDraftReady] = useState(false);
  const tabRefs = useRef<Record<AddJobTab, HTMLButtonElement | null>>({ link: null, paste: null });
  const tabsId = useId();
  const activeJob = jobs.find((job) => job.id === jobId);
  const status = activeJob?.status;
  const running = status === "running";

  function say(text: string, link = false) {
    setHint(text);
    setHintLink(link);
  }

  useEffect(() => {
    const id = /^#copilot=([\da-f-]{36})$/i.exec(window.location.hash)?.[1];
    if (!id) return;
    function requestDraft() {
      window.postMessage({ type: "career-ops:request-draft", id }, window.location.origin);
    }
    function receiveDraft(event: MessageEvent) {
      if (event.source !== window || event.origin !== window.location.origin || event.data?.type !== "career-ops:posting-draft" || event.data.id !== id) return;
      const draft = event.data.posting;
      const posting = parseEvaluationPosting(draft?.url, draft?.description);
      if (!posting.ok || !posting.url || !posting.description) return;
      cleanup();
      setTab("link");
      setUrl(posting.url);
      setDescription(posting.description);
      setCaptureTitle(typeof draft.title === "string" ? draft.title.slice(0, 240) : "");
      say("Advert received from Copilot. Review it before saving or evaluating.");
    }
    function cleanup() {
      window.clearInterval(poll);
      window.clearTimeout(timeout);
      window.removeEventListener("message", receiveDraft);
    }
    const poll = window.setInterval(requestDraft, 300);
    const timeout = window.setTimeout(() => {
      cleanup();
      say("The Copilot draft was unavailable. Reopen it from the extension or paste the advert here.");
    }, 10_000);
    window.addEventListener("message", receiveDraft);
    requestDraft();
    return cleanup;
  }, []);

  // Restore an unsaved paste after a browser refresh. sessionStorage is
  // per-tab and transient: it is input, not a second copy of the saved advert.
  useEffect(() => {
    const draft = quickEvaluateDraftFrom(readDraft(sessionStorageOrNull(), QUICK_EVALUATE_DRAFT_KEY));
    if (draft) {
      setUrl(draft.url);
      setDescription(draft.description);
      setCaptureTitle(draft.captureTitle);
      setTab(draft.tab);
    }
    setDraftReady(true);
  }, []);

  // Keep the draft current on every edit and tab switch. Once the form clears
  // after a successful capture or evaluation, the empty draft is removed too.
  useEffect(() => {
    if (!draftReady) return;
    const storage = sessionStorageOrNull();
    const draft = quickEvaluateDraftFrom({ url, description, captureTitle, tab });
    if (!draft) {
      clearDraft(storage, QUICK_EVALUATE_DRAFT_KEY);
      return;
    }
    writeDraft(storage, QUICK_EVALUATE_DRAFT_KEY, draft);
  }, [draftReady, url, description, captureTitle, tab]);

  useEffect(() => {
    if (status !== "done") return;
    setUrl("");
    setDescription("");
    setJobId(null);
    setCaptureTitle(null);
  }, [status]);

  function run() {
    if (running) return;
    const posting = parseEvaluationPosting(url, description);
    if (!posting.ok) {
      say(posting.error);
      return;
    }
    const id = startJob({
      title: posting.description ? "Evaluate · pasted job description" : "Evaluate · pasted URL",
      subtitle: posting.url || undefined,
      kind: "evaluate",
      input: posting.url,
      jobDescription: posting.description || undefined,
      page: "/",
      evaluationSections: sections,
    });
    setJobId(id);
    say("");
  }

  async function capture() {
    const u = url.trim();
    if (!/^https?:\/\//i.test(u)) {
      say(URL_HINT);
      return;
    }
    setCapturing(true);
    try {
      const res = await fetch("/api/pipeline/capture", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: u, text: description }),
      });
      const data = (await res.json().catch(() => null)) as
        | { ok: true; appended: boolean; duplicate: boolean; hasText: boolean }
        | { ok: false; error?: string }
        | null;
      if (!data || !data.ok) {
        say((data && !data.ok && data.error) || "Could not add it to the pipeline.");
        return;
      }
      // A duplicate wrote nothing, so it must clear nothing: the pasted
      // advert is still there to be evaluated or pasted over.
      if (data.duplicate) {
        say("Already in your pipeline — nothing changed.", true);
        return;
      }
      setUrl("");
      setDescription("");
      setCaptureTitle(null);
      setJobId(null);
      say(`Added to pipeline — not evaluated${data.hasText ? ", job description saved" : ""}.`, true);
    } catch {
      say("Could not reach career-ops to add it to the pipeline.");
    } finally {
      setCapturing(false);
    }
  }

  async function saveCapture() {
    setSaving(true);
    try {
      const response = await fetch("/api/capture", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, title: captureTitle, description }),
      });
      const result = await response.json();
      say(response.ok
        ? result.duplicate && !result.savedDescription ? "This advert is already in the Pipeline." : "Advert saved to the Pipeline."
        : result.error || "Could not save the advert.");
      if (response.ok) refetch();
    } catch {
      say("Could not save the advert. Try again.");
    } finally {
      setSaving(false);
    }
  }

  // Each tab owns its own form/status. Clear the Link flow's hint when leaving
  // it, so its validation error cannot outlive the panel and sit beside the
  // Paste form's unrelated status.
  function selectTab(next: AddJobTab) {
    setTab(next);
    if (hint) say("");
  }

  // WAI-ARIA tabs: one tab stop, arrows (and Home/End) move and select.
  function onTabKey(e: React.KeyboardEvent<HTMLButtonElement>) {
    const next = tabForKey(tab, e.key);
    if (!next) return;
    e.preventDefault();
    selectTab(next);
    tabRefs.current[next]?.focus();
  }

  return (
    <div className="mt-7">
      <div role="tablist" aria-label="Add a job by" className="mb-2 inline-flex rounded-full border border-border bg-surface/70 p-0.5">
        {ADD_JOB_TABS.map((t) => (
          <button
            key={t}
            ref={(el) => {
              tabRefs.current[t] = el;
            }}
            type="button"
            role="tab"
            id={`${tabsId}-tab-${t}`}
            aria-selected={tab === t}
            aria-controls={`${tabsId}-panel-${t}`}
            tabIndex={tab === t ? 0 : -1}
            onClick={() => selectTab(t)}
            onKeyDown={onTabKey}
            className={`rounded-full px-3 py-1 text-xs font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand ${tab === t ? "bg-brand text-brand-foreground" : "text-muted hover:text-foreground"}`}
          >
            {TAB_LABELS[t]}
          </button>
        ))}
      </div>
      {/* Both panels stay mounted (hidden, not removed) so switching tabs
          keeps what was typed and never drops an in-flight save. */}
      <div role="tabpanel" id={`${tabsId}-panel-link`} aria-labelledby={`${tabsId}-tab-link`} hidden={tab !== "link"}>
        {captureTitle !== null && <p className="mb-2 text-sm font-medium text-foreground">{captureTitle || "Advert from Copilot"}</p>}
        <div className="flex max-w-xl items-center gap-2 rounded-full border border-border bg-surface/70 py-1.5 pl-4 pr-1.5 shadow-sm focus-within:border-brand/50">
          <Sparkles className="size-4 shrink-0 text-brand-text/70" />
          <input
            aria-label="Job posting URL"
            disabled={running}
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              if (hint) say("");
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !capturing) run();
            }}
            placeholder="Paste a job URL to evaluate…"
            // Read-only while a capture is in flight: its success clears both
            // fields, which would otherwise erase a posting typed meanwhile.
            readOnly={capturing}
            className="min-w-0 flex-1 bg-transparent py-1.5 text-sm outline-none placeholder:text-faint"
          />
          <button
            type="button"
            onClick={capture}
            disabled={capturing || running}
            title="Saves the posting to your Inbox. No evaluation, no tokens. Evaluate it later from the Pipeline."
            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border px-3 py-1.5 text-sm font-medium text-foreground transition-colors hover:border-brand/40 hover:text-brand-text disabled:opacity-60"
          >
            {capturing ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
            <span className="max-sm:sr-only">Add to pipeline</span>
          </button>
          <button
            type="button"
            onClick={run}
            disabled={running || capturing}
            className="shrink-0 rounded-full bg-brand px-4 py-1.5 text-sm font-medium text-brand-foreground transition-colors hover:bg-brand-200 disabled:opacity-50"
          >
            Evaluate
          </button>
        </div>
        <div className="mt-3 max-w-xl">
          <label htmlFor="quick-job-description" className="text-sm font-medium text-foreground">Job description <span className="font-normal text-muted">(optional with a URL)</span></label>
          <textarea
            id="quick-job-description"
            aria-describedby="quick-job-description-help"
            disabled={running}
            value={description}
            onChange={(e) => {
              setDescription(e.target.value);
              if (hint) say("");
            }}
            rows={4}
            placeholder="Paste the full job description here…"
            readOnly={capturing}
            className="mt-1.5 w-full resize-y rounded-xl border border-border bg-surface/70 px-3 py-2 text-sm outline-none placeholder:text-faint focus:border-brand/50"
          />
          <p id="quick-job-description-help" className="text-xs text-muted">Use this for sites the evaluator can’t read. Pasted text is used for scoring and saved with “Add to pipeline”.</p>
        </div>
        {captureTitle !== null && <button type="button" onClick={saveCapture} disabled={running || saving || !url.trim() || !description.trim()} className="mt-2 rounded-lg border border-border px-3 py-1.5 text-sm text-foreground disabled:opacity-50">{saving ? "Saving…" : "Save to Pipeline"}</button>}
      </div>
      <div role="tabpanel" id={`${tabsId}-panel-paste`} aria-labelledby={`${tabsId}-tab-paste`} hidden={tab !== "paste"}>
        <PasteJobForm evaluationSections={sections} />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
        <CostBadge kind="spend" size="xs" />
        <span className="text-xs text-faint">Evaluation runs on your own AI — your key, your machine.</span>
        <span className="text-xs text-faint">Add to pipeline only saves it: no evaluation, no tokens.</span>
      </div>
      <details className="mt-3 max-w-xl">
        <summary className="cursor-pointer text-xs text-brand-text">Evaluation options · {sections.length === FULL_EVALUATION.length ? "full evaluation" : `${sections.length} optional sections`}</summary>
        <div className="mt-3"><EvaluationOptions sections={sections} onChange={setSections} /></div>
      </details>
      {tab === "link" && running && activeJob && (
        <div className="mt-3 max-w-xl rounded-xl border border-border bg-surface/50 px-3 py-2.5">
          <JobProgress job={activeJob} />
          <p role="status" className="mt-1.5 text-xs text-muted">{activeJob.steps.at(-1)?.label || "Starting evaluation…"}</p>
        </div>
      )}
      {tab === "link" && !running && (
        <p role="status" className="mt-1 text-xs text-muted">
          {activeJob && activeJob.status !== "done" ? activeJob.steps.at(-1)?.label || hint : hint}
          {hintLink && hint && (
            <>
              {" "}
              <a href="/pipeline" className="text-brand-text hover:underline">Open the pipeline</a>
            </>
          )}
        </p>
      )}
    </div>
  );
}
