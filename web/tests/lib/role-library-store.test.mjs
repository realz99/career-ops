// web/tests/lib/role-library-store.test.mjs — the state machine behind
// Settings → My tasks. The route owns validation and the atomic write; ids,
// append and removal live here so the second-add count bug cannot come back
// untested.
//
// Run:  node --test tests/lib/role-library-store.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { appendCandidateTask, removeCandidateTask } from "../../src/lib/role-library-store.mjs";

test("adds a first task with id 1 and count 1", () => {
  const merged = appendCandidateTask([], { title: "SIEM triage" });
  assert.equal(merged.id, 1);
  assert.equal(merged.count, 1);
  assert.equal(merged.task.id, 1);
  assert.deepEqual(merged.roles, [{ title: "SIEM triage", id: 1 }]);
});

test("adds a second task without renumbering the first or miscounting", () => {
  const merged = appendCandidateTask([{ title: "First", id: 1 }], { title: "Second" });
  assert.equal(merged.id, 2);
  assert.equal(merged.count, 2);
  assert.deepEqual(merged.roles.map((role) => [role.id, role.title]), [
    [1, "First"],
    [2, "Second"],
  ]);
});

test("accepts a whole my-tasks.json as well as a roles array", () => {
  const merged = appendCandidateTask({ roles: [{ id: 4 }, { id: 9 }] }, { title: "Next" });
  assert.equal(merged.id, 10, "the highest id wins, so a removed middle id is not reused");
  assert.equal(merged.count, 3);
});

test("removes one task and reports a miss instead of rewriting", () => {
  const roles = [{ id: 1 }, { id: 3 }];
  const removed = removeCandidateTask(roles, 3);
  assert.equal(removed.removed, true);
  assert.equal(removed.count, 1);
  assert.deepEqual(removed.roles, [{ id: 1 }]);

  const missing = removeCandidateTask(roles, 2);
  assert.equal(missing.removed, false);
  assert.equal(missing.count, 2);
});
