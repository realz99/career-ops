"use client";

import { useState, type FormEvent } from "react";
import { ArrowDown, ArrowUp, Eye, EyeOff, Loader2, Pencil, Plus, Sparkles, Trash2, TriangleAlert, Undo2 } from "lucide-react";
import { readSavedCliId } from "@/lib/saved-cli";
import { cn } from "@/lib/cn";
import { arrange } from "@/lib/cv-studio/html-blocks.mjs";
import { bulletShown, restoredId, wordDiff, type StudioAction, type StudioBullet, type StudioEdits, type StudioItem, type StudioSection } from "@/lib/cv-studio/studio.mjs";

type Dispatch = (a: StudioAction) => void;
/** A bullet the tailor dropped and the user added back; `index` points into the item's `restorable`. */
type AddedRow = { id: string; index: number; text: string; role?: string };

// Below this overlap a word diff is mostly red and green; the original reads better as its own line.
const REWRITE_FLOOR = 0.45;
type Common = { n: string; edits: StudioEdits; hidden: Set<string>; dispatch: Dispatch; onInsertRole?: (item: StudioItem) => void };

const iconButton = "inline-flex size-7 items-center justify-center rounded-md text-faint transition-colors hover:bg-surface-hover hover:text-foreground disabled:opacity-30 max-sm:size-11";

function MoveButtons({ parent, id, siblings, first, last, dispatch, label }: { parent: string; id: string; siblings: string[]; first: boolean; last: boolean; dispatch: Dispatch; label: string }) {
  return (
    <>
      <button className={iconButton} disabled={first} aria-label={`Move ${label} up`} onClick={() => dispatch({ type: "move", parent, id, by: -1, siblings })}>
        <ArrowUp className="size-3.5" />
      </button>
      <button className={iconButton} disabled={last} aria-label={`Move ${label} down`} onClick={() => dispatch({ type: "move", parent, id, by: 1, siblings })}>
        <ArrowDown className="size-3.5" />
      </button>
    </>
  );
}

