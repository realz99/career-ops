/** A healthy worker sends a transport keepalive every ten seconds. */
export const JOB_STALE_MS = 120_000;

/**
 * Most recent evidence that the browser heard from this worker.
 * Older saved jobs have no updatedAt, so their latest timeline step is used.
 *
 * @param {{ startedAt?: number, updatedAt?: number, endedAt?: number, steps?: Array<{ ts?: number }> }} job
 */
export function jobLastActivity(job) {
  const stepAt = Array.isArray(job?.steps)
    ? job.steps.reduce((latest, step) => Number.isFinite(step?.ts) ? Math.max(latest, step.ts) : latest, 0)
    : 0;
  return Math.max(
    Number.isFinite(job?.startedAt) ? job.startedAt : 0,
    Number.isFinite(job?.updatedAt) ? job.updatedAt : 0,
    Number.isFinite(job?.endedAt) ? job.endedAt : 0,
    stepAt,
  );
}

/** @param {{ status?: string }} job @param {number} [now] */
export function jobIsStalled(job, now = Date.now()) {
  return job?.status === "running" && now - jobLastActivity(job) >= JOB_STALE_MS;
}

/** @param {ReturnType<typeof jobLastActivity>} lastActivity @param {number} now */
export function stalledForLabel(lastActivity, now) {
  const seconds = Math.max(0, Math.floor((now - lastActivity) / 1_000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m`;
}
