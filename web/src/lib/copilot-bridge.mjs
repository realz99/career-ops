import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const DEFAULT_BRIDGE = "http://127.0.0.1:8766";
const START_TIMEOUT_MS = 6_000;

/** True only for the Jobsearch bridge: COS answers /health with a 401. */
async function bridgeHealthy(url, fetchFn = fetch) {
  try {
    const res = await fetchFn(`${url}/health`, { cache: "no-store", signal: AbortSignal.timeout(1_500) });
    if (!res.ok) return false;
    const health = await res.json();
    return health?.ok === true && typeof health.stub === "boolean";
  } catch {
    return false;
  }
}

/** Start the sibling Jobsearch bridge on Connect: the extension cannot spawn
 *  a local process, so a down bridge otherwise leaves a dead pairing. */
let bridgeCheck = null;

/** Single-flight so two Connect tabs cannot spawn two bridges. */
function ensureBridge(root, env, fetchFn, spawnFn) {
  if (!bridgeCheck) {
    bridgeCheck = ensureBridgeOnce(root, env, fetchFn, spawnFn).finally(() => { bridgeCheck = null; });
  }
  return bridgeCheck;
}

async function ensureBridgeOnce(root, env, fetchFn, spawnFn) {
  const url = env.CAREER_OPS_COPILOT_BRIDGE_URL || DEFAULT_BRIDGE;
  if (await bridgeHealthy(url, fetchFn)) return { ok: true, started: false };
  const dir = path.resolve(root, "..", "jobsearch");
  const serve = path.join(dir, "serve.py");
  if (!fs.existsSync(serve)) {
    return { ok: false, error: "The Jobsearch bridge is not installed. Start it with python3 jobsearch/serve.py, then connect again." };
  }
  const python = [
    path.join(dir, ".venv", "bin", "python"),
    path.join(dir, ".venv", "Scripts", "python.exe"),
  ].find((candidate) => fs.existsSync(candidate)) ?? "python3";
  let port = "8766";
  try { port = new URL(url).port || port; } catch { /* keep 8766 */ }
  try {
    const child = spawnFn(python, [serve, "--port", port], {
      cwd: dir,
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      env: process.env,
    });
    // A missing interpreter reports ENOENT on the child, not as a throw.
    child.on?.("error", () => {});
    child.unref();
  } catch {
    return { ok: false, error: "The Jobsearch bridge could not be started. Run python3 jobsearch/serve.py, then connect again." };
  }
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (await bridgeHealthy(url, fetchFn)) return { ok: true, started: true };
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return { ok: false, error: "The Jobsearch bridge did not start. Run python3 jobsearch/serve.py, then connect again." };
}

// This credential is handed only to a same-origin Copilot Connect request.
// The dashboard's normal profile response and rendered pages never include it.
export async function copilotBridgePairing(request, root, env = process.env, { fetchFn = fetch, spawnFn = spawn } = {}) {
  const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
  const url = new URL(request.url);
  // Next can rebuild request.url with its internal hostname. The validated
  // Host header carries the local address the Connect tab actually opened.
  const publicUrl = new URL(url.protocol + "//" + (request.headers.get("host") || url.host));
  const origin = request.headers.get("origin");
  const nonce = request.headers.get("x-copilot-connect") || "";
  if (!["127.0.0.1", "localhost", "[::1]"].includes(publicUrl.hostname)
    || request.headers.get("sec-fetch-site") === "cross-site"
    || origin && origin !== publicUrl.origin
    || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(nonce)) {
    return Response.json({ error: "Connect through the local Career Ops tab." }, { status: 403, headers });
  }
  const usesDefaultInstall = !env.CAREER_OPS_COPILOT_TOKEN_FILE;
  const bridgeUrl = env.CAREER_OPS_COPILOT_BRIDGE_URL || DEFAULT_BRIDGE;
  const file = env.CAREER_OPS_COPILOT_TOKEN_FILE || path.resolve(root, "..", "jobsearch", ".bridge-token");
  if (usesDefaultInstall && env.CAREER_OPS_COPILOT_AUTOSTART !== "0") {
    const bridge = await ensureBridge(root, env, fetchFn, spawnFn);
    if (!bridge.ok) return Response.json({ error: bridge.error }, { status: 503, headers });
  }
  try {
    if (fs.statSync(file).size > 512) throw new Error("invalid credential file");
    const token = fs.readFileSync(file, "utf8").trim();
    if (!token || token.length > 256 || /\s/.test(token)) throw new Error("invalid credential file");
    return Response.json({ url: bridgeUrl, token }, { headers });
  } catch (error) {
    return Response.json({ error: error.code === "ENOENT" ? "Start the Jobsearch bridge, then connect again." : "The local bridge credential could not be read." }, { status: 503, headers });
  }
}