function HideButton({ id, hidden, dispatch, label }: { id: string; hidden: boolean; dispatch: Dispatch; label: string }) {
  return (
    <button className={iconButton} aria-label={hidden ? `Show ${label}` : `Hide ${label}`} aria-pressed={hidden} onClick={() => dispatch({ type: "toggle", id })}>
      {hidden ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
    </button>
  );
}

export function SectionCard({ section, siblings, first, last, ...common }: Common & { section: StudioSection; siblings: string[]; first: boolean; last: boolean }) {
  const { hidden, dispatch, edits, n } = common;
  const [roleAfter, setRoleAfter] = useState<StudioItem | null | undefined>(undefined);
  const isHidden = hidden.has(section.id);
  const items = arrange(section.items, edits.order[section.id]);
  const insertedRoles = (edits.addedRoles ?? []).filter((role) => role.sectionId === section.id);
  const openRoleForm = (item?: StudioItem) => setRoleAfter(item ?? null);
  return (
    <section aria-label={section.title} className={cn("rounded-2xl border border-border bg-surface/40 px-4 py-3 transition-opacity", isHidden && "opacity-50")}>
      <header className="flex items-center gap-1">
        <h2 className="flex-1 font-mono text-xs uppercase tracking-[0.16em] text-faint">{section.title || "Section"}</h2>
        {section.kind === "experience" && (
          <button
            type="button"
            onClick={() => openRoleForm(items.at(-1))}
            className="me-1 inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-[11px] text-muted transition-colors hover:border-brand/40 hover:text-brand-text"
          >
            <Plus className="size-3" /> Insert role
          </button>
        )}
        <MoveButtons parent="root" id={section.id} siblings={siblings} first={first} last={last} dispatch={dispatch} label={`${section.title} section`} />
        <HideButton id={section.id} hidden={isHidden} dispatch={dispatch} label={`${section.title} section`} />
      </header>
      {!isHidden && section.kind === "competencies" && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {items.map((t) => (
            <button
              key={t.id}
              aria-pressed={!hidden.has(t.id)}
              onClick={() => dispatch({ type: "toggle", id: t.id })}
              className={cn("rounded-full border px-2.5 py-0.5 text-xs transition-colors", hidden.has(t.id) ? "border-dashed border-border text-faint line-through" : "border-brand/30 bg-brand-soft text-brand-text")}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}
      {!isHidden && section.kind !== "competencies" && (
        <div className="mt-1 divide-y divide-border/60">
          {items.map((item, k) => (
            <ItemBlock key={item.id} item={item} section={section} siblings={items.map((i) => i.id)} first={k === 0} last={k === items.length - 1} onInsertRole={openRoleForm} {...common} />
          ))}
        </div>
      )}
      {section.kind === "experience" && insertedRoles.length > 0 && (
        <div className="mt-2 space-y-1.5">
          <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-faint">Inserted roles</p>
          {insertedRoles.map((role) => (
            <div key={role.id} className="flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-sm">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium text-foreground">{role.role}</p>
                <p className="truncate text-xs text-muted">{role.company}{role.period ? ` · ${role.period}` : ""}</p>
              </div>
              <button
                type="button"
                className={iconButton}
                aria-label={`Remove inserted role ${role.role}`}
                title="Remove this inserted role"
                onClick={() => dispatch({ type: "removeRole", id: role.id })}
              >
                <Trash2 className="size-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
      {section.kind === "experience" && roleAfter !== undefined && (
        <RoleForm
          key={`${section.id}-${roleAfter?.id ?? "end"}`}
          n={n}
          sectionId={section.id}
          after={roleAfter?.id ?? ""}
          // A grouped job has several date ranges; pre-filling the first one
          // would attach an inserted role to the wrong title and print a second
          // employer block. Let the candidate type the right dates.
          defaults={{ company: roleAfter?.label ?? "", period: roleAfter?.roles?.length ? "" : roleAfter?.period ?? "" }}
          dispatch={dispatch}
          onClose={() => setRoleAfter(undefined)}
        />
      )}
    </section>
  );
}

function ItemBlock({ item, section, siblings, first, last, ...common }: Common & { item: StudioItem; section: StudioSection; siblings: string[]; first: boolean; last: boolean }) {
  const { hidden, dispatch, edits, onInsertRole } = common;
  const isHidden = hidden.has(item.id);
  const restored = edits.restored[item.id] ?? [];
  // Added-back bullets join the tailored ones in one ordered list, so they move like any other.
  const added: AddedRow[] = restored.filter((idx) => item.restorable[idx]).map((idx) => ({ id: restoredId(item.id, idx), index: idx, text: item.restorable[idx].text, role: item.restorable[idx].role }));
  const groups = item.roles?.length ? item.roles : null;
  const movable = item.kind === "entry";
  const showHeader = item.kind === "entry";
  const droppedRows = (parent: string) => item.restorable
    .map((entry, idx) => ({ entry, idx }))
    .filter(({ entry, idx }) => !restored.includes(idx) && (!groups || (entry.role ?? groups[0].key) === parent))
    .map(({ idx }) => idx);
  const renderList = (parent: string, rows: (StudioBullet | AddedRow)[], dropped: number[]) => {
    const rowIds = rows.map((row) => row.id);
    return (
      <ul className="mt-1 space-y-1.5">
        {rows.map((b, k) =>
          "index" in b ? (
            <li key={b.id} data-bullet={b.id} className="flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-sm">
              <span className="flex-1 text-foreground">{b.text}</span>
              {movable && <MoveButtons parent={parent} id={b.id} siblings={rowIds} first={k === 0} last={k === rows.length - 1} dispatch={dispatch} label="added-back bullet" />}
              <button className={iconButton} aria-label="Remove the added-back bullet" onClick={() => dispatch({ type: "unrestore", item: item.id, index: b.index })}>
                <Undo2 className="size-3.5" />
              </button>
            </li>
          ) : (
            <BulletRow key={b.id} bullet={b} parent={parent} siblings={rowIds} first={k === 0} last={k === rows.length - 1} movable={movable} {...common} />
          ),
        )}
        {dropped.map((idx) => (
          <li key={`r${idx}`} className="flex items-start gap-2 rounded-lg border border-dashed border-border px-3 py-2 text-sm text-faint">
            <span className="flex-1">
              <span className="mr-1.5 text-[10px] font-medium uppercase tracking-wide">Dropped by the tailor</span>
              {item.restorable[idx].text}
            </span>
            <button className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs text-muted hover:border-brand/40 hover:text-brand-text" onClick={() => dispatch({ type: "restore", item: item.id, index: idx })}>
              <Plus className="size-3" /> Add back
            </button>
          </li>
        ))}
      </ul>
    );
  };
  return (
    <div className={cn("py-2", isHidden && "opacity-50")}>
      {showHeader && (
        <div className="flex items-center gap-1">
          <p className="flex-1 truncate text-sm font-medium text-foreground">{item.label}</p>
          {groups && <span className="shrink-0 text-[11px] text-faint">{groups.length} roles</span>}
          {section.kind === "experience" && (
            <button
              type="button"
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border px-2 py-0.5 text-[11px] text-muted transition-colors hover:border-brand/40 hover:text-brand-text"
              aria-label={`Insert role after ${item.label}`}
              title="Insert a role after this job"
              onClick={() => onInsertRole?.(item)}
            >
              <Plus className="size-3" /> Insert role
            </button>
          )}
          {section.items.length > 1 && <MoveButtons parent={section.id} id={item.id} siblings={siblings} first={first} last={last} dispatch={dispatch} label={item.label} />}
          <HideButton id={item.id} hidden={isHidden} dispatch={dispatch} label={item.label} />
        </div>
      )}
      {!isHidden && (groups ? (
        <div className="mt-2 space-y-2">
          {groups.map((group) => {
            const groupAdded = added.filter((row) => (row.role ?? groups[0].key) === group.key);
            const rows = arrange([...group.bullets, ...groupAdded] as (StudioBullet | AddedRow)[], edits.order[group.key]);
            return (
              <div key={group.key} data-role={group.key} className="rounded-lg border border-border/50 bg-background/30 px-2.5 py-1.5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                  <p className="text-xs font-semibold text-foreground">{group.title}</p>
                  {group.period && <p className="text-[11px] text-faint">{group.period}</p>}
                </div>
                {renderList(group.key, rows, droppedRows(group.key))}
              </div>
            );
          })}
        </div>
      ) : (
        renderList(item.id, arrange([...item.bullets, ...added] as (StudioBullet | AddedRow)[], edits.order[item.id]), droppedRows(item.id))
      ))}
    </div>
  );
}

function RoleForm({ n, sectionId, after, defaults, dispatch, onClose }: {
  n: string;
  sectionId: string;
  after: string;
  defaults: { company: string; period: string };
  dispatch: Dispatch;
  onClose: () => void;
}) {
  const [company, setCompany] = useState(defaults.company);
  const [role, setRole] = useState("");
  const [period, setPeriod] = useState(defaults.period);
  const [location, setLocation] = useState("");
  const [bullets, setBullets] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const title = role.trim();
    const employer = company.trim();
    const tasks = bullets.split("\n").map((line) => line.trim()).filter(Boolean);
    if (!employer || !title) return setError("Enter the employer and the role title.");
    if (!tasks.length) return setError("Add at least one task, one per line.");
    if (tasks.length > 12) return setError("Add at most 12 tasks, one per line.");
    if (tasks.some((task) => task.length > 500)) return setError("Keep each task under 500 characters.");
    setBusy(true);
    setError("");
    let keywords: string[] = [];
    try {
      const response = await fetch(`/api/cv-studio/${encodeURIComponent(n)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op: "keywords", text: [employer, title, period, location, ...tasks].join("\n") }),
      });
      const body = (await response.json().catch(() => ({}))) as { keywords?: unknown };
      if (response.ok && Array.isArray(body.keywords)) keywords = body.keywords.filter((word): word is string => typeof word === "string");
    } catch {
      // The server recomputes keyword coverage when the CV reloads. A failed
      // lookup must not stop the candidate inserting their own role.
    }
    dispatch({
      type: "addRole",
      role: {
        id: `role-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
        sectionId,
        after,
        company: employer,
        role: title,
        period: period.trim(),
        ...(location.trim() ? { location: location.trim() } : {}),
        bullets: tasks,
        keywords,
      },
    });
    setBusy(false);
    onClose();
  };

  return (
    <form onSubmit={submit} className="mt-2 rounded-xl border border-brand/30 bg-brand-soft/30 p-3">
      <p className="text-xs font-medium text-foreground">Insert a role</p>
      <p className="mt-1 text-[11px] text-muted">Only add roles and tasks that are true. This block is rendered exactly as typed and is checked by the PDF fact gate.</p>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <label className="text-[11px] text-muted">Employer
          <input autoFocus value={company} onChange={(e) => setCompany(e.target.value)} maxLength={200} placeholder="Employer" className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1 text-sm text-foreground focus:border-brand focus:outline-none" />
        </label>
        <label className="text-[11px] text-muted">Role title
          <input value={role} onChange={(e) => setRole(e.target.value)} maxLength={200} placeholder="Role title" className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1 text-sm text-foreground focus:border-brand focus:outline-none" />
        </label>
        <label className="text-[11px] text-muted">Dates
          <input value={period} onChange={(e) => setPeriod(e.target.value)} maxLength={120} placeholder="e.g. March 2020 - Present" className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1 text-sm text-foreground focus:border-brand focus:outline-none" />
        </label>
        <label className="text-[11px] text-muted">Location (optional)
          <input value={location} onChange={(e) => setLocation(e.target.value)} maxLength={200} placeholder="City or Remote" className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1 text-sm text-foreground focus:border-brand focus:outline-none" />
        </label>
      </div>
      <label className="mt-2 block text-[11px] text-muted">Tasks, one per line
        <textarea value={bullets} onChange={(e) => setBullets(e.target.value)} rows={4} placeholder="One task per line" className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1 text-sm text-foreground focus:border-brand focus:outline-none" />
      </label>
      {error && <p role="alert" className="mt-1 text-xs text-red-700 dark:text-red-300">{error}</p>}
      <div className="mt-2 flex gap-2">
        <button type="submit" disabled={busy} className="inline-flex items-center gap-1 rounded-full bg-brand px-3 py-1 text-xs font-medium text-brand-foreground disabled:opacity-50">
          {busy && <Loader2 className="size-3.5 animate-spin" />} Insert role
        </button>
        <button type="button" onClick={onClose} className="rounded-full px-3 py-1 text-xs text-muted hover:text-foreground">Cancel</button>
      </div>
    </form>
  );
}

function BulletRow({ n, bullet, parent, siblings, first, last, movable, edits, hidden, dispatch }: Common & { bullet: StudioBullet; parent: string; siblings: string[]; first: boolean; last: boolean; movable: boolean }) {
  const shown = bulletShown(bullet, edits);
  const isHidden = hidden.has(bullet.id);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(shown.text);
  const [busy, setBusy] = useState(false);
  const [rewriting, setRewriting] = useState(false);

  const saveDraft = async () => {
    if (busy) return;
    const text = draft.trim();
    if (!text || text === shown.text) return setEditing(false);
    setBusy(true);
    const keywords = await fetch(`/api/cv-studio/${encodeURIComponent(n)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "keywords", text }) })
      .then((r) => (r.ok ? (r.json() as Promise<{ keywords: string[] }>) : { keywords: [] }))
      .then((b) => b.keywords, () => []);
    dispatch({ type: "use", id: bullet.id, use: { kind: "custom", text, keywords } });
    setBusy(false);
    setEditing(false);
  };

  return (
    <li data-bullet={bullet.id} className={cn("group rounded-lg border px-3 py-2 text-sm transition-colors", isHidden ? "border-dashed border-border opacity-50" : "border-transparent hover:border-border")}>
      {editing ? (
        <div>
          <textarea
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) saveDraft();
              if (e.key === "Escape") setEditing(false);
            }}
            rows={3}
            aria-label="Edit bullet"
            className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground focus:border-brand focus:outline-none"
          />
          <div className="mt-1.5 flex gap-2">
            <button disabled={busy} onClick={saveDraft} className="rounded-full bg-brand px-3 py-0.5 text-xs font-medium text-brand-foreground disabled:opacity-60">
              Use this wording
            </button>
            <button onClick={() => setEditing(false)} className="rounded-full px-3 py-0.5 text-xs text-muted hover:text-foreground">
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <p className={cn("leading-relaxed", isHidden ? "text-faint line-through" : "text-foreground")}>
          {shown.source === "tailored" && bullet.change === "edited" && bullet.base !== null && bullet.similarity >= REWRITE_FLOOR ? <Diff before={bullet.base} after={bullet.tailored} /> : shown.text}
        </p>
      )}
      {!editing && shown.source === "tailored" && bullet.change === "edited" && bullet.base !== null && bullet.similarity < REWRITE_FLOOR && (
        <p className="mt-1 text-xs text-faint">
          <span className="font-medium uppercase tracking-wide">Rewritten from</span> {bullet.base}
        </p>
      )}
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        {bullet.change === "new" && shown.source === "tailored" && (
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-800 dark:text-amber-300" title="No matching bullet in cv.md. Make sure it is true before you send it.">
            <TriangleAlert className="size-3" /> Not in your base CV
          </span>
        )}
        {shown.source === "tailored" &&
          bullet.drivenBy.map((k) => (
            <span key={k} className="rounded-full bg-brand-soft px-2 py-0.5 text-[11px] text-brand-text" title="Job keyword this rewrite added">
              +{k}
            </span>
          ))}
        {shown.source === "custom" && <span className="rounded-full bg-surface-hover px-2 py-0.5 text-[11px] text-muted">Your wording</span>}
        <span className="flex-1" />
        {bullet.base !== null && bullet.change !== "same" && (
          <div role="radiogroup" aria-label="Wording" className="inline-flex rounded-full border border-border p-0.5 text-[11px]">
            {(["tailored", "base"] as const).map((kind) => (
              <button
                key={kind}
                role="radio"
                aria-checked={shown.source === kind}
                onClick={() => dispatch({ type: "use", id: bullet.id, use: { kind } })}
                className={cn("rounded-full px-2 py-0.5 transition-colors", shown.source === kind ? "bg-brand-soft font-medium text-brand-text" : "text-muted hover:text-foreground")}
              >
                {kind === "tailored" ? "Tailored" : "Original"}
              </button>
            ))}
          </div>
        )}
        <button className={iconButton} aria-label="Rewrite with AI" aria-expanded={rewriting} onClick={() => setRewriting((v) => !v)}>
          <Sparkles className="size-3.5" />
        </button>
        <button
          className={iconButton}
          aria-label="Edit wording"
          onClick={() => {
            setDraft(shown.text);
            setEditing(true);
          }}
        >
          <Pencil className="size-3.5" />
        </button>
        {movable && <MoveButtons parent={parent} id={bullet.id} siblings={siblings} first={first} last={last} dispatch={dispatch} label="bullet" />}
        {movable && <HideButton id={bullet.id} hidden={isHidden} dispatch={dispatch} label="bullet" />}
      </div>
      {rewriting && <RewritePanel n={n} bullet={bullet} current={shown.text} onUse={(text, keywords) => { dispatch({ type: "use", id: bullet.id, use: { kind: "custom", text, keywords } }); setRewriting(false); }} />}
    </li>
  );
}

type Proposal = { kind: "idle" } | { kind: "running" } | { kind: "ready"; text: string; keywords: string[]; warning: string | null } | { kind: "failed"; error: string };
const QUICK = ["Shorter", "Lead with the result", "Plainer wording", "Use a job keyword only if it is true"];

function RewritePanel({ n, bullet, current, onUse }: { n: string; bullet: StudioBullet; current: string; onUse: (text: string, keywords: string[]) => void }) {
  const [instruction, setInstruction] = useState("");
  const [proposal, setProposal] = useState<Proposal>({ kind: "idle" });
  const run = async (text: string) => {
    if (proposal.kind === "running") return;
    const cliId = readSavedCliId();
    if (!cliId) return setProposal({ kind: "failed", error: "No AI CLI is set up. Choose one in Config, or edit the wording by hand." });
    setProposal({ kind: "running" });
    try {
      const r = await fetch(`/api/cv-studio/${encodeURIComponent(n)}/rewrite`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bulletId: bullet.id, instruction: text, cliId }) });
      const body = (await r.json().catch(() => ({}))) as { text?: string; keywords?: string[]; warning?: string | null; error?: string };
      setProposal(r.ok && body.text ? { kind: "ready", text: body.text, keywords: body.keywords ?? [], warning: body.warning ?? null } : { kind: "failed", error: body.error ?? "The rewrite failed." });
    } catch {
      setProposal({ kind: "failed", error: "The rewrite failed. Is the dashboard still running?" });
    }
  };
  return (
    <div className="mt-2 rounded-lg border border-brand/30 bg-brand-soft/40 p-2.5" data-testid="rewrite-panel">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (instruction.trim()) run(instruction.trim());
        }}
      >
        <input
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          maxLength={300}
          placeholder="How should this bullet change?"
          aria-label="Rewrite instruction"
          className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1 text-sm text-foreground focus:border-brand focus:outline-none"
        />
        <button type="submit" disabled={proposal.kind === "running" || !instruction.trim()} className="inline-flex items-center gap-1 rounded-full bg-brand px-3 py-1 text-xs font-medium text-brand-foreground disabled:opacity-50">
          {proposal.kind === "running" ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />} Rewrite
        </button>
      </form>
      <div className="mt-1.5 flex flex-wrap gap-1">
        {QUICK.map((q) => (
          <button key={q} type="button" disabled={proposal.kind === "running"} onClick={() => { setInstruction(q); run(q); }} className="rounded-full border border-border bg-background px-2 py-0.5 text-[11px] text-muted hover:border-brand/40 hover:text-brand-text disabled:opacity-50">
            {q}
          </button>
        ))}
      </div>
      {proposal.kind === "running" && <p className="mt-2 text-xs text-muted">Your AI CLI is drafting a rewrite. This uses tokens and can take a minute.</p>}
      {proposal.kind === "failed" && <p role="alert" className="mt-2 text-xs text-red-700 dark:text-red-300">{proposal.error}</p>}
      {proposal.kind === "ready" && (
        <div className="mt-2 rounded-md border border-border bg-background p-2 text-sm">
          <p className="leading-relaxed text-foreground" aria-label="Suggested rewrite">
            <Diff before={current} after={proposal.text} />
          </p>
          {proposal.warning && <p role="status" className="mt-1.5 text-xs text-amber-800 dark:text-amber-300">{proposal.warning}. It could read or change files while drafting this.</p>}
          <div className="mt-1.5 flex gap-2">
            <button onClick={() => onUse(proposal.text, proposal.keywords)} className="rounded-full bg-brand px-3 py-0.5 text-xs font-medium text-brand-foreground">Accept</button>
            <button onClick={() => setProposal({ kind: "idle" })} className="rounded-full px-3 py-0.5 text-xs text-muted hover:text-foreground">Reject</button>
          </div>
        </div>
      )}
    </div>
  );
}

function Diff({ before, after }: { before: string; after: string }) {
  return (
    <>
      {wordDiff(before, after).map((part, k) =>
        part.op === "same" ? (
          <span key={k}>{part.text}</span>
        ) : part.op === "del" ? (
          <del key={k} className="rounded bg-red-500/10 text-red-700 decoration-red-400/70 dark:text-red-300">{part.text}</del>
        ) : (
          <ins key={k} className="rounded bg-emerald-500/15 text-emerald-800 no-underline dark:text-emerald-300">{part.text}</ins>
        ),
      )}
    </>
  );
}
