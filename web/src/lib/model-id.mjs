// Which CLIs take their model from the Config page, and what a valid id looks
// like. No node imports: the picker runs in the browser.

/**
 * Per CLI: where its model is stored and what a valid id looks like. Codex ids
 * must start with a letter or digit, so a value can never be read as a flag.
 */
export const MODEL_SETTINGS = Object.freeze({
  claude: { key: "claudeModel", pattern: /^claude-[a-z0-9.-]+$/ },
  codex: { key: "codexModel", pattern: /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,79}$/ },
});

/** @typedef {"claude" | "codex"} ModelCli */

/**
 * Does the Config page choose this CLI's model?
 * @param {unknown} cliId
 * @returns {cliId is ModelCli}
 */
export function hasModelSetting(cliId) {
  return typeof cliId === "string" && Object.hasOwn(MODEL_SETTINGS, cliId);
}

/**
 * @param {ModelCli} cliId
 * @param {unknown} value
 * @returns {value is string}
 */
export function isModelId(cliId, value) {
  return typeof value === "string" && MODEL_SETTINGS[cliId].pattern.test(value);
}
