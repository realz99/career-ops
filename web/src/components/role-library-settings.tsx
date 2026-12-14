"use client";

import { useEffect, useState } from "react";
import { BookOpen, Loader2, Plus, Trash2 } from "lucide-react";

type LibraryMeta = {
  file: string;
  name: string;
  version: string;
  count: number;
  authored: string;
  notes: string[];
};

type Task = {
  id: number;
  title: string;
  seniority: string;
  domain: string;
  bullet: string;
  skills: string[];
  situation?: string;
  task?: string;
  action?: string;
  result?: string;
};

type Payload = { libraries: LibraryMeta[]; tasks: Task[] };

const EMPTY_FORM = {
  title: "",
  domain: "",
  seniority: "Mid",
  bullet: "",
  skills: "",
  situation: "",
  task: "",
  action: "",
  result: "",
};

const LEVELS = ["Entry", "Mid", "Senior", "Lead", "Principal"];

const FIELD =
  "w-full rounded-xl border border-border bg-surface/60 px-3 py-2 text-sm outline-none transition-colors placeholder:text-faint focus:border-brand/50";

const LABEL = "mb-1 block text-xs font-medium text-muted";

/**
 * The candidate's own tasks, and the libraries they imported.
 *
 * Imported libraries are listed read-only: they carry their own `count` and
 * their own warning (the SOC export says its incidents are illustrative), and
 * appending to that file would make both untrue. Adding a task writes
 * `my-tasks.json`, which the CV Studio knows is the candidate's own account.
 */
