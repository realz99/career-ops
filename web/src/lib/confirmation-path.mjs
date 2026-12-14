import path from "node:path";

/**
 * The candidate-confirmation file is keyed by the canonical report number, not
 * by the application selector. This module is the one place that names it, so
 * the prompt, coverage writer and fact repair cannot drift apart.
 *
 * @param {string | number} reportNum
 * @returns {string} path relative to the data root, using forward slashes
 */
export function confirmationFile(reportNum) {
  const num = String(reportNum).padStart(3, "0");
  return `.career-ops-web/cv-studio/${num}.confirmed.json`;
}

/**
 * @param {string} dataRoot
 * @param {string | number} reportNum
 * @returns {string} absolute path
 */
export function confirmationPath(dataRoot, reportNum) {
  return path.join(dataRoot, confirmationFile(reportNum));
}
