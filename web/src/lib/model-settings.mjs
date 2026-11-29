/**
 * model-settings.mjs — the models the user picked on the Config page, stored in
 * `<data root>/.career-ops-web/settings.json` as `claudeModel` and `codexModel`.
 *
 * Plain .mjs so `node --test` imports the real functions. Writes are injected
 * (the route passes atomicWrite from core/safe-write.ts), because that module is
 * TypeScript and the spawn path must stay importable without a loader.
 *
 * A missing file means "nothing picked". A file that cannot be read or parsed,
 * or that holds an invalid model, throws with its path: falling back quietly
 * would run the user's work on a model they did not choose.
 */
import path from "node:path";
import { readJsonFile } from "./json-file.mjs";
import { isModelId, MODEL_SETTINGS } from "./model-id.mjs";

/** @typedef {import("./model-id.mjs").ModelCli} ModelCli */

/** @param {string} root Absolute data root. */
export function settingsPath(root) {
  return path.join(root, ".career-ops-web", "settings.json");
}

/**
 * @param {string} root
 * @returns {Record<string, unknown>} `{}` only when the file does not exist.
 * @throws {Error} When the file exists but is unreadable, broken or not an object.
 */
export function readSettings(root) {
  const file = settingsPath(root);
  let value;
  try {
    value = readJsonFile(file, {});
  } catch (err) {
    throw new Error(`settings: ${file}: ${err instanceof Error ? err.message : "could not be read"}`);
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`settings: ${file}: expected a JSON object`);
  }
  return value;
}

/**
 * @param {string} root
 * @param {ModelCli} cliId
 * @returns {string | null} The picked model, or null when none is saved.
 * @throws {Error} On a broken file or an invalid saved value.
 */
export function readSavedModel(root, cliId) {
  const { key } = MODEL_SETTINGS[cliId];
  const saved = readSettings(root)[key];
  if (saved === undefined || saved === null) return null;
  if (!isModelId(cliId, saved)) {
    throw new Error(`settings: ${settingsPath(root)}: ${key} is not a valid model id`);
  }
  return saved;
}

/**
 * Save the picked model, or remove it with null. Every other key is kept, and a
 * broken file is refused rather than replaced.
 *
 * @param {string} root
 * @param {ModelCli} cliId
 * @param {unknown} model
 * @param {(file: string, content: string) => void} write
 * @returns {string | null} What is saved now.
 */
export function saveModel(root, cliId, model, write) {
  if (model !== null && !isModelId(cliId, model)) throw new TypeError("invalid model id");
  const settings = { ...readSettings(root) };
  const { key } = MODEL_SETTINGS[cliId];
  if (model === null) delete settings[key];
  else settings[key] = model;
  write(settingsPath(root), JSON.stringify(settings, null, 2) + "\n");
  return model;
}
