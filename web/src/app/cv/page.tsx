import { cvPdfViewHref } from "@/lib/cv-pdf-query.mjs";
import Link from "next/link";
import { CvEditor } from "@/components/cv-editor";
import { pdfReadyReportNumbers, pipelineSummary } from "@/lib/career-ops";
import { reportNumberFromCell } from "@/lib/apply/cv-selection.mjs";

export const dynamic = "force-dynamic"; // always read fresh local files

// The editor is the page; this list is the index beside it: every evaluated
// role and the tailored CV that belongs to it, so a CV can be found by the job
// it was written for (and sent, or opened in Studio) without hunting through
// the Pipeline table.
export default async function CvPage() {
  const applications = pipelineSummary().applications;
  const rows = applications.flatMap((app) => {
    const report = reportNumberFromCell(app.report);
    return report !== null && report > 0 ? [{ app, report }] : [];
  });
  // Same source the Pipeline table uses, so "has a CV" never disagrees with the
  // CV chip on a tracker row.
  const ready = await pdfReadyReportNumbers(new Set(rows.map((r) => r.report)));

  return (
    <>
      <CvEditor />
      <section className="mx-auto max-w-6xl px-6 pb-16" aria-labelledby="job-cvs-heading">
        <div className="flex flex-wrap items-end justify-between gap-3 border-t border-border pt-8">
          <div>
            <h2 id="job-cvs-heading" className="font-display text-xl tracking-tight text-landing">CVs by job</h2>
            <p className="mt-1 text-sm text-muted">
              Every evaluated role and the tailored CV written for it. Open the CV to send it, or CV Studio to change it.
            </p>
          </div>
          <span className="text-xs tabular-nums text-faint">
            {ready.size} of {rows.length} with a CV
          </span>
        </div>
        {rows.length === 0 ? (
          <p className="mt-4 rounded-2xl border border-dashed border-border bg-surface/30 px-5 py-8 text-sm text-muted">
            No evaluated roles yet. Evaluate a posting and its tailored CV shows up here.
          </p>
        ) : (
          <ul className="mt-4 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface/40">
            {rows.map(({ app, report }) => {
              const hasCv = ready.has(report);
              return (
                <li key={app.n} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-foreground">{app.company}</p>
                    <p className="truncate text-xs text-muted">{app.role}</p>
                  </div>
                  {app.score && <span className="shrink-0 text-xs tabular-nums text-muted">{app.score}</span>}
                  {app.status && <span className="hidden shrink-0 text-xs text-faint sm:block">{app.status}</span>}
                  {hasCv ? (
                    <a
                      href={cvPdfViewHref({ application: app.n })}
                      className="shrink-0 rounded-full border border-border px-3 py-1 text-xs font-medium text-foreground transition-colors hover:border-brand/40 hover:text-brand-text"
                    >
                      Open CV
                    </a>
                  ) : (
                    <span className="shrink-0 text-xs text-faint">No CV yet</span>
                  )}
                  <Link
                    href={`/pipeline/${encodeURIComponent(app.n)}/cv-studio`}
                    className="shrink-0 rounded-full border border-border px-3 py-1 text-xs font-medium text-muted transition-colors hover:border-brand/40 hover:text-brand-text"
                  >
                    CV Studio
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}
