// CoS (Chat On Steroids) is an Electron app behind a local control API, not a
// network service with a permanent socket. Its `cos` wrapper already resumes a
// turn the ChatGPT tab dropped, but a lost control-API connection makes the
// wrapper exit at once (`cannot reach ...` / `did not answer`). This module is
// the host-side watchdog: wait for the reconnected API, rerun the exact same
// prompt, and let the wrapper attach to the existing chat through its own
// prompt-hash resume state.
//
// Plain .mjs so `node --test` can exercise the retry decision without a Next
// build. The retry must stay narrow: retrying auth or a chat someone closed by
// hand would either fail again or fight the user.
import { cosControlReady } from "./cos-usage.mjs";

/** Total runs, including the first. Three reconnects after the initial run. */
export const COS_WATCHDOG_ATTEMPTS = 4;

/** How long one reconnect may wait for CoS's control API to come back. */
export const COS_CONTROL_WAIT_MS = 8_000;

/**
 * A failure the watchdog may retry. Only infrastructure interruptions count:
 * the control API being unreachable or slow, a dropped ChatGPT connection the
 * wrapper gave up resuming, or our own per-attempt timeout.
 *
 * Deliberately excluded:
 * - auth / quota failures: retrying cannot heal them;
 * - `cancelled` / `stopped`: a person closed that chat on purpose;
 * - prompt/setup errors: the next run would be identical.
 *
 * @param {{detail?: unknown, timedOut?: boolean, code?: number|null}} failure
 * @returns {boolean}
 */
export function cosFailureIsTransient(failure = {}) {
  if (failure.timedOut === true) return true;
  const detail = String(failure.detail ?? "").trim();
  if (!detail) return false;

  const hardStop =
    /\b(?:unauthori[sz]ed|forbidden|invalid api key|not authenticated|sign[ -]?in|log[ -]?in|credits?|quota|usage limit)\b/i.test(detail) ||
    /\bHTTP\s+(?:401|403)\b/i.test(detail) ||
    /\bturn ended as (?:cancelled|stopped)\b/i.test(detail) ||
    /\bno prompt\b/i.test(detail) ||
    /\bnot installed\b/i.test(detail) ||
    /\bpermission\b/i.test(detail);
  if (hardStop) return false;

  return (
    /\bcontrol api\b/i.test(detail) ||
    /cannot reach/i.test(detail) ||
    /did not answer in \d+(?:\.\d+)?s/i.test(detail) ||
    /\bECONN(?:REFUSED|RESET|ABORTED)\b/i.test(detail) ||
    /\bENOTFOUND\b/i.test(detail) ||
    /\bETIMEDOUT\b/i.test(detail) ||
    /\bsocket (?:hang up|closed)\b/i.test(detail) ||
    /\bconnection (?:dropped|lost|closed|refused|reset)\b/i.test(detail) ||
    /\bdisconnected\b/i.test(detail) ||
    /\bnot connected\b/i.test(detail) ||
    /\bturn ended as (?:failed|error|interrupted)\b/i.test(detail) ||
    /\b(?:could not|failed to) resume\b/i.test(detail) ||
    /\banswer is still cut off\b/i.test(detail) ||
    /\bturn completed without an answer\b/i.test(detail) ||
    /\bHTTP\s+(?:429|5\d\d)\b/i.test(detail)
  );
}

/**
 * The wrapper's own resume budget. Its default is 2; a long CV job can outlast
 * two dropped turns, so the host gives it three extra attempts. An explicit
 * user setting is never overwritten.
 *
 * @param {NodeJS.ProcessEnv|Record<string, string|undefined>} env
 * @returns {Record<string, string|undefined>}
 */
export function cosWatchdogEnv(env = process.env) {
  if (env?.COS_RESUMES !== undefined && String(env.COS_RESUMES).trim() !== "") {
    return { ...env };
  }
  return { ...env, COS_RESUMES: "5" };
}

/**
 * Wait until the local control API answers again, re-reading its endpoint and
 * token on every poll. After a CoS restart the port and token both change, so a
 * cached credential would keep the watchdog disconnected.
 *
 * @param {{
 *   timeoutMs?: number,
 *   intervalMs?: number,
 *   isReady?: () => Promise<boolean>,
 *   sleep?: (ms: number) => Promise<void>,
 *   now?: () => number,
 * }} [options]
 * @returns {Promise<boolean>}
 */
export async function waitForCosControl({
  timeoutMs = COS_CONTROL_WAIT_MS,
  intervalMs = 500,
  isReady = () => cosControlReady(),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = Date.now,
} = {}) {
  const deadline = now() + Math.max(0, timeoutMs);
  for (;;) {
    try {
      if (await isReady()) return true;
    } catch {
      // A restarting API is expected to refuse a poll; keep waiting.
    }
    if (now() >= deadline) return false;
    await sleep(Math.min(intervalMs, Math.max(0, deadline - now())));
  }
}

