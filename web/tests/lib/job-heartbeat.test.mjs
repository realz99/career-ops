import test from "node:test";
import assert from "node:assert/strict";
import { JOB_STALE_MS, jobIsStalled, jobLastActivity, stalledForLabel } from "../../src/lib/job-heartbeat.mjs";

test("a running worker stalls only after its latest heartbeat", () => {
  const job = {
    status: "running",
    startedAt: 1_000,
    updatedAt: 20_000,
    steps: [{ kind: "status", label: "Working", ts: 10_000 }],
  };
  assert.equal(jobLastActivity(job), 20_000);
  assert.equal(jobIsStalled(job, 20_000 + JOB_STALE_MS - 1), false);
  assert.equal(jobIsStalled(job, 20_000 + JOB_STALE_MS), true);
});

test("a timeline update supports older jobs and settled jobs never stall", () => {
  const job = { status: "running", startedAt: 1_000, steps: [{ ts: 4_000 }, { ts: 9_000 }] };
  assert.equal(jobLastActivity(job), 9_000);
  assert.equal(jobIsStalled({ ...job, status: "done" }, 9_000 + JOB_STALE_MS), false);
  assert.equal(stalledForLabel(0, 125_000), "2m");
});
