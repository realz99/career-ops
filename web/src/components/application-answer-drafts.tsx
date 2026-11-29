"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { Copy, ListChecks, Loader2 } from "lucide-react";
import { CostBadge } from "@/components/cost/cost-badge";
import { answerWordCount, MAX_QUESTION_TEXT, parseWrittenQuestions, type WrittenAnswer } from "@/lib/apply/written-answers.mjs";
import { resolveCliId } from "@/lib/saved-cli";

const fieldClass = "rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus:border-brand/50 focus:outline-none";

export function ApplicationAnswerDrafts({ application, suggested }: { application: string; suggested: string[] }) {
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [questions, setQuestions] = useState(() => suggested.join("\n"));
  const [wordLimit, setWordLimit] = useState("");
  const [star, setStar] = useState(suggested.length > 0);
  const [drafts, setDrafts] = useState<WrittenAnswer[] | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [copied, setCopied] = useState("");
  const inFlight = useRef(false);

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    setError("");
    setNotice("");
    setCopied("");
    const limit = wordLimit.trim() === "" ? null : Number(wordLimit);
    const parsed = parseWrittenQuestions(questions, limit);
    if (!parsed.questions) {
      setError(parsed.error ?? "Enter your application questions.");
      return;
    }
    inFlight.current = true;
    setWorking(true);
    try {
      const cliId = await resolveCliId();
      if (!cliId) throw new Error("Choose an installed AI CLI in Config to draft answers.");
      const response = await fetch(`/api/apply/written-answers/${encodeURIComponent(application)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cliId, questions, wordLimit: limit, star }),
        signal: AbortSignal.timeout(145_000),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !Array.isArray(result?.drafts)) {
        throw new Error(result?.error || "Career Ops could not draft answers. Try again.");
      }
      setDrafts(result.drafts);
      setNotice(result.notice ?? "");
    } catch (cause) {
      setError(cause instanceof Error && cause.name !== "TimeoutError" ? cause.message : "Drafting timed out. Try fewer questions at once.");
    } finally {
      inFlight.current = false;
      setWorking(false);
    }
  }

  async function copy(draft: WrittenAnswer) {
    try {
      await navigator.clipboard.writeText(draft.answer.trim());
      setCopied(draft.id);
    } catch {
      setError("Could not copy. Select the answer text to copy it manually.");
    }
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls={panelId}
        className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1 text-xs font-medium text-muted transition-colors hover:border-brand/40 hover:text-brand-text max-sm:min-h-[44px]">
        <ListChecks aria-hidden className="size-3.5" /> Draft application answers
      </button>
      {open && (
        <section id={panelId} aria-label="Application answers" className="basis-full space-y-4 rounded-2xl border border-border bg-surface/50 p-4">
          <form onSubmit={generate} className="space-y-3">
            <label className="block text-sm font-medium">
              Application questions
              <span className="mt-1 block text-xs font-normal text-muted">
                {suggested.length > 0 && "Behaviours from the saved advert are filled in. "}
                Enter one question per line. Add “(150 words)” to set that question’s limit.
              </span>
              <textarea className={`${fieldClass} mt-1 w-full`} rows={4} required maxLength={MAX_QUESTION_TEXT}
                placeholder="Describe a time you improved the quality of a service."
                value={questions} disabled={working} onChange={(event) => setQuestions(event.target.value)} />
            </label>
            <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
              <label className="flex items-center gap-2 text-sm">
                Shared word limit (optional)
                <input type="number" min={1} step={1} value={wordLimit} disabled={working}
                  onChange={(event) => setWordLimit(event.target.value)} className={`${fieldClass} w-24`} />
              </label>
              <label className="flex min-h-9 items-center gap-2 text-sm">
                <input type="checkbox" checked={star} disabled={working} onChange={(event) => setStar(event.target.checked)} />
                Use STAR structure
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="submit" disabled={working} className="inline-flex items-center gap-1.5 rounded-full bg-brand px-3 py-1.5 text-xs font-medium text-brand-foreground hover:bg-brand-200 disabled:opacity-50 max-sm:min-h-[44px]">
                {working && <Loader2 aria-hidden className="size-3.5 motion-safe:animate-spin" />}
                {working ? "Drafting from your CV and profile…" : "Draft answers"}
              </button>
              <CostBadge kind="spend" size="xs" />
            </div>
          </form>
          {working && <p role="status" className="sr-only">Drafting from your CV and profile.</p>}
          {error && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{error}</p>}
          {notice && <p role="status" className="text-sm text-muted">{notice}</p>}
          {drafts && (
            <div className="space-y-3" aria-label="Draft answers to review">
              <p className="text-sm text-muted">Review each draft for accuracy before you copy it into the form.</p>
              {drafts.map((draft) => {
                const count = answerWordCount(draft.answer);
                const overBy = draft.wordLimit === null ? 0 : Math.max(0, count - draft.wordLimit);
                return (
                  <div key={draft.id} className="rounded-xl border border-border p-3">
                    <label className="block text-sm font-medium">
                      {draft.label}
                      <textarea value={draft.answer} rows={7} disabled={working}
                        className={`${fieldClass} mt-2 w-full`}
                        aria-describedby={`${panelId}-${draft.id}-count`}
                        onChange={(event) => {
                          const answer = event.target.value;
                          setDrafts((current) => current?.map((row) => row.id === draft.id ? { ...row, answer } : row) ?? null);
                          setCopied("");
                        }} />
                    </label>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p id={`${panelId}-${draft.id}-count`} className={`text-xs ${overBy > 0 ? "text-red-700 dark:text-red-400" : "text-muted"}`}>
                        {count}{draft.wordLimit === null ? "" : ` / ${draft.wordLimit}`} words{overBy > 0 ? ` · Cut ${overBy} to copy` : ""}
                      </p>
                      <button type="button" disabled={working || !count || overBy > 0} onClick={() => void copy(draft)}
                        aria-label={`${copied === draft.id ? "Copied" : "Copy answer for"} ${draft.label}`}
                        className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1 text-xs font-medium text-muted hover:text-brand-text disabled:opacity-50 max-sm:min-h-[44px]">
                        <Copy aria-hidden className="size-3.5" /> {copied === draft.id ? "Copied" : "Copy answer"}
                      </button>
                    </div>
                    {draft.reviewNote && <p className="mt-2 text-sm text-muted">{draft.reviewNote}</p>}
                    {draft.evidence && (
                      <details className="mt-2 text-xs text-muted">
                        <summary className="cursor-pointer">{draft.source === "cv" ? "CV evidence" : "Profile evidence"}</summary>
                        <p className="mt-1">{draft.evidence}</p>
                      </details>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </>
  );
}
