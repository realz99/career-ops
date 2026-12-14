"use client";

import { useEffect, useRef, useState } from "react";
import { BookOpen, Check, ChevronDown, Copy, Loader2 } from "lucide-react";
import { cn } from "@/lib/cn";
import { replacementKeywords } from "@/lib/cv-studio/library-view.mjs";

type LibraryRole = {
  key: string;
  id: number;
  title: string;
  seniority: string;
  domain: string;
  bullet: string;
  action: string;
  skills: string[];
  illustrates: string[];
  authored: "candidate" | "";
  library: string;
};

type LibraryGap = {
  keyword: string;
  roles: { key: string; title: string; seniority: string; domain: string; library?: string }[];
};

type BulletChoice = { id: string; role: string; text: string; keywords: string[] };

type Payload = {
  libraries: { file: string; name: string; count: number; authored: string; notes: string[] }[];
  total: number;
  keywords: number;
  missing: string[];
  roles: LibraryRole[];
  gaps: LibraryGap[];
  truncated: number;
  bullets: BulletChoice[];
};

const FIELD =
  "w-full rounded-lg border border-border bg-background/80 px-2.5 py-1.5 text-xs outline-none transition-colors placeholder:text-faint focus:border-brand/50";

const norm = (value: string) => value.replace(/\s+/g, " ").trim().toLowerCase().replace(/[.]+$/, "");
const short = (value: string, max: number) => (value.length > max ? `${value.slice(0, max - 1)}…` : value);

/**
 * Reference wording from the candidate's role library, for the vacancy this CV
 * is tailored to.
 *
 * Imported libraries are the candidate's collected role descriptions. The
 * panel starts from that wording and asks the candidate to adjust it and
 * confirm it is their own work; the sentence then becomes a normal Studio edit
 * (undoable, and still checked by the save gate). A task the candidate added
 * in Settings is the same flow, pre-filled with their own words.
 */
