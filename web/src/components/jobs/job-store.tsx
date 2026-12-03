"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { scoreTone } from "@/lib/format";
import { resolveCliId } from "@/lib/saved-cli";
import { createWorkerFeedback } from "@/lib/worker-feedback.mjs";
import { droppedConnectionLabel } from "@/lib/job-error-hint.mjs";
import { readJobStream } from "@/lib/job-stream.mjs";
import { createJobsPersister, restoreStoredJobs, saveJobsAfterOpen } from "@/lib/jobs-persist.mjs";
import { jobIsStalled } from "@/lib/job-heartbeat.mjs";
import type { EVALUATION_GATE_REASONS } from "@/lib/evaluation-gate.mjs";
import { createRunSlots, DEFAULT_MAX_PARALLEL_RUNS, MAX_PARALLEL_RUNS_KEY, parseMaxParallelRuns } from "@/lib/run-slots.mjs";

export type JobStep = { kind: "tool" | "status"; label: string; ts: number };
export type JobGate = { reason: (typeof EVALUATION_GATE_REASONS)[number]; message: string; confirmationRequired: boolean };
export type JobResult = { score: number | null; summary: string; tone: "good" | "warn" | "bad" | "muted" };
export type StartOpts = { title: string; subtitle?: string; kind: string; input: string; page?: string; batchId?: string; brief?: Record<string, string>; evaluationSections?: string[]; jobDescription?: string; reevaluate?: string };

export type Job = {
  id: string;
  title: string;
  subtitle?: string;
  page?: string; // route the job was launched from / refers to
  input?: string; // the URL/posting it processed (links inbox rows to their worker)
  kind?: string;
  evaluationSections?: string[];
  // A cover run's answers to modes/cover.md Step 6, kept so a failed run still
  // shows them on its run page and refills the form (#7441). Read through
  // storedCoverBrief(): a job restored from localStorage may predate this.
  brief?: Record<string, string>;
  batchId?: string; // groups jobs fired together (e.g. "evaluate all Anthropic")
  retry?: StartOpts;
  status: "running" | "done" | "error" | "gated";
  gate?: JobGate;
  steps: JobStep[];
  text: string;
  result?: JobResult;
  cost?: { tokens: number; usd?: number }; // per-run token cost (Claude result event) — local only
  reportN?: number | null;
  startedAt: number;
  updatedAt?: number;
  connectedAt?: number;
  endedAt?: number;
};

export type WorkerCheck = "active" | "starting" | "stopped" | "unknown";

type Ctx = {
  jobs: Job[];
  ready: boolean;
  startJob: (opts: StartOpts) => string | null;
  checkJob: (id: string) => Promise<WorkerCheck>;
  retryJob: (id: string) => string | null;
  canRetryJob: (id: string) => boolean;
  removeJob: (id: string) => void;
  clearFinished: () => void;
};

const JobsContext = createContext<Ctx | null>(null);
export function useJobs() {
  const c = useContext(JobsContext);
  if (!c) throw new Error("useJobs must be used within <JobsProvider>");
  return c;
}

const JOBS_KEY = "career-ops:jobs";

function maxParallelRuns(): number {
  try {
    return parseMaxParallelRuns(localStorage.getItem(MAX_PARALLEL_RUNS_KEY));
  } catch {
    return DEFAULT_MAX_PARALLEL_RUNS;
  }
}
// One pool per tab, shared by every JobsProvider render.
const runSlots = createRunSlots(maxParallelRuns);

async function droppedRunLabel(runId: string): Promise<string> {
  try {
    const res = await fetch(`/api/run?runId=${encodeURIComponent(runId)}`);
    const status = await res.json();
    return droppedConnectionLabel(res.ok ? status?.active : null);
  } catch {
    return droppedConnectionLabel(null);
  }
}

function parseVerdict(text: string): JobResult {
  const m = text.match(/VERDICT:\s*([\d.]+)\s*\/\s*5\s*[—:|-]+\s*(.+)/i);
  if (m) {
    const score = parseFloat(m[1]);
    return { score, summary: m[2].trim().replace(/\s+/g, " ").slice(0, 90), tone: scoreTone(`${score}`) };
  }
  const s = text.match(/\b([0-5](?:\.\d)?)\s*\/\s*5\b/);
  if (s) {
    const score = parseFloat(s[1]);
    return { score, summary: "", tone: scoreTone(`${score}`) };
  }
  return { score: null, summary: "", tone: "muted" };
}

