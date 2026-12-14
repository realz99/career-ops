/**
 * One definition of "the same job" for the payload builder and the Studio
 * renderer. A role is one company + role title + date range; punctuation,
 * case and spacing do not make it a different job. Bullets can be compared
 * separately so an inserted role that only paraphrases an existing task does
 * not append a second copy of it.
 */

/** @param {unknown} value */
export function normalizeRolePart(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const MONTHS = {
  jan: "1", january: "1", feb: "2", february: "2", mar: "3", march: "3",
  apr: "4", april: "4", may: "5", jun: "6", june: "6", jul: "7", july: "7",
  aug: "8", august: "8", sep: "9", sept: "9", september: "9", oct: "10",
  october: "10", nov: "11", november: "11", dec: "12", december: "12",
};

/** March and Mar are the same month, so a date variant is still one job. */
function normalizeDates(value) {
  return normalizeRolePart(value)
    .split(" ")
    .map((word) => MONTHS[word] ?? word)
    .join(" ");
}

/**
 * @param {{company?: unknown, role?: unknown, dates?: unknown}} entry
 * @returns {string | null} null when any part is missing
 */
export function roleIdentity(entry) {
  const company = normalizeRolePart(entry?.company);
  const role = normalizeRolePart(entry?.role);
  const dates = normalizeDates(entry?.dates);
  if (!company || !role || !dates) return null;
  return `${company}|${role}|${dates}`;
}

/**
 * @param {{company?: unknown, role?: unknown, dates?: unknown}} a
 * @param {{company?: unknown, role?: unknown, dates?: unknown}} b
 */
export function sameRole(a, b) {
  const key = roleIdentity(a);
  return key !== null && key === roleIdentity(b);
}

function contentWords(text) {
  return new Set(
    String(text ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .split(" ")
      .filter((word) => word.length > 3),
  );
}

/**
 * True when two bullets say substantially the same thing: exact after
 * normalisation, or the two have a high Jaccard overlap of content words.
 * The overlap is measured against the union, not the shorter bullet, so a
 * bullet that adds a real responsibility ("Managed incident queue" vs
 * "Managed incident queue and problem records") is kept, while a restatement
 * that only reorders or lightly rewords the same task is dropped.
 *
 * @param {string} a
 * @param {string} b
 */
export function nearDuplicateBullet(a, b) {
  const left = normalizeRolePart(a);
  const right = normalizeRolePart(b);
  if (!left || !right) return false;
  if (left === right) return true;
  const wordsA = contentWords(left);
  const wordsB = contentWords(right);
  if (!wordsA.size || !wordsB.size) return false;
  let shared = 0;
  for (const word of wordsA) if (wordsB.has(word)) shared += 1;
  const union = new Set([...wordsA, ...wordsB]).size;
  return shared / union >= 0.7;
}
