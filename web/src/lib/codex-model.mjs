/**
 * codex-model.mjs — run Codex on the model saved on the Config page, and show
 * which one it would use otherwise.
 *
 * The model travels as `-m <id>` after `exec` (codex-cli 0.172.0: "-m, --model
 * <MODEL>"), each its own argv element. Nothing saved leaves the argv as it is.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readSavedModel } from "./model-settings.mjs";

/**
 * @param {string} cliId
 * @param {string[]} args argv before fencing, with the prompt last.
 * @param {string | null} root Data root.
 * @returns {string[]}
 * @throws {Error} When the settings cannot be read, or the argv has no `exec`.
 */
export function withCodexModel(cliId, args, root) {
  if (cliId !== "codex" || !root) return args;
  const model = readSavedModel(root, "codex");
  if (!model) return args;
  const exec = args.indexOf("exec");
  if (exec === -1 || exec === args.length - 1) {
    throw new Error('codex argv must contain an "exec" subcommand followed by a prompt: cannot apply the saved model');
  }
  return [...args.slice(0, exec + 1), "-m", model, ...args.slice(exec + 1)];
}

/**
 * The top-level `model` and `model_provider` of a Codex config.toml. Stops at the
 * first table and looks at no other key, so nothing else in the file is kept.
 * @param {string} text
 * @returns {{ model: string | null, provider: string | null }}
 */
export function parseCodexConfigModel(text) {
  const out = { model: null, provider: null };
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) break;
    const m = line.match(/^\s*(model|model_provider)\s*=\s*(?:"([^"\\]*)"|'([^']*)')\s*(?:#.*)?$/);
    if (m) out[m[1] === "model" ? "model" : "provider"] = m[2] ?? m[3];
  }
  return out;
}

/**
 * Display only: an unreadable config shows as unknown, and Codex reports it itself.
 * @param {{ env?: Record<string, string | undefined>, home?: string }} [opts]
 */
export function codexConfigModel({ env = process.env, home = os.homedir() } = {}) {
  const dir = env.CODEX_HOME?.trim() || path.join(home, ".codex");
  try {
    return parseCodexConfigModel(fs.readFileSync(path.join(dir, "config.toml"), "utf8"));
  } catch {
    return { model: null, provider: null };
  }
}
