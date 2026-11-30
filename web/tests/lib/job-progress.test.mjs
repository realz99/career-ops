import test from "node:test";
import assert from "node:assert/strict";
import { jobProgress } from "../../src/lib/job-progress.mjs";

test("progress advances inside an observed phase without claiming completion", () => {
  const job = { status: "running", startedAt: 1_000, text: "", steps: [{ kind: "tool", label: "Read", ts: 2_000 }] };
  const first = jobProgress(job, 2_000);
  const later = jobProgress(job, 32_000);
  assert.ok(first >= 34);
  assert.ok(later > first);
  assert.ok(later < 100);
});

test("saving a report is near completion and a settled run is complete", () => {
  const running = { status: "running", startedAt: 1_000, text: "", steps: [{ kind: "status", label: "Saving report…", ts: 5_000 }] };
  assert.ok(jobProgress(running, 5_000) >= 93);
  assert.equal(jobProgress({ ...running, status: "done" }, 5_000), 100);
});

