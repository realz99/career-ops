// Shared CoS process supervisor.
//
// Every route that runs an AI engine goes through spawnHeadlessCli. Wrapping CoS
// there is deliberate: a reconnect loop in one route leaves /api/run,
// /api/assistant, CV ingest and every future caller unprotected. The supervisor
// owns the child lifecycle, buffers CoS's (non-streaming) stdout until a turn
// succeeds, and retries only connection-shaped failures. Authentication and
// chats a person closed are passed through on the first failure.
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import {
  COS_WATCHDOG_ATTEMPTS,
  cosFailureIsTransient,
  waitForCosControl,
} from "./cos-watchdog.mjs";

function lastLine(text) {
  return String(text ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .at(-1) ?? "";
}

/**
 * @param {{
 *   spawnAttempt: () => import("node:child_process").ChildProcess,
 *   maxAttempts?: number,
 *   waitForControl?: (args: {timeoutMs: number}) => Promise<boolean>,
 *   controlWaitMs?: number,
 * }} options
 * @returns {EventEmitter & {
 *   stdout: PassThrough,
 *   stderr: PassThrough,
 *   stdin: null,
 *   pid: number|undefined,
 *   kill: (signal?: NodeJS.Signals) => boolean,
 * }}
 */
export function superviseCos({
  spawnAttempt,
  maxAttempts = COS_WATCHDOG_ATTEMPTS,
  waitForControl = waitForCosControl,
  controlWaitMs = 8_000,
}) {
  const supervisor = new EventEmitter();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  let current = null;
  let attempts = 0;
  let stopped = false;
  let finished = false;
  let starting = false;

  const finish = (code, error) => {
    if (finished) return;
    finished = true;
    current = null;
    if (error) supervisor.emit("error", error);
    stdout.end();
    stderr.end();
    supervisor.emit("close", code);
  };

  const settle = (child, result, onAttemptEnd) => {
    if (onAttemptEnd.done) return;
    onAttemptEnd.done = true;
    if (current === child) current = null;

    if (stopped) {
      finish(result.error ? null : result.code, null);
      return;
    }

    const detail = lastLine(result.stderr);
    const transient = result.error
      ? cosFailureIsTransient({ detail: result.error.message })
      : cosFailureIsTransient({ detail, code: result.code });
    if (transient && attempts + 1 < Math.max(1, maxAttempts)) {
      attempts += 1;
      setTimeout(() => {
        void (async () => {
          try {
            await waitForControl({ timeoutMs: controlWaitMs });
          } catch {
            // The wrapper may already have recovered; try it anyway.
          }
          if (!stopped) launch();
        })();
      }, 0);
      return;
    }

    // CoS writes one final answer, so a failed attempt's partial stdout is not
    // forwarded: repeating it after a resume would duplicate the answer.
    if (result.code === 0 && result.stdout) stdout.write(result.stdout);
    finish(result.error ? null : result.code, result.error ?? null);
  };

  const launch = () => {
    if (finished || stopped || starting) return;
    starting = true;
    let child;
    try {
      child = spawnAttempt();
    } catch (error) {
      starting = false;
      attempts += 1;
      if (attempts < Math.max(1, maxAttempts)) {
        setTimeout(() => {
          void (async () => {
            try {
              await waitForControl({ timeoutMs: controlWaitMs });
            } catch {
              // Try the spawn again.
            }
            if (!stopped) launch();
          })();
        }, 0);
      } else {
        finish(null, error instanceof Error ? error : new Error(String(error)));
      }
      return;
    }
    starting = false;
    attempts += 1;
    current = child;
    let stdoutBuf = "";
    let stderrBuf = "";
    const state = { done: false };
    child.stdout?.on("data", (chunk) => {
      stdoutBuf += chunk.toString();
    });
    child.stderr?.on("data", (chunk) => {
      const text = chunk.toString();
      stderrBuf += text;
      // Session/resume lines are useful in the server log and to a route's
      // stderr handling; they are not the answer.
      stderr.write(text);
    });
    child.once("error", (error) => {
      settle(child, { code: null, stdout: stdoutBuf, stderr: stderrBuf, error }, state);
    });
    child.once("close", (code) => {
      settle(child, { code, stdout: stdoutBuf, stderr: stderrBuf, error: null }, state);
    });
  };

  Object.defineProperty(supervisor, "pid", {
    get: () => current?.pid,
    configurable: true,
  });
  supervisor.stdout = stdout;
  supervisor.stderr = stderr;
  supervisor.stdin = null;
  supervisor.kill = (signal = "SIGTERM") => {
    stopped = true;
    if (!current) {
      finish(null, null);
      return true;
    }
    try {
      return current.kill(signal);
    } catch {
      finish(null, null);
      return true;
    }
  };

  // Let the caller attach stdout/stderr/close listeners before an immediate
  // failure can emit anything.
  setImmediate(launch);
  return supervisor;
}
