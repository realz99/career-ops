/**
 * The state machine for `my-tasks.json`, kept out of the route so `node --test`
 * can exercise it. The route owns validation and the atomic write; this module
 * owns ids, append and removal, which is where a count or duplicate-id mistake
 * would otherwise live untested.
 *
 * @typedef {{roles?: Array<{id?: number}>}} TasksFile
 */

/**
 * Assign the next id and append. Ids are kept stable across removals: a task
 * that was removed and re-added gets a new id, and nothing is renumbered (the
 * file is a list the candidate edits, not a positional array).
 *
 * @param {TasksFile | Array<{id?: number}> | null | undefined} current
 * @param {object} task - already validated by normalizeLibrary
 * @returns {{id: number, task: object, roles: Array<object>, count: number}}
 */
export function appendCandidateTask(current, task) {
  const roles = Array.isArray(current) ? current : Array.isArray(current?.roles) ? current.roles : [];
  const id = roles.reduce((max, role) => Math.max(max, Number(role?.id) || 0), 0) + 1;
  const stored = { ...task, id };
  return { id, task: stored, roles: [...roles, stored], count: roles.length + 1 };
}

/**
 * Remove one task by id. `removed` is false when the id was not there, so the
 * route can answer 404 instead of rewriting an unchanged file.
 *
 * @param {TasksFile | Array<{id?: number}> | null | undefined} current
 * @param {number} id
 * @returns {{removed: boolean, roles: Array<object>, count: number}}
 */
export function removeCandidateTask(current, id) {
  const roles = Array.isArray(current) ? current : Array.isArray(current?.roles) ? current.roles : [];
  const remaining = roles.filter((role) => Number(role?.id) !== Number(id));
  return { removed: remaining.length !== roles.length, roles: remaining, count: remaining.length };
}
