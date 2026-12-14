"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ExternalLink, Link2, Loader2 } from "lucide-react";
import { BackLink } from "@/components/back-link";
import { PageFrame } from "@/components/page-frame";
import { jdBlocks } from "@/lib/advert.mjs";
import { postingUrl } from "@/lib/posting-url.mjs";

type Advert = { url: string; company: string; role: string; captured: string; body: string };
type Block = { kind: "heading"; text: string } | { kind: "list"; items: string[] } | { kind: "paragraph"; text: string };

/**
 * A pasted job advert, shown as it was saved, with the posting link the user
 * may only have found later. The link is stored on the saved advert itself
 * (capture-jd.mjs `--attach`), so the Pipeline row keeps citing the description
 * that was actually pasted.
 */
export function AdvertView({ reference, advert }: { reference: string; advert: Advert }) {
  const router = useRouter();
  const [url, setUrl] = useState(advert.url);
  const [editing, setEditing] = useState(!advert.url);
  const [draft, setDraft] = useState(advert.url);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const blocks = jdBlocks(advert.body) as Block[];

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const clean = postingUrl(draft);
    if (!clean) {
      setError("Enter the job's web link, starting with https://.");
      return;
    }
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      const response = await fetch("/api/pipeline/link", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ref: reference, url: clean }),
      });
      const result = (await response.json().catch(() => null)) as
        | { ok: true; url: string }
        | { ok: false; error?: string }
        | null;
      if (!response.ok || !result || !result.ok) {
        setError((result && !result.ok && result.error) || "Could not save that link. Try again.");
        return;
      }
      setUrl(result.url);
      setDraft(result.url);
      setEditing(false);
      setSaved(true);
      router.refresh();
    } catch {
      setError("Could not reach career-ops to save that link.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <PageFrame className="max-w-3xl">
      <BackLink
        href="/pipeline?tab=INBOX"
        className="inline-flex items-center gap-1.5 text-sm text-muted transition-colors hover:text-brand-text"
      >
        <ArrowLeft className="size-4" /> Pipeline
      </BackLink>

      <header className="mt-5">
        <p className="font-mono text-xs uppercase tracking-[0.18em] text-faint">Saved advert</p>
        <h1 className="mt-2 font-display text-3xl tracking-tight text-landing">
          {advert.company || advert.role || "Saved job description"}
        </h1>
        {advert.company && advert.role && <p className="mt-1 text-muted">{advert.role}</p>}
      </header>

      <section aria-labelledby="advert-link-heading" className="mt-6 rounded-2xl border border-border bg-surface/50 p-4 sm:p-5">
        <div className="flex items-start gap-2.5">
          <Link2 aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-brand-text" />
          <div className="min-w-0">
            <h2 id="advert-link-heading" className="text-sm font-medium text-foreground">Job posting link</h2>
            <p className="mt-1 text-xs text-muted">
              Saved with this advert for the next time you open it. Nothing is fetched or evaluated.
            </p>
          </div>
        </div>

        {url && !editing ? (
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-w-0 items-center gap-1.5 break-all text-sm text-brand-text hover:underline"
            >
              {url} <ExternalLink aria-hidden="true" className="size-3.5 shrink-0" />
            </a>
            <button
              type="button"
              onClick={() => {
                setEditing(true);
                setDraft(url);
                setSaved(false);
                setError("");
              }}
              className="text-xs font-medium text-muted underline decoration-border underline-offset-2 hover:text-brand-text"
            >
              Change link
            </button>
          </div>
        ) : (
          <form onSubmit={save} className="mt-3">
            <label htmlFor="advert-link-input" className="sr-only">Job posting link</label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                id="advert-link-input"
                type="url"
                inputMode="url"
                autoComplete="url"
                spellCheck={false}
                value={draft}
                onChange={(event) => {
                  setDraft(event.target.value);
                  setError("");
                  setSaved(false);
                }}
                placeholder="https://…"
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? "advert-link-error" : undefined}
                className="min-w-0 flex-1 rounded-lg border border-border bg-surface/70 px-3 py-1.5 text-sm text-foreground outline-none placeholder:text-faint focus:border-brand/50"
              />
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-full bg-brand px-4 py-1.5 text-sm font-medium text-brand-foreground transition-colors hover:bg-brand-200 disabled:opacity-60"
                >
                  {busy && <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />}
                  {busy ? "Saving…" : url ? "Save link" : "Add link"}
                </button>
                {url && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setEditing(false);
                      setDraft(url);
                      setError("");
                    }}
                    className="rounded-full border border-border px-3 py-1.5 text-sm text-muted transition-colors hover:text-foreground disabled:opacity-60"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </div>
          </form>
        )}

        {error && (
          <p id="advert-link-error" role="alert" className="mt-2 text-xs text-red-700 dark:text-red-400">
            {error}
          </p>
        )}
        {saved && !error && (
          <p role="status" className="mt-2 text-xs text-brand-text">Posting link saved.</p>
        )}
      </section>

      <section aria-labelledby="advert-description-heading" className="mt-8">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 id="advert-description-heading" className="font-display text-xl tracking-tight text-landing">Job description</h2>
          {advert.captured && <p className="text-xs text-faint">Saved {advert.captured}</p>}
        </div>
        <div className="mt-3 rounded-2xl border border-border bg-surface/30 px-5 py-5 sm:px-6">
          {blocks.length === 0 ? (
            <p className="text-sm text-muted">This saved advert has no description text.</p>
          ) : (
            <div className="space-y-4 text-sm leading-6 text-foreground">
              {blocks.map((block, index) => {
                if (block.kind === "heading") {
                  return (
                    <h3 key={index} className="pt-1 font-display text-lg tracking-tight text-landing first:pt-0">
                      {block.text}
                    </h3>
                  );
                }
                if (block.kind === "list") {
                  return (
                    <ul key={index} className="list-disc space-y-1.5 pl-5">
                      {block.items.map((item, itemIndex) => (
                        <li key={itemIndex}>{item}</li>
                      ))}
                    </ul>
                  );
                }
                return (
                  <p key={index} className="whitespace-pre-line">
                    {block.text}
                  </p>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </PageFrame>
  );
}
