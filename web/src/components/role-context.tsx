"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useJobs } from "@/components/jobs/job-store";
import { PROFILE_DRAFT_KEY } from "@/lib/profile-draft.mjs";

const button = "rounded-full border border-border px-3 py-1 text-xs font-medium text-muted hover:border-brand/40 hover:text-brand-text disabled:opacity-50 max-sm:min-h-[44px]";

/** What the candidate wants this one role's evaluation to know. */
export function RoleContext({ n, company, role }: { n: string; company: string; role: string }) {
  const router = useRouter();
  const { jobs, startJob } = useJobs();
  const [text, setText] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const page = `/pipeline/${n}`;
  const running = jobs.some((j) => j.kind === "evaluate" && j.page === page && j.status === "running");

  useEffect(() => {
    let live = true;
    fetch(`/api/role-context/${encodeURIComponent(n)}`)
      .then(async (res) => ({ ok: res.ok, body: await res.json() }))
      .then(({ ok, body }) => {
        if (!live) return;
        if (!ok) return setMessage(body.error || "The saved context could not be read.");
        setSaved(body.text);
        setText(body.text);
      })
      .catch(() => live && setMessage("The saved context could not be read."));
    return () => { live = false; };
  }, [n]);

  const save = async () => {
    setMessage("");
    try {
      const res = await fetch(`/api/role-context/${encodeURIComponent(n)}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      setSaved(body.text);
      setText(body.text);
      setMessage("Saved for this role.");
      return true;
    } catch (err) {
      setMessage((err instanceof Error && err.message) || "The context could not be saved.");
      return false;
    }
  };

  const reevaluate = async () => {
    if (text.trim() !== saved && !(await save())) return;
    startJob({ title: `Re-evaluate · ${company}`, subtitle: role, kind: "evaluate", input: n, page, reevaluate: n });
    setMessage("Re-evaluating. The score here updates when it finishes.");
  };

  const toProfile = () => {
    try {
      sessionStorage.setItem(PROFILE_DRAFT_KEY, text.trim().slice(0, 2000));
    } catch {
      return setMessage("This browser blocks tab storage. Copy the text to My Profile instead.");
    }
    router.push("/profile");
  };

  return (
    <section className="mt-8 rounded-2xl border border-border p-5 print:hidden" aria-label="Add context">
      <label htmlFor="role-context" className="text-sm font-medium">Add context for this role</label>
      <p className="mt-1 text-xs text-muted">Anything true about you that this role should know. It is kept with this role and used only when you re-evaluate it.</p>
      <textarea id="role-context" rows={4} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} disabled={saved === null} className="mt-2 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus:border-brand/50 focus:outline-none" />
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={button} onClick={save} disabled={saved === null || text.trim() === saved}>Save context</button>
        <button type="button" className={button} onClick={reevaluate} disabled={saved === null || !text.trim() || running}>{running ? "Re-evaluating…" : "Re-evaluate with context"}</button>
        <button type="button" className={button} onClick={toProfile} disabled={!text.trim()}>Also add to my master CV</button>
      </div>
      {message && <p role="status" className="mt-2 text-xs text-muted">{message}</p>}
    </section>
  );
}
