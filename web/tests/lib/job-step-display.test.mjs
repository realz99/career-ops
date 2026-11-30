import assert from "node:assert/strict";
import test from "node:test";
import { displayJobSteps } from "../../src/lib/job-step-display.mjs";

test("cover worker steps hide sandbox noise and collapse repeated shell reads", () => {
  const steps = [
    { kind: "status", label: "Codex is only partly restricted: this worker has to open urls it is handed, which its sandbox only allows alongside write access — its writes are confined to the project folder, not blocked", ts: 1 },
    { kind: "status", label: "Agent ready", ts: 2 },
    { kind: "tool", label: "Bash", ts: 3 },
    { kind: "tool", label: "Bash", ts: 4 },
    { kind: "tool", label: "Bash", ts: 5 },
  ];

  assert.deepEqual(displayJobSteps(steps, "cover"), [
    { kind: "tool", label: "Reading application evidence", ts: 3, count: 3 },
  ]);
});

test("different worker phases remain separate and repeated phases collapse globally", () => {
  const steps = [
    { kind: "tool", label: "Read", ts: 1 },
    { kind: "tool", label: "Grep", ts: 2 },
    { kind: "tool", label: "Read", ts: 3 },
    { kind: "status", label: "Finished", ts: 4 },
  ];

  assert.deepEqual(displayJobSteps(steps, "cover").map(({ label, count }) => ({ label, count })), [
    { label: "Reading application evidence", count: 2 },
    { label: "Finding relevant evidence", count: 1 },
    { label: "Finished", count: 1 },
  ]);
});
