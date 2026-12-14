// CoS reports its usage through its own control API, not the agent stream.
// These tests pin the stderr contract, the endpoint/token read, the resumed
// session lookup, and the rule that every failure is null rather than an error
// that could make a successful evaluation look failed.
//
// Run (from web/):  node --test tests/lib/cos-usage.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { cosControlReady, cosSessionSignal, cosTokensForRun, readCosUsage } from "../../src/lib/cos-usage.mjs";

function controlDir(port = 44635, token = "test-token") {
  const dir = mkdtempSync(join(tmpdir(), "co-cos-usage-"));
  writeFileSync(join(dir, "endpoint.json"), JSON.stringify({ port }));
  writeFileSync(join(dir, "token"), `${token}\n`);
  return dir;
}

const SESSION_ID = "a29d7fb4-ffbc-4357-872e-680f6ca0eea0";

test("reads the full session id from the queued line", () => {
  assert.deepEqual(cosSessionSignal(`cos: queued ${SESSION_ID}`), {
    sessionId: SESSION_ID,
    prefix: null,
  });
});

test("reads the prefix from the resumed line", () => {
  assert.deepEqual(
    cosSessionSignal("cos: resuming the earlier attempt for this prompt (a29d7fb4) instead of queueing a second chat"),
    { sessionId: null, prefix: "a29d7fb4" },
  );
});

test("ignores unrelated stderr", () => {
  assert.equal(cosSessionSignal("cos: thinking"), null);
  assert.equal(cosSessionSignal("some other tool output"), null);
});

test("queries the session and returns estimated tokens", async () => {
  const dir = controlDir();
  const calls = [];
  const fetchFn = async (url, opts) => {
    calls.push({ url, auth: opts.headers.Authorization });
    return {
      ok: true,
      json: async () => ({
        session: {
          id: SESSION_ID,
          estimatedTokens: 88554,
          contextTokens: 88554,
          model: "gpt-6-2-thinking",
        },
      }),
    };
  };
  try {
    assert.deepEqual(await readCosUsage({ sessionId: SESSION_ID, controlDir: dir, fetchFn }), {
      tokens: 88554,
      contextTokens: 88554,
      model: "gpt-6-2-thinking",
    });
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, new RegExp(`/v1/sessions/${SESSION_ID}$`));
    assert.equal(calls[0].url.startsWith("http://127.0.0.1:44635/"), true);
    assert.equal(calls[0].auth, "Bearer test-token");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("resolves a resumed prefix through the sessions list", async () => {
  const dir = controlDir(51000);
  const urls = [];
  const fetchFn = async (url) => {
    urls.push(url);
    if (url.includes("/v1/sessions?")) {
      return {
        ok: true,
        json: async () => ({
          sessions: [
            { id: "bbbbbbbb-0000-0000-0000-000000000000" },
            { id: SESSION_ID },
          ],
        }),
      };
    }
    return { ok: true, json: async () => ({ session: { estimatedTokens: 1234 } }) };
  };
  try {
    assert.deepEqual(await readCosUsage({ prefix: "a29d7fb4", controlDir: dir, fetchFn }), {
      tokens: 1234,
      contextTokens: null,
      model: null,
    });
    assert.equal(urls[0], "http://127.0.0.1:51000/v1/sessions?limit=50");
    assert.equal(urls[1], `http://127.0.0.1:51000/v1/sessions/${SESSION_ID}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a zero or missing estimate is null, not a fake zero-usage success", async () => {
  const dir = controlDir();
  const fetchFn = async () => ({ ok: true, json: async () => ({ session: { estimatedTokens: 0 } }) });
  try {
    assert.equal(await readCosUsage({ sessionId: SESSION_ID, controlDir: dir, fetchFn }), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a missing control directory is null, not an exception", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-cos-missing-"));
  try {
    assert.equal(await readCosUsage({ sessionId: SESSION_ID, controlDir: join(dir, "nope"), fetchFn: async () => null }), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an unauthorized or unreachable API is null", async () => {
  const dir = controlDir();
  try {
    assert.equal(await readCosUsage({ sessionId: SESSION_ID, controlDir: dir, fetchFn: async () => ({ ok: false }) }), null);
    assert.equal(
      await readCosUsage({ sessionId: SESSION_ID, controlDir: dir, fetchFn: async () => { throw new Error("ECONNREFUSED"); } }),
      null,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a CoS run with no structured usage takes the control API estimate", async () => {
  const calls = [];
  const tokens = await cosTokensForRun({
    cliId: "cos",
    currentTokens: 0,
    session: { sessionId: SESSION_ID, prefix: null },
    readUsage: async (args) => { calls.push(args); return { tokens: 88554 }; },
  });
  assert.equal(tokens, 88554);
  assert.deepEqual(calls, [{ sessionId: SESSION_ID, prefix: null }]);
});

test("structured tokens win; other CLIs and missing sessions never query CoS", async () => {
  let queried = 0;
  const readUsage = async () => { queried += 1; return { tokens: 1 }; };
  assert.equal(await cosTokensForRun({ cliId: "cos", currentTokens: 1234, session: { sessionId: SESSION_ID }, readUsage }), 1234);
  assert.equal(await cosTokensForRun({ cliId: "claude", currentTokens: 0, session: { sessionId: SESSION_ID }, readUsage }), 0);
  assert.equal(await cosTokensForRun({ cliId: "cos", currentTokens: 0, session: null, readUsage }), 0);
  assert.equal(queried, 0);
});

test("a failed or empty lookup leaves the previous token count alone", async () => {
  assert.equal(await cosTokensForRun({ cliId: "cos", currentTokens: 7, session: { sessionId: SESSION_ID }, readUsage: async () => null }), 7);
  assert.equal(await cosTokensForRun({ cliId: "cos", currentTokens: 7, session: { sessionId: SESSION_ID }, readUsage: async () => { throw new Error("down"); } }), 7);
  assert.equal(await cosTokensForRun({ cliId: "cos", currentTokens: 0, session: { prefix: "a29d7fb4" }, readUsage: async () => ({ tokens: 42 }) }), 42);
});

test("the control API is ready only when its current endpoint answers", async () => {
  const dir = controlDir(52000, "ready-token");
  const calls = [];
  const fetchFn = async (url, opts) => {
    calls.push({ url, auth: opts.headers.Authorization });
    return { ok: true };
  };
  try {
    assert.equal(await cosControlReady({ controlDir: dir, fetchFn }), true);
    assert.equal(calls[0].url, "http://127.0.0.1:52000/v1/sessions?limit=1");
    assert.equal(calls[0].auth, "Bearer ready-token");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a restarting or unauthorized control API is not ready", async () => {
  const dir = controlDir();
  try {
    assert.equal(await cosControlReady({ controlDir: dir, fetchFn: async () => ({ ok: false }) }), false);
    assert.equal(await cosControlReady({ controlDir: dir, fetchFn: async () => { throw new Error("ECONNREFUSED"); } }), false);
    assert.equal(await cosControlReady({ controlDir: join(dir, "missing"), fetchFn: async () => ({ ok: true }) }), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a malformed endpoint.json is ignored", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-cos-bad-"));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "endpoint.json"), "{not json");
  writeFileSync(join(dir, "token"), "test-token");
  try {
    assert.equal(await readCosUsage({ sessionId: SESSION_ID, controlDir: dir, fetchFn: async () => null }), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
