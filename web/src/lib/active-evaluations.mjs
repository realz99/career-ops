/**
 * active-evaluations.mjs — at most one running Evaluate per posting.
 *
 * An Evaluate keeps running when its page goes away, so starting the same one
 * again would pay for two workers. The claims are lock files under the data root,
 * not memory: the launcher server and a dev server share that root, and a dev
 * server reloads its modules.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { normalizeUrl } from "./core/url-key.mjs";

/** Well past the route's agent limit plus the report save. */
export const CLAIM_MAX_AGE_MS = 20 * 60_000;

const claimsDir = (root) => path.join(root, ".career-ops-web", "active-evaluations");

/**
 * One key for the URL and one for the pasted text: either alone is the same job.
 * @param {{ url?: string | null, jobDescription?: string | null }} posting
 */
export function evaluationKeys({ url, jobDescription }) {
  const hash = (text) => crypto.createHash("sha256").update(text).digest("hex").slice(0, 32);
  const keys = [];
  if (url) keys.push(`url-${hash(normalizeUrl(url) || url.trim())}`);
  const text = jobDescription?.replace(/\s+/g, " ").trim();
  if (text) keys.push(`jd-${hash(text)}`);
  return keys;
}

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

/** The claim in a file while it still counts, else null. */
function liveClaim(file, now) {
  let raw;
  let mtime;
  try {
    raw = fs.readFileSync(file, "utf8");
    mtime = fs.statSync(file).mtimeMs;
  } catch {
    return null;
  }
  try {
    const claim = JSON.parse(raw);
    if (now - claim.startedAt < CLAIM_MAX_AGE_MS && pidAlive(claim.pid)) return claim;
    return null;
  } catch {
    // Another server has created the file and not filled it yet.
    return now - mtime < 5_000 ? { startedAt: mtime, pid: 0, runId: "" } : null;
  }
}

/**
 * @param {{ root: string, url?: string | null, jobDescription?: string | null, runId: string, now?: number }} opts
 * @returns {{ ok: true, release: () => void } | { ok: false, startedAt: number }}
 */
export function claimEvaluation({ root, url, jobDescription, runId, now = Date.now() }) {
  const dir = claimsDir(root);
  fs.mkdirSync(dir, { recursive: true });
  const token = crypto.randomUUID();
  const held = [];
  const release = () => {
    for (const file of held.splice(0)) {
      try {
        // Only this run's claim: a stale one may have been taken over since.
        if (JSON.parse(fs.readFileSync(file, "utf8")).token === token) fs.unlinkSync(file);
      } catch {
        /* already gone */
      }
    }
  };
  try {
    for (const key of evaluationKeys({ url, jobDescription })) {
      const file = path.join(dir, `${key}.json`);
      const body = JSON.stringify({ pid: process.pid, startedAt: now, runId, token });
      for (let attempt = 0; ; attempt++) {
        try {
          fs.writeFileSync(file, body, { flag: "wx" });
          held.push(file);
          break;
        } catch (err) {
          if (err?.code !== "EEXIST") throw err;
          const live = liveClaim(file, now);
          if (live || attempt > 0) {
            release();
            return { ok: false, startedAt: live?.startedAt ?? now };
          }
          fs.rmSync(file, { force: true });
        }
      }
    }
  } catch (err) {
    release();
    throw err;
  }
  return { ok: true, release };
}

/**
 * Is the run with this id still holding a claim?
 * @param {string} root
 * @param {string} runId
 */
export function isEvaluationActive(root, runId, now = Date.now()) {
  if (!runId) return false;
  let names;
  try {
    names = fs.readdirSync(claimsDir(root));
  } catch {
    return false;
  }
  return names.some((name) => liveClaim(path.join(claimsDir(root), name), now)?.runId === runId);
}

/** @param {number} startedAt */
export function alreadyEvaluatingMessage(startedAt) {
  const at = new Date(startedAt);
  const hhmm = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
  return `Already evaluating this job, started ${hhmm}. Check Pipeline in a few minutes.`;
}
