"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Award, Check, X } from "lucide-react";
import { missingCredentials } from "@/lib/missing-credentials.mjs";
import { PROFILE_DRAFT_KEY } from "@/lib/profile-draft.mjs";

export function MissingCredentials({ report }: { report: string }) {
  const router = useRouter();
  const credentials = useMemo(() => missingCredentials(report), [report]);
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set());
  const [editing, setEditing] = useState<string | null>(null);
  const [details, setDetails] = useState("");
  const visible = credentials.filter((item) => !dismissed.has(item));

  if (!visible.length) return null;

  const confirm = (credential: string) => {
    setEditing(credential);
    setDetails(credential);
  };

  const reviewUpdate = () => {
    const value = details.trim();
    if (!value) return;
    sessionStorage.setItem(PROFILE_DRAFT_KEY, `I hold this qualification: ${value}. Add it to the Professional Qualifications or Certifications section of my master CV.`);
    router.push("/profile");
  };

  return (
    <section className="mt-4 rounded-2xl border border-brand/25 bg-brand-soft/30 px-5 py-4" aria-label="Missing qualification check">
      <div className="flex items-start gap-3">
        <Award className="mt-0.5 size-5 shrink-0 text-brand-text" />
        <div>
          <h2 className="font-medium text-foreground">Do you hold any of these requested qualifications?</h2>
          <p className="mt-1 text-sm text-muted">They appear in the advert and are missing from your current CV. Confirm one to prepare an exact CV update for your review.</p>
        </div>
      </div>
      <div className="mt-4 space-y-3">
        {visible.map((credential) => (
          <div key={credential} className="rounded-xl border border-border bg-surface/70 p-3">
            <p className="text-sm text-foreground">{credential}</p>
            {editing === credential ? (
              <div className="mt-3">
                <label className="text-xs font-medium text-muted" htmlFor="credential-details">Exact qualification, awarding body and date if known</label>
                <input id="credential-details" value={details} onChange={(event) => setDetails(event.target.value)} className="mt-1.5 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-brand/50" />
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" onClick={reviewUpdate} disabled={!details.trim()} className="inline-flex items-center gap-1.5 rounded-full bg-brand px-3 py-1.5 text-xs font-medium text-brand-foreground disabled:opacity-50">
                    <Check className="size-3.5" /> Review CV update
                  </button>
                  <button type="button" onClick={() => setEditing(null)} className="rounded-full border border-border px-3 py-1.5 text-xs text-muted">Back</button>
                </div>
              </div>
            ) : (
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" onClick={() => confirm(credential)} className="inline-flex items-center gap-1.5 rounded-full bg-brand px-3 py-1.5 text-xs font-medium text-brand-foreground">
                  <Check className="size-3.5" /> Yes, add to my CV
                </button>
                <button type="button" onClick={() => setDismissed((current) => new Set([...current, credential]))} className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs text-muted">
                  <X className="size-3.5" /> I do not hold this
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

