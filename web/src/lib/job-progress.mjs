/**
 * Determinate, milestone-based progress for long-running workers.
 *
 * Agent CLIs do not expose a true percentage. The UI therefore advances within
 * the current observed phase and never reaches 100 until the run settles.
 */

const PHASES = [
  { test: /queued/i, floor: 2, ceiling: 7, seconds: 20 },
  { test: /starting|launching/i, floor: 6, ceiling: 16, seconds: 25 },
  { test: /posting|advert|job description|capture/i, floor: 15, ceiling: 30, seconds: 35 },
  { test: /webfetch|reading the posting/i, floor: 24, ceiling: 42, seconds: 45 },
  { test: /read|glob|grep|cv|profile|files/i, floor: 34, ceiling: 58, seconds: 70 },
  { test: /websearch|searching the web|research/i, floor: 44, ceiling: 66, seconds: 70 },
  { test: /planning|todowrite|analys|evaluat|working|thinking/i, floor: 52, ceiling: 78, seconds: 150 },
  { test: /writing|report|edit/i, floor: 68, ceiling: 88, seconds: 100 },
  { test: /rendering pdf/i, floor: 84, ceiling: 94, seconds: 60 },
  { test: /trimming/i, floor: 90, ceiling: 96, seconds: 45 },
  { test: /saving report|saving cv|persist/i, floor: 93, ceiling: 98, seconds: 30 },
];

const DEFAULT_PHASE = { floor: 7, ceiling: 28, seconds: 55 };

function phaseForStep(step) {
  const label = String(step?.label ?? "");
  const searchable = `${step?.kind ?? ""} ${label}`;
  return PHASES.reduce((best, phase) => phase.test.test(searchable) && phase.floor > best.floor ? phase : best, DEFAULT_PHASE);
}

/**
 * @param {{ status: string, steps?: Array<{ kind?: string, label?: string, ts?: number }>, text?: string, startedAt: number }} job
 * @param {number} [now]
 */
export function jobProgress(job, now = Date.now()) {
  if (job.status !== "running") return 100;
  const steps = Array.isArray(job.steps) ? job.steps : [];
  let phase = DEFAULT_PHASE;
  let phaseAt = job.startedAt || now;
  for (const step of steps) {
    const candidate = phaseForStep(step);
    if (candidate.floor >= phase.floor) {
      phase = candidate;
      phaseAt = Number.isFinite(step.ts) ? step.ts : phaseAt;
    }
  }
  if (String(job.text ?? "").trim() && phase.floor < 72) {
    phase = { floor: 72, ceiling: 89, seconds: 100 };
    phaseAt = Math.max(phaseAt, job.startedAt || phaseAt);
  }
  const elapsedSeconds = Math.max(0, now - phaseAt) / 1_000;
  const fraction = Math.min(1, elapsedSeconds / phase.seconds);
  return Math.min(99, Math.max(1, Math.round(phase.floor + (phase.ceiling - phase.floor) * fraction)));
}

