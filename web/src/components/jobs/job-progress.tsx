"use client";

import { useEffect, useState } from "react";
import type { Job } from "@/components/jobs/job-store";
import { jobProgress } from "@/lib/job-progress.mjs";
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

  const value = jobProgress(job, now);
  return (
    <div className="w-full" aria-label={`Estimated progress ${value}%`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}>
      {showLabel && (
        <div className={cn("mb-1 flex items-center justify-between text-faint", compact ? "text-[10px]" : "text-xs")}>
          <span>{running ? "Live progress" : "Complete"}</span>
          <span className="tabular-nums">{value}%</span>
        </div>
      )}
      <div className={cn("w-full overflow-hidden rounded-full bg-surface-hover", compact ? "h-1" : "h-1.5")}>
        <div className="h-full rounded-full bg-brand transition-[width] duration-700 ease-out" style={{ width: `${value}%` }} />
      </div>
    </div>
  );
}