export function RoleLibraryPanel({
  n,
  onUseBullet,
  customBulletIds,
  openSignal = 0,
}: {
  n: string;
  onUseBullet: (bulletId: string, text: string, keywords: string[]) => void;
  customBulletIds: Set<string>;
  openSignal?: number;
}) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(false);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [using, setUsing] = useState<string | null>(null);
  const [bulletId, setBulletId] = useState("");
  const [sentence, setSentence] = useState("");
  const [ack, setAck] = useState(false);
  const [useError, setUseError] = useState<string | null>(null);
  const [appliedBullet, setAppliedBullet] = useState<string | null>(null);
  const handledSignal = useRef(0);

  // Maximise asks the panel to open on the gaps it found. Each new signal
  // re-reads, because the CV may have changed in between.
  useEffect(() => {
    if (openSignal <= handledSignal.current) return;
    handledSignal.current = openSignal;
    setOpen(true);
    void load();
  }, [openSignal]);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/cv-studio/${encodeURIComponent(n)}/library`, { cache: "no-store" });
      const body = (await response.json()) as Payload & { error?: string };
      if (!response.ok) throw new Error(body.error || "Could not read the role library.");
      setData(body);
      setStale(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read the role library.");
    } finally {
      setLoading(false);
    }
  }

  async function toggle() {
    const next = !open;
    setOpen(next);
    // Re-read on every open: the gap list describes the CV as it is now, and a
    // cached list would name keywords the candidate has since covered.
    if (!next || loading) return;
    await load();
  }

  async function copy(role: LibraryRole) {
    setCopyError(null);
    try {
      await navigator.clipboard.writeText(role.bullet);
      setCopied(role.key);
      window.setTimeout(() => setCopied((current) => (current === role.key ? null : current)), 2000);
    } catch {
      setCopyError("The browser blocked clipboard access. Select the bullet and copy it by hand.");
    }
  }

  function startUsing(role: LibraryRole) {
    setUsing(role.key);
    setBulletId("");
    // These are the candidate's collected roles, so start from their wording.
    // apply() still rejects the unchanged library sentence and requires the
    // confirmation; the save gate then checks the figures.
    setSentence(role.bullet);
    setAck(false);
    setUseError(null);
  }

  function apply(role: LibraryRole) {
    const target = data?.bullets.find((bullet) => bullet.id === bulletId);
    const text = sentence.replace(/\s+/g, " ").trim();
    if (!target) {
      setUseError("Choose the bullet this task replaces.");
      return;
    }
    if (!ack) {
      setUseError("Tick the confirmation first: the sentence has to describe work you actually did.");
      return;
    }
    if (text.length < 40) {
      setUseError("Write at least a full sentence (40 characters).");
      return;
    }
    if (text.length > 400) {
      setUseError("Keep the sentence under 400 characters; a CV bullet is one line.");
      return;
    }
    if (role.authored !== "candidate" && norm(text) === norm(role.bullet)) {
      setUseError("That is the library's wording. Write it as your own account, with your own figures.");
      return;
    }
    // Rebuild the bullet's keyword set from what the sentence actually says.
    // Carrying the old tags forward would keep counting a term the new wording
    // dropped; using only the entry's tags would miss a vacancy term it does
    // say.
    const coverage = replacementKeywords(text, target.keywords, data?.missing ?? [], role);
    onUseBullet(target.id, text, coverage);
    // The keyword list was computed from the pre-edit CV. Replacing a bullet can
    // remove a term as well as add one, so guessing the new list here would be
    // wrong in one direction or the other; mark it stale and let the candidate
    // refresh it from the server instead.
    setStale(true);
    setAppliedBullet(target.id);
    setUsing(null);
    setUseError(null);
  }

  const notes = (data?.libraries ?? []).flatMap((library) =>
    (library.notes ?? [])
      // The old library boilerplate called every entry a generic example. The
      // panel now names the candidate's own library instead; keep notes that
      // add a specific warning (clearance, behaviours) and drop the generic
      // disclaimer that contradicted the ownership message.
      .filter((note) => !/illustrative examples|not records of real events/i.test(note))
      .map((note) => ({ file: library.file, note })),
  );
  const libraryName = (file?: string) =>
    data?.libraries.find((library) => library.file === file)?.name ?? file ?? "";

  return (
    <section aria-label="Role library" className="rounded-2xl border border-border bg-surface/40">
      <button
        type="button"
        onClick={() => void toggle()}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 px-5 py-3 text-left"
      >
        <span className="flex items-center gap-2 text-sm font-medium text-foreground">
          <BookOpen className="size-4 text-muted" /> Role library
          <span className="text-xs font-normal text-muted">reference wording for this role</span>
        </span>
        <ChevronDown className={cn("size-4 shrink-0 text-muted transition-transform", open && "rotate-180")} />
      </button>

      {open && (
        <div className="space-y-3 border-t border-border px-5 py-4 text-sm">
          {loading && (
            <p role="status" className="flex items-center gap-2 text-xs text-muted">
              <Loader2 className="size-3.5 animate-spin" /> Reading the library…
            </p>
          )}
          {error && <p role="alert" className="text-xs text-red-700 dark:text-red-300">{error}</p>}
          {copyError && <p role="alert" className="text-xs text-red-700 dark:text-red-300">{copyError}</p>}

          {data && data.total === 0 && (
            <p className="text-xs text-muted">
              No role library installed. Add a task in <a href="/config" className="underline">Config</a>, or run{" "}
              <code>node role-library.mjs --import &lt;file&gt;</code>.
            </p>
          )}

          {data && data.total > 0 && (
            <>
              <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                These are your collected role descriptions. Keep the figures you can evidence; the save check verifies
                every claim. An entry badged <strong className="font-medium">Your task</strong> is your own account.
              </p>
              <p className="text-xs text-muted">
                {data.total} entries across {data.libraries.length} {data.libraries.length === 1 ? "library" : "libraries"} ·
                matched against {data.keywords} keywords.
              </p>

              {notes.length > 0 && (
                <details className="rounded-lg border border-border bg-background/40 px-3 py-2 text-xs text-muted">
                  <summary className="cursor-pointer">Library notes</summary>
                  <ul className="mt-2 space-y-1.5">
                    {notes.map(({ file, note }) => (
                      <li key={`${file}:${note}`}>
                        <span className="font-mono text-[10px] text-faint">{file}</span> · {note}
                      </li>
                    ))}
                  </ul>
                </details>
              )}

              {appliedBullet && customBulletIds.has(appliedBullet) && (
                <p role="status" className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-300">
                  Applied to this CV. The preview and coverage meter above now use your sentence; Undo reverses it, and
                  Save for apply still checks the claim.
                </p>
              )}

              {stale && (
                <p className="text-xs text-muted">
                  The keyword list was read before your edit.{" "}
                  <button type="button" onClick={() => void load()} className="underline">
                    Refresh it
                  </button>{" "}
                  to see what this CV covers now.
                </p>
              )}

              {!stale && data.missing.length > 0 && (
                <div className="text-xs text-muted">
                  <p className="font-medium text-foreground">Not yet evidenced in this CV</p>
                  <p className="mt-1">{data.missing.join(", ")}.</p>
                  {data.gaps.length > 0 ? (
                    <ul className="mt-2 space-y-1">
                      {data.gaps.map((gap) => (
                        <li key={gap.keyword}>
                          <span className="text-foreground">{gap.keyword}</span> →{" "}
                          {gap.roles
                            .map((role) =>
                              role.library ? `${role.title} (${libraryName(role.library)})` : role.title,
                            )
                            .join(", ")}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-1">The library has no entry for these terms.</p>
                  )}
                  <p className="mt-1">The library describes your collected roles. It cannot prove a claim for this application.</p>
                </div>
              )}

              {data.roles.length === 0 && (
                <p className="text-xs text-muted">
                  No entry matched this vacancy&apos;s keywords. A library tagged for another domain will not fit this one; add entries
                  closer to the role, or use the bullet rewrite box for phrasing.
                </p>
              )}
              <ul className="space-y-3">
                {data.roles.map((role) => (
                  <li key={role.key} className="rounded-xl border border-border bg-background/60 px-3 py-2.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="text-xs font-medium text-foreground">
                        #{role.id} {role.title}
                        {role.authored === "candidate" && (
                          <span className="ms-2 rounded-full bg-brand-soft px-2 py-0.5 text-[10px] font-normal text-brand-text">Your task</span>
                        )}
                      </p>
                      <p className="text-[11px] text-muted">{role.seniority} · {role.domain}</p>
                    </div>
                    {role.library && <p className="text-[10px] text-faint">{libraryName(role.library)}</p>}
                    <p className="mt-1 text-sm text-foreground">{role.bullet}</p>
                    {role.illustrates.length > 0 && (
                      <p className="mt-1 text-[11px] text-brand-text">Would illustrate {role.illustrates.join(", ")}</p>
                    )}
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void copy(role)}
                        className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-1 text-[11px] text-muted transition-colors hover:border-brand/40 hover:text-brand-text"
                      >
                        {copied === role.key ? <Check className="size-3" /> : <Copy className="size-3" />}
                        {copied === role.key ? "Copied" : "Copy as phrasing"}
                      </button>
                      {(data.bullets ?? []).length > 0 && (
                        <button
                          type="button"
                          onClick={() => (using === role.key ? setUsing(null) : startUsing(role))}
                          className="inline-flex items-center gap-1 rounded-full border border-brand/40 bg-brand-soft px-2.5 py-1 text-[11px] text-brand-text transition-colors hover:bg-brand-soft/70"
                        >
                          {using === role.key ? "Cancel" : "Use in this CV"}
                        </button>
                      )}
                      {role.skills.slice(0, 5).map((skill) => (
                        <span key={skill} className="rounded-full bg-muted/15 px-2 py-0.5 text-[11px] text-muted">{skill}</span>
                      ))}
                    </div>

                    {using === role.key && (
                      <div className="mt-2 rounded-lg border border-brand/30 bg-brand-soft/30 px-3 py-2">
                        <p className="text-xs font-medium text-foreground">Replace one bullet with your wording</p>
                        <p className="mt-0.5 text-[11px] text-muted">
                          This changes this tailored CV only, not your master CV. Write the claim yourself; the sentence is
                          saved as a normal edit and Undo reverses it.
                        </p>
                        <p className="mt-1 text-[11px] text-muted">
                          Only figures that already appear in your master CV or confirmed evidence will pass Save for apply.
                        </p>
                        <label className="mt-2 block text-[11px] font-medium text-muted" htmlFor={`lib-bullet-${role.id}`}>
                          Bullet to replace
                        </label>
                        <select
                          id={`lib-bullet-${role.id}`}
                          value={bulletId}
                          onChange={(event) => setBulletId(event.target.value)}
                          className={FIELD}
                        >
                          <option value="">Choose a bullet…</option>
                          {(data.bullets ?? []).map((bullet) => (
                            <option key={bullet.id} value={bullet.id}>
                              {bullet.role} — {short(bullet.text, 90)}
                            </option>
                          ))}
                        </select>
                        <label className="mt-2 block text-[11px] font-medium text-muted" htmlFor={`lib-sentence-${role.id}`}>
                          Your sentence
                        </label>
                        <textarea
                          id={`lib-sentence-${role.id}`}
                          rows={3}
                          maxLength={400}
                          value={sentence}
                          onChange={(event) => setSentence(event.target.value)}
                          placeholder={
                            role.authored === "candidate"
                              ? "Your task, adjusted for this role."
                              : "Your role, adjusted for this application."
                          }
                          className={cn(FIELD, "resize-y")}
                        />
                        <label className="mt-2 flex items-start gap-2 text-[11px] text-muted">
                          <input
                            type="checkbox"
                            checked={ack}
                            onChange={(event) => setAck(event.target.checked)}
                            className="mt-0.5"
                          />
                          <span>This describes work I actually did, and the figures are mine.</span>
                        </label>
                        {useError && <p role="alert" className="mt-1.5 text-[11px] text-red-700 dark:text-red-300">{useError}</p>}
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => apply(role)}
                            className="inline-flex items-center gap-1 rounded-full bg-brand px-3 py-1 text-[11px] font-medium text-brand-foreground transition-opacity hover:opacity-90"
                          >
                            Replace bullet
                          </button>
                          <button
                            type="button"
                            onClick={() => setUsing(null)}
                            className="inline-flex items-center rounded-full border border-border px-3 py-1 text-[11px] text-muted transition-colors hover:text-foreground"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}

                    {role.action && (
                      <details className="mt-2 text-[11px] text-muted">
                        <summary className="cursor-pointer">What the entry describes</summary>
                        <p className="mt-1">{role.action}</p>
                      </details>
                    )}
                  </li>
                ))}
              </ul>
              {data.truncated > 0 && (
                <p className="text-[11px] text-muted">{data.truncated} further matches. Narrow it with --domain or --level.</p>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
