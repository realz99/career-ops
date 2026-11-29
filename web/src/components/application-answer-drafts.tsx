"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { Copy, ListChecks, Loader2 } from "lucide-react";
import { CostBadge } from "@/components/cost/cost-badge";
import { answerTargetWords, answerWordCount, looksLikeApplicationForm, MAX_EXPERIENCE_NOTES, MAX_FORM_TEXT, MAX_PROFESSION_TEXT, parseWrittenQuestions, validateApplicationForm, type AnswerDraft, type WrittenAnswer } from "@/lib/apply/written-answers.mjs";
import { resolveCliId } from "@/lib/saved-cli";

const fieldClass = "rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus:border-brand/50 focus:outline-none";
const evidenceLabels: Record<string, string> = {
  cv: "CV evidence", profile: "Profile evidence", notes: "Your experience notes", projectEvidence: "Project evidence", mixed: "Source evidence",
};

function DraftEditor({ label, draft, limit, working, copied, bulletCopied, onChange, onCopy, onCopyBullet }: {
  label: string;
  draft: AnswerDraft;
  limit: number | null;
  working: boolean;
  copied: boolean;
  bulletCopied: boolean;
  onChange: (answer: string) => void;
  onCopy: () => void;
  onCopyBullet: () => void;
}) {
  const countId = useId();
  const count = answerWordCount(draft.answer);
  const target = answerTargetWords(limit);
  const overBy = limit === null ? 0 : Math.max(0, count - limit);
  const belowTarget = count > 0 && target !== null && count < target;
  return (
    <div>
      <label className="block text-sm font-medium">
        {label}
        <textarea lang="en-GB" value={draft.answer} rows={7} disabled={working} className={`${fieldClass} mt-2 w-full`}
          aria-describedby={countId} onChange={(event) => onChange(event.target.value)} />
      </label>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p id={countId} className={`text-xs ${overBy > 0 ? "text-red-700 dark:text-red-400" : "text-muted"}`}>
          {count}{limit === null ? "" : ` / ${limit}`} words
          {overBy > 0 && ` · Cut ${overBy} to copy`}
          {belowTarget && ` · Target ${target}–${limit} words`}
        </p>
        <button type="button" disabled={working || !count || overBy > 0} onClick={onCopy}
          aria-label={`${copied ? "Copied" : "Copy answer for"} ${label}`}
          className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1 text-xs font-medium text-muted hover:text-brand-text disabled:opacity-50 max-sm:min-h-[44px]">
          <Copy aria-hidden className="size-3.5" /> {copied ? "Copied" : "Copy answer"}
        </button>
      </div>
      {draft.reviewNote && <p className="mt-2 text-sm text-muted">{draft.reviewNote}</p>}
      {draft.evidence && (
        <details className="mt-2 text-xs text-muted">
          <summary className="cursor-pointer">{evidenceLabels[draft.source] ?? "Source evidence"}</summary>
          <p className="mt-1 whitespace-pre-line">{draft.evidence}</p>
        </details>
      )}
      {draft.cvBullet && (
        <div className="mt-3 rounded-lg border border-border p-3 text-sm">
          <p className="font-medium">Suggested CV bullet</p>
          <p className="mt-1 text-muted">{draft.cvBullet}</p>
          <button type="button" disabled={working} onClick={onCopyBullet} className="mt-2 text-xs font-medium text-brand-text hover:underline">
            {bulletCopied ? "Copied CV bullet" : "Copy CV bullet"}
          </button>
        </div>
      )}
    </div>
  );
}