function retryOptions(job: Job | undefined): StartOpts | null {
  if (!job) return null;
  if (job.retry) return {
    ...job.retry,
    brief: job.retry.brief ? { ...job.retry.brief } : undefined,
    evaluationSections: job.retry.evaluationSections ? [...job.retry.evaluationSections] : undefined,
  };
  if (!job.kind || typeof job.input !== "string") return null;
  return {
    title: job.title,
    subtitle: job.subtitle,
    kind: job.kind,
    input: job.input,
    page: job.page,
    batchId: job.batchId,
    brief: job.brief ? { ...job.brief } : undefined,
    evaluationSections: job.evaluationSections ? [...job.evaluationSections] : undefined,
  };
}

export function JobsProvider({ children }: { children: React.ReactNode }) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [ready, setReady] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const feedback = useRef<ReturnType<typeof createWorkerFeedback> | null>(null);
  useEffect(() => {
    const owner = createWorkerFeedback(setAnnouncement);
    feedback.current = owner;
    return () => { owner.dispose(); feedback.current = null; };
  }, []);
  const seq = useRef(0);
  const jobsRef = useRef<Job[]>([]);
  const requests = useRef(new Map<string, StartOpts>());
  const controllers = useRef(new Map<string, AbortController>());
  const checking = useRef(new Set<string>());
  const lastAutomaticCheck = useRef(new Map<string, number>());
  // Jobs removed while queued for a run slot; they must never start.
  const removed = useRef(new Set<string>());

  useEffect(() => {
    jobsRef.current = jobs;
  }, [jobs]);

  // Restore first. setReady in this effect, and save only on a later render
  // where ready is already true. Saving from a ref flipped in this same
  // commit still sees the initial empty list and writes it over storage.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(JOBS_KEY);
      const arr = raw ? JSON.parse(raw) : null;
      if (Array.isArray(arr)) setJobs(restoreStoredJobs(arr, Date.now()));
    } catch {
      /* ignore */
    }
    setReady(true);
  }, []);

  // persist. Every streamed chunk replaces `jobs`, so writes go through the
  // persister: at once when nothing runs, at most once a second while a job
  // streams, and flushed when the page is hidden or the provider unmounts.
  const persister = useRef<ReturnType<typeof createJobsPersister<Job>> | null>(null);
  if (persister.current === null) {
    persister.current = createJobsPersister<Job>({
      write: (list) => {
        try {
          localStorage.setItem(JOBS_KEY, JSON.stringify(list.slice(0, 40)));
        } catch {
          /* quota */
        }
      },
      isActive: (list) => list.some((j) => j.status === "running"),
    });
  }
  useEffect(() => {
    const owner = persister.current;
    const flush = () => owner?.flush();
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);
  useEffect(() => {
    saveJobsAfterOpen(persister.current, ready, jobs);
  }, [jobs, ready]);

  const patch = useCallback((id: string, fn: (j: Job) => Job) => {
    setJobs((js) => js.map((j) => (j.id === id ? fn(j) : j)));
  }, []);

  const startJob = useCallback(
    (opts: StartOpts): string | null => {
      const id = `job-${Date.now()}-${seq.current++}`;
      const startedAt = Date.now();
      const controller = new AbortController();
      const retry = {
        ...opts,
        brief: opts.brief ? { ...opts.brief } : undefined,
        evaluationSections: opts.evaluationSections ? [...opts.evaluationSections] : undefined,
      };
      requests.current.set(id, retry);
      controllers.current.set(id, controller);
      const job: Job = {
        id,
        title: opts.title,
        subtitle: opts.subtitle,
        page: opts.page,
        input: opts.input,
        kind: opts.kind,
        evaluationSections: opts.evaluationSections ? [...opts.evaluationSections] : undefined,
        brief: opts.brief ? { ...opts.brief } : undefined,
        batchId: opts.batchId,
        retry,
        status: "running",
        steps: [{ kind: "status", label: "Starting…", ts: startedAt }],
        text: "",
        startedAt,
        updatedAt: startedAt,
      };
      setJobs((js) => [job, ...js]);

      // Declared before resolveCliId() so its stale-CLI notice lands in the log
      // sent to /api/runs/save, not only in the live job.
      const steps: JobStep[] = [];
      (async () => {
        // Heavy runs wait for a free slot (run-slots.mjs), so a shortlist does
        // not start every evaluation at once.
        const release = await runSlots.acquire(opts.kind, (position) => {
          const now = Date.now();
          const step: JobStep = { kind: "status", label: `Queued: ${position} waiting (at most ${maxParallelRuns()} at once)`, ts: now };
          steps.push(step);
          patch(id, (j) => ({ ...j, updatedAt: now, steps: [...j.steps, step] }));
        });
        // Removed from the list while it waited: never start it.
        if (removed.current.has(id)) {
          removed.current.delete(id);
          release();
          return;
        }
        try {
          // resolveCliId() validates the saved id against what is installed; a
          // bare readSavedCliId() here would short-circuit that check and launch
          // a run against an uninstalled CLI (#4012).
          // A stale saved id is replaced silently otherwise — name the switch in
          // the job log so a transient "not installed" can't rewrite the user's
          // choice without a record.
          const cliId = await resolveCliId((stale, replacement, reason) => {
            // "Switched off" is not "not installed": the engine is on this
            // machine, one click in Config brings it back, and the saved choice
            // is kept — so say which switch moved the run.
            const label =
              reason === "switched-off"
                ? replacement
                  ? `Saved CLI '${stale}' is switched off — using '${replacement}'`
                  : `Saved CLI '${stale}' is switched off — switch an engine on in Config`
                : replacement
                  ? `Saved CLI '${stale}' is not installed — using '${replacement}'`
                  : `Saved CLI '${stale}' is not installed`;
            const now = Date.now();
            const step: JobStep = { kind: "status", label, ts: now };
            steps.push(step);
            patch(id, (j) => ({ ...j, updatedAt: now, steps: [...j.steps, step] }));
          });
          if (!cliId) {
            const now = Date.now();
            feedback.current?.push({ ...job, status: "error" });
            patch(id, (j) => ({
              ...j,
              status: "error",
              updatedAt: now,
              endedAt: now,
              steps: [...j.steps, { kind: "status", label: "No usable AI engine — open Config and switch one on", ts: now }],
            }));
            return;
          }
          let text = "";
          let verdictLine = ""; // latched separately so the 8000-char tail can't drop it
          let doneTokens = 0; // per-run token cost, forwarded on the done event (#6)
          let doneCostUsd: number | null = null;
          let doneReportN: number | null = null;
          let finished = false;
          const finish = (status: "done" | "error" | "gated", lastLabel?: string, gate?: JobGate) => {
            if (finished) return;
            finished = true;
            const now = Date.now();
            controllers.current.delete(id);
            feedback.current?.push({ ...job, status });
            const result = status === "done" ? parseVerdict(verdictLine || text) : undefined;
            const cost = status !== "error" && doneTokens > 0 ? { tokens: doneTokens, usd: doneCostUsd ?? undefined } : undefined;
            patch(id, (j) => ({
              ...j,
              status,
              gate,
              result,
              cost,
              reportN: doneReportN,
              updatedAt: now,
              endedAt: now,
              steps: lastLabel ? [...j.steps, { kind: "status", label: lastLabel, ts: now }] : j.steps,
            }));
            // persist a readable log file so the CLI/assistant can read past runs
            if (status === "done" || status === "gated") {
              fetch("/api/runs/save", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ id, title: opts.title, subtitle: opts.subtitle, page: opts.page, input: opts.input, status, gate, result, cost, steps, output: text }),
              }).catch(() => {});
              // Tell server-snapshot surfaces (Today, pipeline) to refetch — the
              // worker just wrote a real tracker row / report they don't yet see.
              if (status === "done" && typeof window !== "undefined" && (opts.kind === "evaluate" || opts.kind === "pdf")) {
                window.dispatchEvent(new CustomEvent("co-job-done", { detail: { kind: opts.kind, input: opts.input } }));
              }
            }
          };

          try {
            const res = await fetch("/api/run", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ kind: opts.kind, input: opts.input, cliId, brief: opts.brief, evaluationSections: opts.evaluationSections, jobDescription: opts.jobDescription, reevaluate: opts.reevaluate, runId: id, title: opts.title, page: opts.page }),
              signal: controller.signal,
            });
            if (!res.ok || !res.body) {
              const e = await res.json().catch(() => ({}));
              finish("error", e.error || "Failed to start");
              return;
            }
            const connectedAt = Date.now();
            patch(id, (j) => ({ ...j, connectedAt, updatedAt: connectedAt }));
            const completion = await readJobStream(res.body, (ev) => {
              const now = Date.now();
              if (ev.type === "keepalive") {
                patch(id, (j) => ({ ...j, updatedAt: now }));
                return;
              }
              if (ev.type === "tool") {
                const step: JobStep = { kind: "tool", label: ev.name, ts: now };
                steps.push(step);
                patch(id, (j) => ({ ...j, updatedAt: now, steps: [...j.steps, step] }));
              } else if (ev.type === "status") {
                const step: JobStep = { kind: "status", label: ev.label, ts: now };
                steps.push(step);
                patch(id, (j) => ({ ...j, updatedAt: now, steps: [...j.steps, step] }));
              } else if (ev.type === "text") {
                const full = text + ev.text;
                const vm = full.match(/VERDICT:[^\n]*/i);
                if (vm) verdictLine = vm[0];
                text = full.slice(-8000);
                patch(id, (j) => ({ ...j, updatedAt: now, text }));
              }
            });
            if (completion.status === "error") {
              // A dropped page does not stop an evaluation, so ask the server before
              // telling the user to run it again.
              const dropped = opts.kind === "evaluate" && completion.message === "Connection error";
              finish("error", dropped ? await droppedRunLabel(id) : completion.message);
              return;
            }
            doneTokens = completion.tokens ?? 0;
            doneCostUsd = completion.costUsd ?? null;
            if (completion.status === "gated") {
              finish("gated", "Evaluation stopped — review the reason", {
                reason: completion.reason,
                message: completion.message,
                confirmationRequired: completion.confirmationRequired,
              });
              return;
            }
            doneReportN = typeof completion.reportN === "number" ? completion.reportN : null;
            finish("done", "Done");
          } catch {
            finish("error", controller.signal.aborted ? "Stopped before retry" : "Connection error");
          }
        } finally {
          controllers.current.delete(id);
          release();
        }
      })();

      return id;
    },
    [patch],
  );

  const checkJob = useCallback(async (id: string): Promise<WorkerCheck> => {
    try {
      const res = await fetch(`/api/run?runId=${encodeURIComponent(id)}`, { cache: "no-store" });
      const status = await res.json().catch(() => null);
      if (!res.ok || typeof status?.active !== "boolean") return "unknown";
      const now = Date.now();
      if (status.active) {
        patch(id, (job) => {
          if (job.status !== "running") return job;
          const label = "Server check confirmed this worker is still running";
          const last = job.steps.at(-1)?.label;
          return {
            ...job,
            updatedAt: now,
            steps: last === label ? job.steps : [...job.steps, { kind: "status", label, ts: now }],
          };
        });
        return "active";
      }
      const current = jobsRef.current.find((job) => job.id === id);
      if (current?.status === "running" && !current.connectedAt) return "starting";
      patch(id, (job) => job.status === "running" ? {
        ...job,
        status: "error",
        updatedAt: now,
        endedAt: now,
        steps: [...job.steps, { kind: "status", label: "The worker stopped reporting and is no longer running. Retry from the saved input.", ts: now }],
      } : job);
      return "stopped";
    } catch {
      return "unknown";
    }
  }, [patch]);

  const retryJob = useCallback((id: string): string | null => {
    const opts = requests.current.get(id) ?? retryOptions(jobsRef.current.find((job) => job.id === id));
    if (!opts) return null;
    removed.current.add(id);
    controllers.current.get(id)?.abort();
    controllers.current.delete(id);
    const now = Date.now();
    patch(id, (job) => job.status === "running" ? {
      ...job,
      status: "error",
      updatedAt: now,
      endedAt: now,
      steps: [...job.steps, { kind: "status", label: "Stopped and restarted from the same input", ts: now }],
    } : job);
    return startJob(opts);
  }, [patch, startJob]);

  const canRetryJob = useCallback((id: string) => requests.current.has(id) || retryOptions(jobsRef.current.find((job) => job.id === id)) !== null, []);

  useEffect(() => {
    if (!ready) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      for (const job of jobsRef.current) {
        if (!jobIsStalled(job) || checking.current.has(job.id)) continue;
        if (now - (lastAutomaticCheck.current.get(job.id) ?? 0) < 60_000) continue;
        lastAutomaticCheck.current.set(job.id, now);
        checking.current.add(job.id);
        void checkJob(job.id).finally(() => checking.current.delete(job.id));
      }
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [checkJob, ready]);

  const removeJob = useCallback((id: string) => {
    removed.current.add(id);
    controllers.current.get(id)?.abort();
    controllers.current.delete(id);
    requests.current.delete(id);
    lastAutomaticCheck.current.delete(id);
    setJobs((js) => js.filter((j) => j.id !== id));
  }, []);
  const clearFinished = useCallback(() => setJobs((js) => {
    for (const job of js) {
      if (job.status === "running") continue;
      requests.current.delete(job.id);
      controllers.current.delete(job.id);
      lastAutomaticCheck.current.delete(job.id);
    }
    return js.filter((j) => j.status === "running");
  }), []);

  // A new object only when the list or an action changes, not on every render
  // of this provider (the screen-reader announcement re-renders it too).
  const value = useMemo(
    () => ({ jobs, ready, startJob, checkJob, retryJob, canRetryJob, removeJob, clearFinished }),
    [jobs, ready, startJob, checkJob, retryJob, canRetryJob, removeJob, clearFinished],
  );

  return (
    <JobsContext.Provider value={value}>
      {children}
      <div role="status" aria-label="Worker task status" aria-live="polite" aria-atomic="true" className="sr-only">{announcement}</div>
    </JobsContext.Provider>
  );
}
