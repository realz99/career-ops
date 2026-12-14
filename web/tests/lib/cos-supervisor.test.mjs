// The supervisor is the one place every CoS route gets reconnect behaviour. A
// retry must not duplicate an answer, and a terminal failure must not be retried
// as if it were a network drop.
//
// Run (from web/):  node --test tests/lib/cos-supervisor.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { superviseCos } from "../../src/lib/cos-supervisor.mjs";

function fakeChild({ onKill } = {}) {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.pid = 4242;
  child.kill = (signal) => {
    onKill?.(signal);
    child.emit("close", null);
    return true;
  };
  return child;
}

function collect(supervisor) {
  let out = "";
  let err = "";
  supervisor.stdout.setEncoding("utf8");
  supervisor.stderr.setEncoding("utf8");
  supervisor.stdout.on("data", (chunk) => { out += chunk; });
  supervisor.stderr.on("data", (chunk) => { err += chunk; });
  supervisor.on("error", () => {});
  const closed = new Promise((resolve) => supervisor.once("close", (code) => resolve({ code, out, err })));
  return closed;
}

// superviseCos deliberately defers its first spawn to setImmediate so callers
// can attach listeners first. Test children therefore must not emit before
// that turn has run or the supervisor never sees their close event.
const nextTurn = () => new Promise((resolve) => setImmediate(resolve));

test("a dropped control-API connection retries and emits only the successful answer", async () => {
  const children = [];
  const waits = [];
  const first = fakeChild();
  const second = fakeChild();
  children.push(first, second);
  let attempts = 0;
  const supervisor = superviseCos({
    spawnAttempt: () => {
      attempts += 1;
      return children[attempts - 1];
    },
    waitForControl: async ({ timeoutMs }) => {
      waits.push(timeoutMs);
      return true;
    },
  });
  const closed = collect(supervisor);
  await nextTurn();

  first.stderr.write("cos: cannot reach the Chat On Steroids control API at http://127.0.0.1:5555 (Connection refused)\n");
  first.stdout.write("partial answer that must not be repeated\n");
  first.emit("close", 1);
  await new Promise((resolve) => setTimeout(resolve, 10));
  second.stdout.write("final answer\n");
  second.emit("close", 0);

  const result = await closed;
  assert.equal(result.code, 0);
  assert.equal(result.out, "final answer\n");
  assert.match(result.err, /control API/);
  assert.equal(attempts, 2);
  assert.deepEqual(waits, [8_000]);
});

test("an authentication failure is not retried", async () => {
  const first = fakeChild();
  let attempts = 0;
  const supervisor = superviseCos({
    spawnAttempt: () => {
      attempts += 1;
      return first;
    },
    waitForControl: async () => {
      throw new Error("must not wait");
    },
  });
  const closed = collect(supervisor);
  await nextTurn();
  first.stdout.write("not an answer\n");
  first.stderr.write("cos: control API /v1/inputs -> HTTP 401 Unauthorized\n");
  first.emit("close", 1);

  const result = await closed;
  assert.equal(result.code, 1);
  assert.equal(result.out, "");
  assert.equal(attempts, 1);
});

test("a process error is terminal when it is not connection-shaped", async () => {
  const child = fakeChild();
  let attempts = 0;
  const supervisor = superviseCos({
    spawnAttempt: () => {
      attempts += 1;
      return child;
    },
  });
  const closed = collect(supervisor);
  await nextTurn();
  child.emit("error", new Error("spawn ENOENT"));

  const result = await closed;
  assert.equal(result.code, null);
  assert.equal(result.out, "");
  assert.equal(attempts, 1);
});

test("kill stops the current attempt and never starts another", async () => {
  let attempts = 0;
  let killed = null;
  const child = fakeChild({ onKill: (signal) => { killed = signal; } });
  const supervisor = superviseCos({
    spawnAttempt: () => {
      attempts += 1;
      return child;
    },
    waitForControl: async () => true,
  });
  const closed = collect(supervisor);
  await new Promise((resolve) => setTimeout(resolve, 10));
  supervisor.kill("SIGTERM");

  const result = await closed;
  assert.equal(killed, "SIGTERM");
  assert.equal(attempts, 1);
  assert.equal(result.code, null);
});

test("a failed attempt with a success code emits its buffered answer", async () => {
  const child = fakeChild();
  const supervisor = superviseCos({ spawnAttempt: () => child });
  const closed = collect(supervisor);
  await nextTurn();
  child.stdout.write("answer\n");
  child.emit("close", 0);

  const result = await closed;
  assert.equal(result.code, 0);
  assert.equal(result.out, "answer\n");
});