export function RoleLibrarySettings() {
  const [data, setData] = useState<Payload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [removing, setRemoving] = useState<number | null>(null);
  const [confirming, setConfirming] = useState<number | null>(null);

  useEffect(() => {
    let live = true;
    fetch("/api/role-library", { cache: "no-store" })
      .then(async (response) => {
        const body = (await response.json().catch(() => ({}))) as Payload & { error?: string };
        if (!response.ok) throw new Error(body.error || "Could not read the role library.");
        return body;
      })
      .then((body) => live && setData({ libraries: body.libraries ?? [], tasks: body.tasks ?? [] }))
      .catch((error) => live && setLoadError(error instanceof Error ? error.message : "Could not read the role library."));
    return () => {
      live = false;
    };
  }, []);

  function update(field: keyof typeof EMPTY_FORM, value: string) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  async function addTask(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setFormError(null);
    setNotice(null);
    setSaving(true);
    try {
      const response = await fetch("/api/role-library", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...form, skills: form.skills }),
      });
      const body = (await response.json().catch(() => ({}))) as Payload & { error?: string };
      if (!response.ok) throw new Error(body.error || "Could not add that task.");
      setData({ libraries: body.libraries ?? data?.libraries ?? [], tasks: body.tasks ?? [] });
      setForm({ ...EMPTY_FORM });
      setNotice("Task added. It appears in CV Studio for roles that match its tags.");
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Could not add that task.");
    } finally {
      setSaving(false);
    }
  }

  async function removeTask(task: Task) {
    if (removing !== null) return;
    // Two clicks rather than window.confirm: a native dialog blocks the page
    // and is easy to dismiss by accident. The first click only arms the button.
    if (confirming !== task.id) {
      setConfirming(task.id);
      return;
    }
    setConfirming(null);
    setRemoving(task.id);
    setNotice(null);
    setFormError(null);
    try {
      const response = await fetch(`/api/role-library?file=my-tasks.json&id=${task.id}`, { method: "DELETE" });
      const body = (await response.json().catch(() => ({}))) as Payload & { error?: string };
      if (!response.ok) throw new Error(body.error || "Could not remove that task.");
      setData({ libraries: body.libraries ?? data?.libraries ?? [], tasks: body.tasks ?? [] });
      setNotice("Task removed.");
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Could not remove that task.");
    } finally {
      setRemoving(null);
    }
  }

  const reference = (data?.libraries ?? []).filter((library) => library.authored !== "candidate");
  // Only imported libraries' warnings. My tasks' note is about the candidate's
  // own account, not a disclaimer on a generated export.
  const notes = reference.flatMap((library) =>
    (library.notes ?? []).map((note) => ({ file: library.file, note })),
  );

  return (
    <section aria-labelledby="role-library-heading" className="mx-auto max-w-2xl px-6 pb-16">
      <h2
        id="role-library-heading"
        className="mt-8 mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-muted"
      >
        <BookOpen className="size-3.5" /> Role library
      </h2>
      <p className="text-sm text-muted">
        STAR wording you can borrow from when tailoring a CV. Imported libraries are reference only — they carry no
        employer or date. Tasks you add here are kept separately as yours.
      </p>

      {loadError && (
        <p role="alert" className="mt-3 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">
          {loadError}
        </p>
      )}
      {!data && !loadError && (
        <p role="status" className="mt-3 flex items-center gap-2 text-xs text-muted">
          <Loader2 className="size-3.5 animate-spin" /> Reading the libraries…
        </p>
      )}

      {data && (
        <>
          <div className="mt-4 space-y-2">
            {data.libraries.length === 0 && (
              <p className="rounded-xl border border-dashed border-border bg-surface/30 p-3 text-xs text-muted">
                No library installed yet. Add tasks below, or import a JSON file with{" "}
                <code>node role-library.mjs --import &lt;file&gt;</code>.
              </p>
            )}
            {data.libraries.map((library) => (
              <div key={library.file} className="flex flex-wrap items-baseline justify-between gap-2 rounded-xl border border-border bg-surface/40 px-3 py-2">
                <p className="text-sm text-foreground">
                  {library.name}
                  {library.version ? <span className="text-xs text-muted"> v{library.version}</span> : null}
                </p>
                <p className="font-mono text-[11px] text-faint">
                  {library.count} {library.count === 1 ? "entry" : "entries"} · {library.authored === "candidate" ? "your tasks" : "reference"}
                </p>
              </div>
            ))}
          </div>

          {notes.length > 0 && (
            <details className="mt-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
              <summary className="cursor-pointer font-medium">What the imported libraries say about themselves</summary>
              <ul className="mt-2 space-y-1.5">
                {notes.map(({ file, note }) => (
                  <li key={`${file}:${note}`}>
                    <span className="font-mono text-[10px] opacity-70">{file}</span> · {note}
                  </li>
                ))}
              </ul>
            </details>
          )}

          <div className="mt-6">
            <h3 className="text-sm font-medium text-foreground">My tasks</h3>
            <p className="mt-0.5 text-xs text-faint">
              Your own account of work you did. Keep the figures to ones you could evidence.
            </p>
            {data.tasks.length === 0 ? (
              <p className="mt-2 rounded-xl border border-dashed border-border bg-surface/30 p-3 text-xs text-muted">
                None yet. Add one below — it will be matched against every vacancy the CV Studio opens.
              </p>
            ) : (
              <ul className="mt-2 space-y-2">
                {data.tasks.map((task) => (
                  <li key={task.id} className="rounded-xl border border-border bg-background/60 px-3 py-2.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="text-sm font-medium text-foreground">{task.title}</p>
                      <p className="text-[11px] text-muted">
                        {task.seniority} · {task.domain}
                      </p>
                    </div>
                    <p className="mt-1 text-sm text-foreground">{task.bullet}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {task.skills.slice(0, 8).map((skill) => (
                        <span key={skill} className="rounded-full bg-muted/15 px-2 py-0.5 text-[11px] text-muted">
                          {skill}
                        </span>
                      ))}
                      {confirming === task.id && (
                        <button
                          type="button"
                          onClick={() => setConfirming(null)}
                          className="ml-auto rounded-full border border-border px-2.5 py-1 text-[11px] text-muted transition-colors hover:text-foreground"
                        >
                          Cancel
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void removeTask(task)}
                        disabled={removing !== null}
                        className={`${confirming === task.id ? "ml-0" : "ml-auto"} inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-1 text-[11px] transition-colors hover:border-red-400/60 hover:text-red-700 disabled:opacity-50 dark:hover:text-red-300 ${confirming === task.id ? "border-red-400/60 text-red-700 dark:text-red-300" : "text-muted"}`}
                      >
                        {removing === task.id ? <Loader2 className="size-3 animate-spin" /> : <Trash2 className="size-3" />}
                        {confirming === task.id ? "Confirm remove" : "Remove"}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <form onSubmit={addTask} className="mt-6 rounded-xl border border-border bg-surface/40 px-3 py-3">
            <h3 className="flex items-center gap-1.5 text-sm font-medium text-foreground">
              <Plus className="size-4 text-muted" /> Add a task
            </h3>
            <p className="mt-0.5 text-xs text-faint">
              Write what you did and the tags a vacancy would use. It stays in <code>data/role-library/my-tasks.json</code>.
            </p>

            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className={LABEL} htmlFor="task-title">
                  Title
                </label>
                <input
                  id="task-title"
                  required
                  maxLength={120}
                  value={form.title}
                  onChange={(event) => update("title", event.target.value)}
                  placeholder="SIEM alert triage"
                  className={FIELD}
                />
              </div>
              <div>
                <label className={LABEL} htmlFor="task-domain">
                  Domain
                </label>
                <input
                  id="task-domain"
                  required
                  value={form.domain}
                  onChange={(event) => update("domain", event.target.value)}
                  placeholder="Security Operations"
                  className={FIELD}
                />
              </div>
              <div>
                <label className={LABEL} htmlFor="task-level">
                  Level
                </label>
                <select
                  id="task-level"
                  value={form.seniority}
                  onChange={(event) => update("seniority", event.target.value)}
                  className={FIELD}
                >
                  {LEVELS.map((level) => (
                    <option key={level} value={level}>
                      {level}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className={LABEL} htmlFor="task-bullet">
                  One-line bullet
                </label>
                <textarea
                  id="task-bullet"
                  required
                  rows={2}
                  maxLength={1500}
                  value={form.bullet}
                  onChange={(event) => update("bullet", event.target.value)}
                  placeholder="Triaged alerts against playbooks, logging every disposition in the ITSM tool."
                  className={FIELD}
                />
              </div>
              <div className="sm:col-span-2">
                <label className={LABEL} htmlFor="task-skills">
                  Tags, comma separated
                </label>
                <input
                  id="task-skills"
                  required
                  value={form.skills}
                  onChange={(event) => update("skills", event.target.value)}
                  placeholder="SIEM, alert triage, incident triage"
                  className={FIELD}
                />
                <p className="mt-1 text-[11px] text-faint">These are what the matcher scores against a vacancy.</p>
              </div>
            </div>

            <details className="mt-3 text-xs text-muted">
              <summary className="cursor-pointer">Add the STAR detail (optional)</summary>
              <div className="mt-2 space-y-2">
                {(
                  [
                    ["situation", "Situation"],
                    ["task", "Task"],
                    ["action", "Action"],
                    ["result", "Result"],
                  ] as const
                ).map(([field, label]) => (
                  <div key={field}>
                    <label className={LABEL} htmlFor={`task-${field}`}>
                      {label}
                    </label>
                    <textarea
                      id={`task-${field}`}
                      rows={2}
                      maxLength={1500}
                      value={form[field]}
                      onChange={(event) => update(field, event.target.value)}
                      className={FIELD}
                    />
                  </div>
                ))}
              </div>
            </details>

            {formError && (
              <p role="alert" className="mt-3 text-xs text-red-700 dark:text-red-300">
                {formError}
              </p>
            )}
            {notice && (
              <p role="status" className="mt-3 text-xs text-emerald-700 dark:text-emerald-300">
                {notice}
              </p>
            )}

            <button
              type="submit"
              disabled={saving}
              className="mt-3 inline-flex items-center justify-center gap-2 rounded-full bg-brand px-4 py-2 text-sm font-medium text-brand-foreground transition-opacity hover:opacity-90 disabled:opacity-60 max-sm:min-h-[44px]"
            >
              {saving ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
              {saving ? "Adding…" : "Add task"}
            </button>
          </form>

          {reference.length > 0 && (
            <p className="mt-4 text-[11px] leading-relaxed text-faint">
              Imported libraries are your collected role descriptions. Add a task here in your own words to keep your own
              version; that copy is the one the panel treats as your own account.
            </p>
          )}
        </>
      )}
    </section>
  );
}
