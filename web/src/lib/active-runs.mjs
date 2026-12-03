import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { safeRunId } from "./run-log.mjs";

export const ACTIVE_RUN_MAX_AGE_MS = 30 * 60_000;

const activeRunsDir = (root) => path.join(root, ".career-ops-web", "active-runs");
const activeRunFile = (root, runId) => {
  const id = safeRunId(runId);
  return id ? path.join(activeRunsDir(root), `${id}.json`) : "";
};

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

/**
 * Register one worker from process launch through its render or persistence work.
 * Status files make the check survive Next development-server module reloads.
 */
export function beginActiveRun({ root, runId, kind, now = Date.now(), pid = process.pid }) {
  const file = activeRunFile(root, runId);
  const token = crypto.randomUUID();
  let current = { runId: safeRunId(runId), kind: String(kind ?? ""), pid, startedAt: now, updatedAt: now, token };
  let available = Boolean(file);
  try {
    fs.mkdirSync(activeRunsDir(root), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(current));
  } catch {
    available = false;
  }

  return {
    touch(at = Date.now()) {
      if (!available) return;
      current = { ...current, updatedAt: at };
      try {
        fs.writeFileSync(file, JSON.stringify(current));
      } catch {
        available = false;
      }
    },
    end() {
      if (!available) return;
      try {
        if (JSON.parse(fs.readFileSync(file, "utf8")).token === token) fs.rmSync(file, { force: true });
      } catch {
        /* already gone or replaced */
      }
      available = false;
    },
  };
}

/** @param {string} root @param {string} runId @param {number} [now] */
export function activeRunStatus(root, runId, now = Date.now()) {
  const file = activeRunFile(root, runId);
  if (!file) return { active: false };
  try {
    const run = JSON.parse(fs.readFileSync(file, "utf8"));
    const current = now - run.startedAt < ACTIVE_RUN_MAX_AGE_MS && pidAlive(run.pid);
    if (!current) {
      fs.rmSync(file, { force: true });
      return { active: false };
    }
    return {
      active: true,
      kind: typeof run.kind === "string" ? run.kind : undefined,
      startedAt: Number.isFinite(run.startedAt) ? run.startedAt : undefined,
      updatedAt: Number.isFinite(run.updatedAt) ? run.updatedAt : undefined,
    };
  } catch {
    return { active: false };
  }
}