export function ApplicationAnswerDrafts({ application, suggested }: { application: string; suggested: string[] }) {
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [questions, setQuestions] = useState(() => suggested.join("\n"));
  const [useFormText, setUseFormText] = useState<boolean | null>(null);
  const [profession, setProfession] = useState("");
  const [notes, setNotes] = useState("");
  const [wordLimit, setWordLimit] = useState("");
  const [star, setStar] = useState(suggested.length > 0);
  const [drafts, setDrafts] = useState<WrittenAnswer[] | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [copied, setCopied] = useState("");
  const inFlight = useRef(false);
  const fullForm = useFormText ?? looksLikeApplicationForm(questions);

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    setError("");
    setNotice("");
    setCopied("");
    const limit = wordLimit.trim() === "" ? null : Number(wordLimit);
    const parsed = fullForm ? validateApplicationForm(questions, limit, profession) : parseWrittenQuestions(questions, limit);
    if (parsed.error) {
      setError(parsed.error);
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
        body: JSON.stringify({
          cliId, wordLimit: limit, star, notes,
          ...(fullForm ? { formText: questions, profession } : { questions }),
        }),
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

  async function copy(id: string, answer: string) {
    try {
      await navigator.clipboard.writeText(answer.trim());
      setCopied(id);
    } catch {
      setError("Could not copy. Select the answer text to copy it manually.");
    }
  }

  function updateAnswer(id: string, answer: string, alternateIndex?: number) {
    setDrafts((current) => current?.map((row) => {
      if (row.id !== id) return row;
      if (alternateIndex === undefined) return { ...row, answer };
      return { ...row, alternates: row.alternates.map((draft, index) => index === alternateIndex ? { ...draft, answer } : draft) };
    }) ?? null);
    setCopied("");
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
              Application form text or questions
              <span className="mt-1 block text-xs font-normal text-muted">
                Paste the whole section, including headings, instructions and word limits. For a short list, enter one question per line.
              </span>
              <textarea className={`${fieldClass} mt-1 w-full`} rows={6} required maxLength={MAX_FORM_TEXT}
                placeholder="Paste a section from the application form here."
                value={questions} disabled={working} onChange={(event) => setQuestions(event.target.value)} />
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={fullForm} disabled={working} onChange={(event) => setUseFormText(event.target.checked)} />
              Read as a full form section
            </label>
            {fullForm && (
              <label className="block text-sm font-medium">
                Profession you’re applying under (optional)
                <span className="mt-1 block text-xs font-normal text-muted">
                  Enter your chosen profession if the form asks you to name it at the start of an answer.
                </span>
                <input className={`${fieldClass} mt-1 w-full sm:w-96`} type="text" maxLength={MAX_PROFESSION_TEXT}
                  value={profession} disabled={working} onChange={(event) => setProfession(event.target.value)} />
              </label>
            )}
            <details>
              <summary className="cursor-pointer text-sm font-medium text-brand-text">Add experience that isn’t on your CV</summary>
              <label className="mt-2 block text-sm font-medium">
                Experience notes for this application
                <span className="mt-1 block text-xs font-normal text-muted">
                  Add the role or project, what you personally did and what happened. Leave out confidential details.
                </span>
                <textarea className={`${fieldClass} mt-1 w-full`} rows={4} maxLength={MAX_EXPERIENCE_NOTES}
                  value={notes} disabled={working} onChange={(event) => setNotes(event.target.value)} />
              </label>
            </details>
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
              {drafts.map((draft) => (
                  <div key={draft.id} className="rounded-xl border border-border p-3">
                    <DraftEditor label={draft.label} draft={draft} limit={draft.wordLimit} working={working} copied={copied === draft.id}
                      bulletCopied={copied === `${draft.id}-cv`} onCopyBullet={() => void copy(`${draft.id}-cv`, draft.cvBullet)}
                      onChange={(answer) => updateAnswer(draft.id, answer)} onCopy={() => void copy(draft.id, draft.answer)} />
                    {draft.alternates.length > 0 && (
                      <details className="mt-3 border-t border-border pt-3">
                        <summary className="cursor-pointer text-sm font-medium text-brand-text">
                          {draft.alternates.length} alternative {draft.alternates.length === 1 ? "scenario" : "scenarios"}
                        </summary>
                        {draft.alternates.map((alternate, index) => {
                          const alternateId = `${draft.id}-alternate-${index}`;
                          return (
                            <div className="mt-3" key={alternateId}>
                              <DraftEditor label={`Alternative ${index + 1} for ${draft.label}`} draft={alternate} limit={draft.wordLimit} working={working} copied={copied === alternateId}
                                bulletCopied={copied === `${alternateId}-cv`} onCopyBullet={() => void copy(`${alternateId}-cv`, alternate.cvBullet)}
                                onChange={(answer) => updateAnswer(draft.id, answer, index)} onCopy={() => void copy(alternateId, alternate.answer)} />
                            </div>
                          );
                        })}
                      </details>
                    )}
                  </div>
              ))}
            </div>
          )}
        </section>
      )}
    </>
  );
}
