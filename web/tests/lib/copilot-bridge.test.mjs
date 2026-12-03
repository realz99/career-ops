import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { copilotBridgePairing } from "../../src/lib/copilot-bridge.mjs";

test("pairing requires a local, same-origin Connect request and never caches the credential", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "copilot-pairing-"));
  const tokenFile = path.join(root, "fixture-token");
  fs.writeFileSync(tokenFile, "test-pairing-credential\n");
  const env = { CAREER_OPS_COPILOT_TOKEN_FILE: tokenFile };
  const headers = { "x-copilot-connect": "00000000-0000-4000-8000-000000000001", origin: "http://127.0.0.1:3030" };
  const request = extra => new Request("http://127.0.0.1:3030/api/copilot/bridge", { method: "POST", headers: { ...headers, ...extra } });
  const paired = copilotBridgePairing(request({}), root, env);
  assert.equal(paired.status, 200);
  assert.equal(paired.headers.get("cache-control"), "no-store");
  assert.equal((await paired.json()).token, "test-pairing-credential");
  const proxied = new Request("http://localhost:3030/api/copilot/bridge", { method: "POST", headers: { ...headers, host: "127.0.0.1:3030" } });
  assert.equal(copilotBridgePairing(proxied, root, env).status, 200);
  for (const extra of [{ "x-copilot-connect": "" }, { origin: "https://untrusted.example" }, { "sec-fetch-site": "cross-site" }]) {
    const refused = copilotBridgePairing(request(extra), root, env);
    assert.equal(refused.status, 403);
    assert.doesNotMatch(await refused.text(), /test-pairing-credential/);
  }
  assert.equal(copilotBridgePairing(request({}), root, { CAREER_OPS_COPILOT_TOKEN_FILE: path.join(root, "missing") }).status, 503);
  fs.rmSync(root, { recursive: true });
});
