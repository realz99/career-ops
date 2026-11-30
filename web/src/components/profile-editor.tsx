"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { PageFrame } from "@/components/page-frame";
import { resolveCliId } from "@/lib/saved-cli";
import { PROFILE_DRAFT_KEY } from "@/lib/profile-draft.mjs";

type Proposal = { section: string; after: string; replace: string; lines: string[] };
type Proposed = {
  proposal: Proposal;
  flagged: string[];
  base: { hash: string; mtimeMs: number };
  diff: { lead: string[]; removed: string[]; added: string[]; trail: string[] };
  warning: string | null;
};

const field = "mt-2 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus:border-brand/50 focus:outline-none";
const primary = "inline-flex items-center gap-1.5 rounded-full bg-brand px-4 py-1.5 text-sm font-medium text-brand-foreground hover:bg-brand-200 disabled:opacity-50 max-sm:min-h-[44px]";
const secondary = "rounded-full border border-border px-4 py-1.5 text-sm text-muted hover:text-foreground max-sm:min-h-[44px]";

function Lines({ context, changed, trail, sign, tone }: { context: string[]; changed: string[]; trail: string[]; sign: string; tone: string }) {
  const row = (text: string, key: string, mark = " ", cls = "text-muted") => (
    <div key={key} className={`whitespace-pre-wrap break-words px-2 ${cls}`}>{mark} {text || " "}</div>
  );
  return (
    <div className="mt-1 rounded-lg border border-border bg-surface/30 py-2 font-mono text-xs leading-relaxed">
      {context.map((l, i) => row(l, `c${i}`))}
      {changed.map((l, i) => row(l, `x${i}`, sign, tone))}
      {trail.map((l, i) => row(l, `t${i}`))}
    </div>
  );
}

export function ProfileEditor() {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<"" | "propose" | "approve">("");
  const [message, setMessage] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const [proposed, setProposed] = useState<Proposed | null>(null);
  const [edited, setEdited] = useState("");
  // Discard while the model is still thinking must not show its answer later.
  const seq = useRef(0);

  useEffect(() => {
    try {
      const draft = sessionStorage.getItem(PROFILE_DRAFT_KEY);
      if (draft) setText(draft);
      sessionStorage.removeItem(PROFILE_DRAFT_KEY);
    } catch {
      /* private mode */
    }
  }, []);

  const propose = async () => {
    const run = ++seq.current;
    setBusy("propose");
    setMessage(null);
    setProposed(null);
    try {
      const cliId = await resolveCliId();
      if (!cliId) throw new Error("No AI CLI is set up. Choose one in Config.");
      const res = await fetch("/api/profile-editor", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ input: text, cliId }) });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Could not prepare a proposal.");
      if (run !== seq.current) return;
      setProposed(body);
      setEdited(body.proposal.lines.join("\n"));
    } catch (err) {
      if (run === seq.current) setMessage({ tone: "bad", text: err instanceof Error ? err.message : "Could not prepare a proposal." });
    } finally {
      if (run === seq.current) setBusy("");
    }
  };

  const discard = () => {
    seq.current++;
    setProposed(null);
    setBusy("");
    setMessage({ tone: "ok", text: "Discarded. Nothing was written." });
  };

  const approve = async () => {
    if (!proposed) return;
    setBusy("approve");
    setMessage(null);
    try {
      const res = await fetch("/api/profile-editor", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ proposal: { ...proposed.proposal, lines: edited.split("\n") }, base: proposed.base }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Could not save your CV.");
      setProposed(null);
      setText("");
      setMessage({ tone: "ok", text: `Saved to your master CV. New evaluations and CVs will use it. The previous version is in .career-ops-web/backups/cv/${body.backup}.` });
    } catch (err) {
      setMessage({ tone: "bad", text: err instanceof Error ? err.message : "Could not save your CV." });
    } finally {
      setBusy("");
    }
  };

  return (
    <PageFrame className="max-w-4xl">
      <h1 className="font-display text-3xl tracking-tight text-landing">My Profile</h1>
      <p className="mt-2 text-sm text-muted">Add to your master CV in plain English. You see the exact change first, and nothing is saved until you approve it.</p>
      <label className="mt-6 block text-sm font-medium" htmlFor="profile-addition">Add something new: a certificate, role, achievement or skill</label>
      <textarea id="profile-addition" className={field} rows={5} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} disabled={busy !== "" || proposed !== null} />
      {!proposed && (
        <div className="mt-3 flex items-center gap-3">
          <button type="button" className={primary} onClick={propose} disabled={!text.trim() || busy !== ""}>
            {busy === "propose" && <Loader2 className="size-4 animate-spin" />} {busy === "propose" ? "Preparing…" : "Show me the change"}
          </button>
          {busy === "propose" && <button type="button" className={secondary} onClick={discard}>Discard</button>}
          <span className="text-xs text-faint">Uses one AI call. Takes up to two minutes.</span>
        </div>
      )}
      {message && <p role="status" className={`mt-4 text-sm ${message.tone === "ok" ? "text-brand-text" : "text-red-700 dark:text-red-400"}`}>{message.text}</p>}
      {proposed && (
        <section className="mt-6 rounded-2xl border border-border p-5" aria-label="Proposed change">
          <p className="text-sm">Section: <strong>{proposed.proposal.section}</strong></p>
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <div>
              <p className="text-xs uppercase tracking-wide text-faint">Before</p>
              <Lines context={proposed.diff.lead} changed={proposed.diff.removed} trail={proposed.diff.trail} sign="−" tone="bg-red-500/10" />
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-faint">After</p>
              <Lines context={proposed.diff.lead} changed={edited.split("\n")} trail={proposed.diff.trail} sign="+" tone="bg-emerald-500/10" />
            </div>
          </div>
          <label className="mt-4 block text-sm font-medium" htmlFor="profile-lines">Edit the wording if you want to</label>
          <textarea id="profile-lines" className={`${field} font-mono`} rows={Math.min(10, edited.split("\n").length + 1)} value={edited} onChange={(e) => setEdited(e.target.value)} disabled={busy !== ""} />
          {proposed.flagged.length > 0 && (
            <p className="mt-3 text-sm text-amber-800 dark:text-amber-400">Check these words, which you did not write: {proposed.flagged.join(", ")}.</p>
          )}
          {proposed.warning && <p className="mt-2 text-xs text-muted">{proposed.warning}</p>}
          <div className="mt-4 flex gap-3">
            <button type="button" className={primary} onClick={approve} disabled={busy !== "" || !edited.trim()}>{busy === "approve" ? "Saving…" : "Approve and save"}</button>
            <button type="button" className={secondary} onClick={discard} disabled={busy === "approve"}>Discard</button>
          </div>
        </section>
      )}
    </PageFrame>
  );
}
