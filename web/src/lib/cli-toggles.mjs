// Per-engine on/off switches for the Config page's AI-engine list.
//
// One small override file per engine (`.career-ops-web/cli-toggles/<id>.json`)
// rather than a single list: two dashboards run side by side here (:3000 and
// :3030), and a shared read-modify-write list loses one of two concurrent
// switches. Separate files make concurrent changes to different engines
// independent, and two clicks on the SAME engine are last-write-wins, which is
// what a switch should do.
//
// Kept in the data root rather than in .env: CAREER_OPS_CLI is the core CLI's
// own default (shared with non-web flows), while these are availability inside
// this dashboard, and flipping a switch must not silently change what the core
// runs.
//
// Claude Code and Codex install and sign in globally, so they are the engines
// most likely to be present just because the user has the tool. They start OFF:
// present in the list, not runnable until switched on. That is the default only
// for an engine with no override file yet — once written, the file is the whole
// answer, so switching Claude on and later off behaves like any other engine.

import fs from "node:fs";
import path from "node:path";

/** Engines present in the list but switched off on a fresh install. */
export const DEFAULT_DISABLED_CLIS = ["claude", "codex"];

/** The refusal for a switch that would leave nothing to run on. */
export const LAST_ENGINE_ERROR =
  "Keep at least one installed engine switched on — career-ops needs one to run.";

const DIR = path.join(".career-ops-web", "cli-toggles");
const ID = /^[a-zA-Z0-9_-]+$/;

function dirFor(root) {
  return path.join(root, DIR);
}

/**
 * Ids switched off, as a Set.
 *
 * Missing directory means "never touched": the defaults. An unreadable or
 * malformed override file is ignored, so it falls back to that engine's
 * default rather than flipping a choice the user did make.
 *
 * @param {string} root career-ops data root
 * @returns {Set<string>}
 */
export function readDisabledClis(root) {
  const disabled = new Set(DEFAULT_DISABLED_CLIS);
  let names;
  try {
    names = fs.readdirSync(dirFor(root));
  } catch {
    return disabled;
  }
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const id = name.slice(0, -".json".length);
    if (!ID.test(id)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(dirFor(root), name), "utf8"));
      if (!parsed || typeof parsed.enabled !== "boolean") continue;
      if (parsed.enabled) disabled.delete(id);
      else disabled.add(id);
    } catch {
      /* unreadable override: keep the default for this engine */
    }
  }
  return disabled;
}

/** @param {string} root @param {string} id */
export function isCliEnabled(root, id) {
  return !readDisabledClis(root).has(id);
}

/**
 * Persist one engine's switch.
 *
 * Write-then-rename: a crash mid-write must not leave an unreadable file that
 * would be ignored, silently restoring a default the user had changed.
 *
 * @param {string} root career-ops data root
 * @param {string} id
 * @param {boolean} enabled
 * @returns {Set<string>} the disabled ids after the change
 */
export function setCliEnabled(root, id, enabled) {
  if (!ID.test(id)) throw new Error(`invalid engine id: ${id}`);
  const dir = dirFor(root);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}.json`);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify({ enabled }, null, 2)}\n`, "utf8");
  fs.renameSync(tmp, file);
  return readDisabledClis(root);
}

/**
 * What a switch click should do, as a pure decision so the one rule that can
 * leave the dashboard with nothing to run on is testable without a data root.
 *
 * Refuses to switch off the last usable engine. `usableIds` are the engines a
 * run could use right now (installed AND enabled):
 *
 * - an engine that is already off is a no-op: allowing it can never reduce the
 *   usable set, and treating it as a refusal would be the guard turning an
 *   off engine ON to "restore" a state the user asked for;
 * - enabling is always allowed;
 * - switching off is refused only when the target is the single usable engine.
 *
 * A concurrent click on a different engine can still race this check; the
 * caller re-checks after writing and reverts its own change rather than
 * trusting the decision alone.
 *
 * @param {Set<string> | string[]} disabled
 * @param {string} id
 * @param {boolean} enabled
 * @param {string[]} usableIds
 * @returns {{ disabled: Set<string> } | { error: string }}
 */
export function decideToggle(disabled, id, enabled, usableIds) {
  const next = new Set(disabled || []);
  if (enabled) {
    next.delete(id);
    return { disabled: next };
  }
  const usable = (usableIds || []).filter((x) => typeof x === "string");
  if (next.has(id)) return { disabled: next };
  if (usable.length === 1 && usable[0] === id) {
    return { error: LAST_ENGINE_ERROR };
  }
  next.add(id);
  return { disabled: next };
}
