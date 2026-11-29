import { test } from "node:test";
import assert from "node:assert/strict";
import { createPostingKeeper, LINK_ONLY_NOTE, SAVE_FAILED_NOTE } from "../../src/lib/posting-keeper.mjs";

const ok = (over = {}) => ({ code: 0, stdout: JSON.stringify({ ok: true, capture: "/d/jds/a.md", ...over }) });

test("text goes to capture-jd on stdin, with no row, and is reported", async () => {
  const calls = [];
  const k = createPostingKeeper(async (...c) => (calls.push(c), ok()));
  await k.keepText("https://a.test/1", "$(JD)", { fetched: true });
  const [script, args, opts] = calls[0];
  assert.equal(script, "capture-jd");
  assert.ok(args.includes("--no-pipeline-row") && args.includes("--fetched"));
  assert.ok(!args.includes("$(JD)"));
  assert.equal(opts.input, "$(JD)");
  assert.equal(opts.signal, undefined, "a closed tab must not stop the save");
  assert.match(k.note, /jds\/a\.md/);
  await k.keepLink("https://a.test/1");
  assert.equal(calls.length, 1, "text already kept: no link-only row");
});

test("a pasted JD without a link sends no --url", async () => {
  let args;
  const k = createPostingKeeper(async (_s, a) => ((args = a), ok()));
  await k.keepText("", "JD");
  assert.ok(!args.includes("--url") && !args.includes("--fetched"));
});

test("link only: a row, an empty stdin, and the user is told", async () => {
  let call;
  const k = createPostingKeeper(async (...c) => ((call = c), ok({ capture: null })));
  await k.keepLink("https://a.test/1");
  assert.ok(!call[1].includes("--no-pipeline-row"));
  assert.equal(call[2].input, "");
  assert.equal(k.note, LINK_ONLY_NOTE);
});

test("a failed save is said, never claimed, and never throws", async () => {
  for (const run of [async () => ({ code: 2, stdout: "" }), async () => ({ code: 0, stdout: "x" }), async () => ({ ...ok(), timedOut: true }), async () => { throw new Error("x"); }]) {
    const k = createPostingKeeper(run);
    await k.keepText("https://a.test/1", "JD");
    assert.equal(k.note, SAVE_FAILED_NOTE);
    assert.equal(k.kept, "");
    await k.keepLink("https://a.test/1");
    assert.equal(k.note, SAVE_FAILED_NOTE);
  }
});
