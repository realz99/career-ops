/**
 * role-briefing.mjs — the web side of role retrieval: one bounded briefing of
 * the candidate's documented roles for a report, plus the file the PDF fact
 * gate reads so those documented tasks are allowed as evidence.
 *
 * The retrieval itself (BM25) lives in the engine checkout's
 * `lib/role-retrieval.mjs`, loaded at runtime like the other core modules:
 * a web copy of the scorer would be a second definition that drifts, and the
 * library format is already the engine's.
 *
 * Plain `.mjs` so `node --test` can exercise it without a Next build.
 *
 * @typedef {{key?: string, id: number, title: string, seniority: string, domain: string,
 *   bullet: string, skills: string[], library?: string}} BriefingRole
 */

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** How many documented entries a tailoring prompt receives. Eight covers the
 * distinct task areas a two-page CV can show without crowding the posting and
 * the confirmed-task file out of the prompt. */
export const BRIEFING_LIMIT = 8;

/** Under the data root, so the fact gate can always read it and the run does not
 * write outside the workspace. */
export const ROLE_BRIEFING_DIR = path.join(".career-ops-web", "role-briefing");

/** @param {string} coreRoot @param {string} name */
async function coreModule(coreRoot, name) {
  const file = path.join(coreRoot, name);
  return import(/* webpackIgnore: true */ /* turbopackIgnore: true */ pathToFileURL(file).href);
}

/**
 * Retrieve the documented roles that fit one report.
 *
 * A missing library directory is an empty retrieval, not an error: the run
 * proceeds with the CV as it always did. A malformed library is reported in
 * `errors` and the readable files are still used, matching
 * `loadLibraryDirectory()`.
 *
 * @param {{reportFile: string, dataRoot: string, coreRoot: string, limit?: number, maxChars?: number}} input
 * @returns {Promise<{title: string, text: string, included: number, omitted: number,
 *   matches: Array<{role: BriefingRole, score: number, matched: string[]}>,
 *   libraries: string[], errors: string[]}>}
 */
export async function retrieveRoleBriefing({ reportFile, dataRoot, coreRoot, limit = BRIEFING_LIMIT, maxChars }) {
  const reportText = fs.readFileSync(reportFile, "utf8");
  const { jobTitleFromReport, buildRoleIndex, retrieveRoles, roleQuery, formatRoleBriefing } =
    await coreModule(coreRoot, "lib/role-retrieval.mjs");
  const { loadLibraryDirectory } = await coreModule(coreRoot, "lib/role-library.mjs");

  const title = jobTitleFromReport(reportText);
  const roleDir = path.join(dataRoot, "data", "role-library");
  const loaded = loadLibraryDirectory(roleDir);
  const empty = {
    title,
    text: "",
    included: 0,
    omitted: 0,
    matches: [],
    libraries: loaded.libraries.map((library) => library.name),
    errors: loaded.errors,
  };
  if (!loaded.roles.length) return empty;

  const matches = retrieveRoles(buildRoleIndex(loaded.roles), roleQuery({ title, text: reportText }), { limit, focus: title });
  const briefing = formatRoleBriefing(
    /** @type {Array<{role: object}>} */ (matches),
    maxChars ? { maxChars } : {},
  );
  return {
    ...empty,
    text: briefing.text,
    included: briefing.included,
    omitted: briefing.omitted,
    matches,
  };
}

/**
 * Where this report's briefing is kept for the fact gate, or null when the
 * report number is not the numeric id the directory is keyed by.
 *
 * @param {string} dataRoot
 * @param {string} reportNum
 * @returns {string | null}
 */
export function roleBriefingPath(dataRoot, reportNum) {
  const id = String(reportNum ?? "");
  if (!/^\d+$/.test(id)) return null;
  return path.join(dataRoot, ROLE_BRIEFING_DIR, `${id}.md`);
}

/**
 * Save the briefing as a fact-gate source. One file per report: a re-run
 * replaces it, and the Studio's save-for-apply later reads the same path, so a
 * CV that already carries a documented task still passes the gate.
 *
 * @param {{dataRoot: string, reportNum: string, text: string}} input
 * @returns {string | null} the absolute path written, or null when there was
 *   nothing to save.
 */
export function writeRoleBriefing({ dataRoot, reportNum, text }) {
  const file = roleBriefingPath(dataRoot, reportNum);
  if (!file || !String(text ?? "").trim()) return null;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, String(text).endsWith("\n") ? text : `${text}\n`);
  return file;
}
