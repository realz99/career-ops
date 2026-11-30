"use client";

import { useEffect, useState } from "react";
import type { Job } from "@/components/jobs/job-store";
import { jobProgress } from "@/lib/job-progress.mjs";
import { JOB_STALE_MS, jobIsStalled, jobLastActivity } from "@/lib/job-heartbeat.mjs";
import { cn } from "@/lib/cn";

export function JobProgress({ job, compact = false, showLabel = true }: { job: Job; compact?: boolean; showLabel?: boolean }) {
  const [now, setNow] = useState(job.startedAt);
  const running = job.status === "running";

  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [running, job.startedAt]);

  const stalled = jobIsStalled(job, now);
  const progressAt = stalled ? jobLastActivity(job) + JOB_STALE_MS : now;
  const value = jobProgress(job, progressAt);
  return (
    <div className="w-full" aria-label={`${stalled ? "Worker update paused" : "Estimated progress"} ${value}%`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}>
      {showLabel && (
        <div className={cn("mb-1 flex items-center justify-between text-faint", compact ? "text-[10px]" : "text-xs")}>
          <span>{stalled ? "Waiting for worker update" : running ? "Live progress" : "Complete"}</span>
          <span className="tabular-nums">{value}%</span>
        </div>
      )}
      <div className={cn("w-full overflow-hidden rounded-full bg-surface-hover", compact ? "h-1" : "h-1.5")}>
        <div className={cn("h-full rounded-full transition-[width] duration-700 ease-out", stalled ? "bg-amber-500" : "bg-brand")} style={{ width: `${value}%` }} />
      </div>
    </div>
  );
}

