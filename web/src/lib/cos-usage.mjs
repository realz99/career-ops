/**
 * cos-usage.mjs: read a CoS run's estimated token usage.
 *
 * The `cos` wrapper writes `cos: queued <session-id>` to stderr before it starts
 * the turn. Its stdout is the agent's own text stream, so there is no structured
 * usage event for the route to count. CoS does know the estimate: its local
 * control API exposes `session.estimatedTokens` for the session it queued. This
 * module turns the wrapper's one stderr line into that number.
 *
 * Everything is best-effort. A missing control directory, a rotated token, an
 * old CoS without the endpoint, or a timeout all return null; the cost badge
 * then keeps its previous zero rather than turning a successful evaluation into
 * a failed one.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const DEFAULT_CONTROL_DIR = path.join(
  os.homedir(),
  ".config",
  "chat-on-steroids",
  "control-api",
);

const QUEUED = /^cos: queued ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\s*$/i;
const RESUMED = /^cos: resuming the earlier attempt for this prompt \(([0-9a-f]{8})\)/i;

/**
 * Recognize the wrapper's session lines. A fresh chat prints the full id; a
 * resumed one prints only the 8-character prefix, which the sessions list
 * resolves.
 *
 * @param {string} line one complete stderr line
 * @returns {{sessionId: string|null, prefix: string|null}|null}
 */
export function cosSessionSignal(line) {
  const text = String(line ?? "");
  const queued = QUEUED.exec(text);
  if (queued) return { sessionId: queued[1].toLowerCase(), prefix: null };
  const resumed = RESUMED.exec(text);
  if (resumed) return { sessionId: null, prefix: resumed[1].toLowerCase() };
  return null;
}

function controlCredentials(controlDir) {
  try {
    const endpoint = JSON.parse(fs.readFileSync(path.join(controlDir, "endpoint.json"), "utf8"));
    const token = fs.readFileSync(path.join(controlDir, "token"), "utf8").trim();
    const port = Number(endpoint?.port);
    if (!Number.isInteger(port) || port <= 0 || port > 65535 || !token) return null;
    return { base: `http://127.0.0.1:${port}`, token };
  } catch {
    return null;
  }
}

async function getJson(fetchFn, url, token) {
  try {
    const res = await fetchFn(url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(3000),
    });
    if (!res?.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/**
 * Whether the local control API is reachable right now. The watchdog uses this
 * before a retry, and re-reads endpoint.json/token on every call because a CoS
 * restart changes both. A missing or malformed control directory is simply not
 * ready: the caller waits or reports the outage rather than crashing.
 *
 * @param {{controlDir?: string, fetchFn?: Function, timeoutMs?: number}} [args]
 * @returns {Promise<boolean>}
 */
export async function cosControlReady({
  controlDir = process.env.COS_CONTROL_DIR || DEFAULT_CONTROL_DIR,
  fetchFn = globalThis.fetch,
  timeoutMs = 2000,
} = {}) {
  if (typeof fetchFn !== "function") return false;
  const creds = controlCredentials(controlDir);
  if (!creds) return false;
  try {
    const res = await fetchFn(`${creds.base}/v1/sessions?limit=1`, {
      headers: { Authorization: `Bearer ${creds.token}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
    return !!res?.ok;
  } catch {
    return false;
  }
}

/**
 * @param {{sessionId?: string|null, prefix?: string|null, controlDir?: string, fetchFn?: Function}} args
 * @returns {Promise<{tokens: number, contextTokens: number|null, model: string|null}|null>}
 */
export async function readCosUsage({
  sessionId = null,
  prefix = null,
  controlDir = process.env.COS_CONTROL_DIR || DEFAULT_CONTROL_DIR,
  fetchFn = globalThis.fetch,
} = {}) {
  if (typeof fetchFn !== "function" || (!sessionId && !prefix)) return null;
  const creds = controlCredentials(controlDir);
  if (!creds) return null;

  let id = sessionId;
  if (!id && prefix) {
    const list = await getJson(fetchFn, `${creds.base}/v1/sessions?limit=50`, creds.token);
    const sessions = Array.isArray(list?.sessions) ? list.sessions : [];
    id = sessions.find(
      (session) =>
        typeof session?.id === "string" &&
        session.id.toLowerCase().startsWith(prefix.toLowerCase()),
    )?.id ?? null;
  }
  if (!id) return null;

  const detail = await getJson(
    fetchFn,
    `${creds.base}/v1/sessions/${encodeURIComponent(id)}`,
    creds.token,
  );
  const session = detail?.session;
  const tokens = Number(session?.estimatedTokens);
  if (!Number.isFinite(tokens) || tokens <= 0) return null;

  const contextTokens = Number(session?.contextTokens);
  return {
    tokens,
    contextTokens: Number.isFinite(contextTokens) && contextTokens >= 0 ? contextTokens : null,
    model: typeof session?.model === "string" && session.model ? session.model : null,
  };
}

/**
 * Resolve the token count a CoS run should report.
 *
 * A structured usage event wins; this only fills the CoS gap. Kept out of the
 * route so the decision (wrong CLI, already-known tokens, no session, lookup
 * failure) is testable without spawning anything.
 *
 * @param {{cliId?: string, currentTokens?: number, session?: {sessionId?: string|null, prefix?: string|null}|null, readUsage?: Function}} args
 * @returns {Promise<number>}
 */
export async function cosTokensForRun({
  cliId,
  currentTokens = 0,
  session = null,
  readUsage = readCosUsage,
} = {}) {
  if (cliId !== "cos" || currentTokens > 0) return currentTokens;
  if (!session?.sessionId && !session?.prefix) return currentTokens;
  try {
    const usage = await readUsage({
      sessionId: session.sessionId ?? null,
      prefix: session.prefix ?? null,
    });
    const tokens = Number(usage?.tokens);
    return Number.isFinite(tokens) && tokens > 0 ? tokens : currentTokens;
  } catch {
    return currentTokens;
  }
}
