import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ACTIVE_RUN_MAX_AGE_MS, activeRunStatus, beginActiveRun } from "../../src/lib/active-runs.mjs";

test("an active run can be checked, touched and ended", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-ops-active-run-"));
  try {
    const run = beginActiveRun({ root, runId: "job-123", kind: "cover", now: 1_000 });
    assert.deepEqual(activeRunStatus(root, "job-123", 2_000), {
      active: true,
      kind: "cover",
      startedAt: 1_000,
      updatedAt: 1_000,
    });
    run.touch(1_500);
    assert.equal(activeRunStatus(root, "job-123", 2_000).updatedAt, 1_500);
    run.end();
    assert.deepEqual(activeRunStatus(root, "job-123", 2_000), { active: false });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("stale status files do not report a worker as active", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-ops-stale-run-"));
  try {
    beginActiveRun({ root, runId: "job-old", kind: "pdf", now: 1_000 });
    assert.deepEqual(activeRunStatus(root, "job-old", 1_000 + ACTIVE_RUN_MAX_AGE_MS), { active: false });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
