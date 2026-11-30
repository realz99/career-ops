"use client";

import { useEffect, useState } from "react";
import { Sparkles } from "lucide-react";
import { useJobs } from "@/components/jobs/job-store";
import { CostBadge } from "@/components/cost/cost-badge";
import { EvaluationOptions, useEvaluationOptions } from "@/components/evaluation-options";
import { FULL_EVALUATION } from "@/lib/evaluation-options.mjs";
import { parseEvaluationPosting } from "@/lib/evaluation-posting.mjs";
import { usePipeline } from "@/components/pipeline/pipeline-provider";
import { JobProgress } from "@/components/jobs/job-progress";

export function QuickEvaluate() {
  const { startJob, jobs } = useJobs();
  const { refetch } = usePipeline();
  const [url, setUrl] = useState("");
  const [description, setDescription] = useState("");
  const [jobId, setJobId] = useState<string | null>(null);
  const [hint, setHint] = useState("");
  const [captureTitle, setCaptureTitle] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const { sections, setSections } = useEvaluationOptions();
  const activeJob = jobs.find((job) => job.id === jobId);
  const status = activeJob?.status;
  const running = status === "running";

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
      setUrl(posting.url);
      setDescription(posting.description);
      setCaptureTitle(typeof draft.title === "string" ? draft.title.slice(0, 240) : "");
      setHint("Advert received from Copilot. Review it before saving or evaluating.");
    }
    function cleanup() {
      window.clearInterval(poll);
      window.clearTimeout(timeout);
      window.removeEventListener("message", receiveDraft);
    }
    const poll = window.setInterval(requestDraft, 300);
    const timeout = window.setTimeout(() => {
      cleanup();
      setHint("The Copilot draft was unavailable. Reopen it from the extension or paste the advert here.");
    }, 10_000);
    window.addEventListener("message", receiveDraft);
    requestDraft();
    return cleanup;
  }, []);

  useEffect(() => {
    if (status !== "done") return;
    setUrl("");
    setDescription("");
    setJobId(null);
    setCaptureTitle(null);
  }, [status]);

  async function saveCapture() {
    setSaving(true);
    try {
      const response = await fetch("/api/capture", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, title: captureTitle, description }),
      });
      const result = await response.json();
      setHint(response.ok
        ? result.duplicate && !result.savedDescription ? "This advert is already in the Pipeline." : "Advert saved to the Pipeline."
        : result.error || "Could not save the advert.");
      if (response.ok) refetch();
    } catch {
      setHint("Could not save the advert. Try again.");
    } finally {
      setSaving(false);
    }
  }

  function run() {
    if (running) return;
    const posting = parseEvaluationPosting(url, description);
    if (!posting.ok) {
      setHint(posting.error);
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
    setHint("");
  }

  return (
    <div className="mt-7">
      {captureTitle !== null && <p className="mb-2 text-sm font-medium text-foreground">{captureTitle || "Advert from Copilot"}</p>}
      <div className="flex max-w-xl items-center gap-2 rounded-full border border-border bg-surface/70 py-1.5 pl-4 pr-1.5 shadow-sm focus-within:border-brand/50">
        <Sparkles className="size-4 shrink-0 text-brand-text/70" />
        <input
          aria-label="Job posting URL"
          disabled={running}
          value={url}
          onChange={(e) => {
            setUrl(e.target.value);
            if (hint) setHint("");
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") run();
          }}
          placeholder="Paste a job URL to evaluate…"
          className="min-w-0 flex-1 bg-transparent py-1.5 text-sm outline-none placeholder:text-faint"
        />
        <button
          onClick={run}
          disabled={running}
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
            if (hint) setHint("");
          }}
          rows={4}
          placeholder="Paste the full job description here…"
          className="mt-1.5 w-full resize-y rounded-xl border border-border bg-surface/70 px-3 py-2 text-sm outline-none placeholder:text-faint focus:border-brand/50"
        />
        <p id="quick-job-description-help" className="text-xs text-muted">Use this for sites the evaluator can’t read. Pasted text is used for scoring and the URL is saved as a reference.</p>
      </div>
      {captureTitle !== null && <button type="button" onClick={saveCapture} disabled={running || saving || !url.trim() || !description.trim()} className="mt-2 rounded-lg border border-border px-3 py-1.5 text-sm text-foreground disabled:opacity-50">{saving ? "Saving…" : "Save to Pipeline"}</button>}
      <div className="mt-2 flex items-center gap-2">
        <CostBadge kind="spend" size="xs" />
        <span className="text-xs text-faint">Evaluation runs on your own AI — your key, your machine.</span>
      </div>
      <details className="mt-3 max-w-xl">
        <summary className="cursor-pointer text-xs text-brand-text">Evaluation options · {sections.length === FULL_EVALUATION.length ? "full evaluation" : `${sections.length} optional sections`}</summary>
        <div className="mt-3"><EvaluationOptions sections={sections} onChange={setSections} /></div>
      </details>
      {running && activeJob && (
        <div className="mt-3 max-w-xl rounded-xl border border-border bg-surface/50 px-3 py-2.5">
          <JobProgress job={activeJob} />
          <p role="status" className="mt-1.5 text-xs text-muted">{activeJob.steps.at(-1)?.label || "Starting evaluation…"}</p>
        </div>
      )}
      {!running && (
        <p role="status" className="mt-1 text-xs text-muted">
          {activeJob && activeJob.status !== "done" ? activeJob.steps.at(-1)?.label || hint : hint}
        </p>
      )}
    </div>
  );
}
