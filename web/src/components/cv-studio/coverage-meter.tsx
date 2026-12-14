import { cn } from "@/lib/cn";
import { coverageBand } from "@/lib/keyword-coverage.mjs";
import { BookOpen } from "lucide-react";

export function CoverageMeter({ coverage, dropped, onImprove, improving, saving }: { coverage: { present: string[]; missing: string[]; pct: number | null }; dropped: string[]; onImprove: () => void; improving: boolean; saving: boolean }) {
  const total = coverage.present.length + coverage.missing.length;
  if (!total) {
    return <p className="rounded-2xl border border-border bg-surface/40 px-5 py-3 text-sm text-muted">This report has no extracted keywords, so coverage is not measured.</p>;
  }
  const band = coverageBand(coverage.pct);
  const bar = { high: "bg-emerald-500", mid: "bg-amber-500", low: "bg-red-400", unknown: "bg-muted" }[band];
  return (
    <section aria-label="Keyword coverage" className="rounded-2xl border border-border bg-surface/40 px-5 py-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-medium text-foreground">Job keyword coverage</h2>
        <p className="font-mono text-sm text-foreground" data-testid="coverage-count">
          {coverage.present.length}/{total} · {coverage.pct}%
        </p>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted/20" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={coverage.pct ?? 0}>
        <div className={cn("h-full rounded-full transition-[width] duration-300", bar)} style={{ width: `${coverage.pct ?? 0}%` }} />
      </div>
      {dropped.length > 0 && (
        <p className="mt-2 text-xs text-amber-800 dark:text-amber-300" role="status">
          Your edits removed {dropped.join(", ")}, which the tailored CV covered.
        </p>
      )}
      {coverage.missing.length > 0 && (
        <div className="mt-3 space-y-3 text-xs text-muted">
          <p>Missing: {coverage.missing.join(", ")}.</p>
          <button
            type="button"
            onClick={onImprove}
            disabled={improving || saving}
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-brand-foreground shadow-sm transition-opacity hover:opacity-90 disabled:opacity-50 sm:w-auto"
          >
            <BookOpen className={cn("size-4", improving && "animate-pulse")} />
            {improving ? "Checking Role library…" : "Review ATS wording"}
          </button>
          <p>One click checks the missing terms against your Role library. It adds nothing by itself: use an entry only where it describes work you actually did.</p>
        </div>
      )}
    </section>
  );
}
