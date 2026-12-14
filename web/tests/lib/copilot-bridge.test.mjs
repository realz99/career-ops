import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { copilotBridgePairing } from "../../src/lib/copilot-bridge.mjs";

const NONCE = "00000000-0000-4000-8000-000000000001";

function request(extra = {}, url = "http://127.0.0.1:3030/api/copilot/bridge") {
  return new Request(url, {
    method: "POST",
    headers: { "x-copilot-connect": NONCE, origin: "http://127.0.0.1:3030", ...extra },
  });
}

test("pairing requires a local, same-origin Connect request and never caches the credential", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "copilot-pairing-"));
  const tokenFile = path.join(root, "fixture-token");
  fs.writeFileSync(tokenFile, "test-pairing-credential\n");
  const env = { CAREER_OPS_COPILOT_TOKEN_FILE: tokenFile };
  const paired = await copilotBridgePairing(request(), root, env);
  assert.equal(paired.status, 200);
  assert.equal(paired.headers.get("cache-control"), "no-store");
  assert.equal((await paired.json()).token, "test-pairing-credential");
  const proxied = request({ host: "127.0.0.1:3030" }, "http://localhost:3030/api/copilot/bridge");
  assert.equal((await copilotBridgePairing(proxied, root, env)).status, 200);
  for (const extra of [{ "x-copilot-connect": "" }, { origin: "https://untrusted.example" }, { "sec-fetch-site": "cross-site" }]) {
    const refused = await copilotBridgePairing(request(extra), root, env);
    assert.equal(refused.status, 403);
    assert.doesNotMatch(await refused.text(), /test-pairing-credential/);
  }
  const missing = await copilotBridgePairing(request(), root, { CAREER_OPS_COPILOT_TOKEN_FILE: path.join(root, "missing") });
  assert.equal(missing.status, 503);
  fs.rmSync(root, { recursive: true });
});

test("Connect starts the sibling Jobsearch bridge when it is down", async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "copilot-autostart-"));
  const root = path.join(base, "career-ops");
  const jobsearch = path.join(base, "jobsearch");
  fs.mkdirSync(root);
  fs.mkdirSync(jobsearch);
  fs.writeFileSync(path.join(jobsearch, "serve.py"), "# fixture bridge\n");
  fs.writeFileSync(path.join(jobsearch, ".bridge-token"), "autostart-credential\n");
  let bridgeUp = false;
  let spawned = null;
  const fetchFn = async () => {
    if (!bridgeUp) throw new Error("connection refused");
    return new Response(JSON.stringify({ ok: true, stub: false }), { status: 200 });
  };
  const spawnFn = (command, args, options) => {
    spawned = { command, args, options };
    bridgeUp = true;
    return { on() {}, unref() {} };
  };
  const paired = await copilotBridgePairing(request(), root, {}, { fetchFn, spawnFn });
  assert.equal(paired.status, 200);
  assert.equal((await paired.json()).token, "autostart-credential");
  assert.ok(spawned, "serve.py should have been started");
  assert.equal(spawned.command, "python3");
  assert.deepEqual(spawned.args, [path.join(jobsearch, "serve.py"), "--port", "8766"]);
  assert.equal(spawned.options.cwd, jobsearch);
  assert.equal(spawned.options.detached, true);
  fs.rmSync(base, { recursive: true });
});

test("two Connect tabs start only one bridge", async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "copilot-autostart-race-"));
  const root = path.join(base, "career-ops");
  const jobsearch = path.join(base, "jobsearch");
  fs.mkdirSync(root);
  fs.mkdirSync(jobsearch);
  fs.writeFileSync(path.join(jobsearch, "serve.py"), "# fixture bridge\n");
  fs.writeFileSync(path.join(jobsearch, ".bridge-token"), "race-credential\n");
  let spawned = 0;
  let bridgeUp = false;
  const fetchFn = async () => {
    if (!bridgeUp) throw new Error("connection refused");
    return new Response(JSON.stringify({ ok: true, stub: false }), { status: 200 });
  };
  const spawnFn = () => {
    spawned += 1;
    setTimeout(() => { bridgeUp = true; }, 20);
    return { on() {}, unref() {} };
  };
  const [first, second] = await Promise.all([
    copilotBridgePairing(request(), root, {}, { fetchFn, spawnFn }),
    copilotBridgePairing(request(), root, {}, { fetchFn, spawnFn }),
  ]);
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(spawned, 1);
  fs.rmSync(base, { recursive: true });
});

test("a healthy bridge is not spawned again", async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "copilot-autostart-healthy-"));
  const root = path.join(base, "career-ops");
  const jobsearch = path.join(base, "jobsearch");
  fs.mkdirSync(root);
  fs.mkdirSync(jobsearch);
  fs.writeFileSync(path.join(jobsearch, "serve.py"), "# fixture bridge\n");
  fs.writeFileSync(path.join(jobsearch, ".bridge-token"), "already-running\n");
  let spawned = 0;
  const paired = await copilotBridgePairing(request(), root, {}, {
    fetchFn: async () => new Response(JSON.stringify({ ok: true, stub: false }), { status: 200 }),
    spawnFn: () => {
      spawned += 1;
      return { on() {}, unref() {} };
    },
  });
  assert.equal(paired.status, 200);
  assert.equal(spawned, 0);
  fs.rmSync(base, { recursive: true });
});

test("a bridge that never comes up is reported instead of handing out a dead pairing", async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "copilot-autostart-fail-"));
  const root = path.join(base, "career-ops");
  const jobsearch = path.join(base, "jobsearch");
  fs.mkdirSync(root);
  fs.mkdirSync(jobsearch);
  fs.writeFileSync(path.join(jobsearch, "serve.py"), "# fixture bridge\n");
  fs.writeFileSync(path.join(jobsearch, ".bridge-token"), "unused\n");
  let spawned = 0;
  const fetchFn = async () => { throw new Error("connection refused"); };
  const spawnFn = () => {
    spawned += 1;
    return { on() {}, unref() {} };
  };
  const paired = await copilotBridgePairing(request(), root, {}, { fetchFn, spawnFn });
  assert.equal(paired.status, 503);
  assert.match((await paired.json()).error, /Jobsearch bridge did not start/);
  assert.equal(spawned, 1);
  fs.rmSync(base, { recursive: true });
});

test("autostart can be switched off for a custom bridge setup", async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "copilot-autostart-off-"));
  const root = path.join(base, "career-ops");
  const jobsearch = path.join(base, "jobsearch");
  fs.mkdirSync(root);
  fs.mkdirSync(jobsearch);
  fs.writeFileSync(path.join(jobsearch, "serve.py"), "# fixture bridge\n");
  let spawned = 0;
  const paired = await copilotBridgePairing(request(), root, { CAREER_OPS_COPILOT_AUTOSTART: "0" }, {
    fetchFn: async () => { throw new Error("connection refused"); },
    spawnFn: () => {
      spawned += 1;
      return { unref() {} };
    },
  });
  assert.equal(paired.status, 503);
  assert.equal(spawned, 0);
  fs.rmSync(base, { recursive: true });
});
