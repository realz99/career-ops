// The CoS watchdog must retry only connection-shaped failures. A retry of an
// auth failure or a chat a person closed by hand is either useless or fights the
// user, and an unbounded retry would hide a permanent outage.
//
// Run (from web/):  node --test tests/lib/cos-watchdog.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cosFailureIsTransient,
  cosWatchdogEnv,
  waitForCosControl,
} from "../../src/lib/cos-watchdog.mjs";

test("control-API and dropped-turn failures are transient", () => {
  for (const detail of [
    "cos: Chat On Steroids control API not available (ENOENT). Start the app.",
    "cos: cannot reach the Chat On Steroids control API at http://127.0.0.1:5555 (Connection refused)",
    "cos: control API /v1/sessions/abc did not answer in 30s",
    "cos: could not resume the chat: control API /v1/inputs -> HTTP 502 Bad Gateway",
    "cos: turn ended as failed (connection lost), after 2 resume attempt(s)",
    "cos: turn ended as error (socket hang up), after 2 resume attempt(s)",
    "cos: the answer is still cut off after 2 resume attempt(s)",
  ]) {
    assert.equal(cosFailureIsTransient({ detail }), true, detail);
  }
  assert.equal(cosFailureIsTransient({ detail: "anything", timedOut: true }), true);
});

test("auth, quota, closed-by-hand and setup failures are terminal", () => {
  for (const detail of [
    "cos: control API /v1/inputs -> HTTP 401 Unauthorized",
    "cos: control API /v1/inputs -> HTTP 403 Forbidden",
    "cos: turn ended as cancelled — not resuming a chat someone closed on purpose",
    "cos: turn ended as stopped — not resuming a chat someone closed on purpose",
    "cos: no prompt given (use -p \"...\" or pipe it on stdin)",
    "cos: Chat On Steroids control API not available — not installed",
  ]) {
    assert.equal(cosFailureIsTransient({ detail }), false, detail);
  }
  assert.equal(cosFailureIsTransient({ detail: "" }), false);
  assert.equal(cosFailureIsTransient({ detail: "something unexpected" }), false);
});

test("the watchdog raises the wrapper's resume budget but respects an explicit one", () => {
  assert.equal(cosWatchdogEnv({ PATH: "/bin" }).COS_RESUMES, "5");
  assert.equal(cosWatchdogEnv({ COS_RESUMES: "9" }).COS_RESUMES, "9");
  assert.equal(cosWatchdogEnv({ COS_RESUMES: "" }).COS_RESUMES, "5");
  assert.equal(cosWatchdogEnv({ COS_RESUMES: "0" }).COS_RESUMES, "0");
});

test("readiness polls until the restarted control API answers", async () => {
  let ready = false;
  let clock = 0;
  const sleeps = [];
  const result = await waitForCosControl({
    timeoutMs: 2_000,
    intervalMs: 500,
    isReady: async () => ready,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
      if (clock >= 1_000) ready = true;
    },
    now: () => clock,
  });
  assert.equal(result, true);
  assert.deepEqual(sleeps, [500, 500]);
});

test("readiness gives up at the deadline instead of hanging", async () => {
  let clock = 0;
  const result = await waitForCosControl({
    timeoutMs: 1_000,
    intervalMs: 600,
    isReady: async () => false,
    sleep: async (ms) => { clock += ms; },
    now: () => clock,
  });
  assert.equal(result, false);
  assert.equal(clock, 1_000);
});
