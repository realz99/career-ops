/**
 * Select and shape role-library matches for the CV Studio.
 *
 * The matcher and the library format live in the engine's
 * `lib/role-library.mjs`, so this module only decides what the panel receives:
 * a bounded list, the handful of fields it renders, and which trade of a
 * match would illustrate a keyword the tailored CV does not cover.
 *
 * Kept as a plain `.mjs` (like `studio.mjs`) so
 * `node --test` can exercise the real selector without a Next build.
 *
 * @typedef {{
 *   key: string, id: number, title: string, seniority: string,
 *   domain: string, bullet: string, action: string, skills: string[],
 *   illustrates: string[], authored: "candidate" | "", library: string,
 * }} LibraryRole
 *
 * @typedef {{keyword: string, roles: Array<{key: string, title: string, seniority: string, domain: string, library: string}>}} LibraryGap
 */

const MAX_SKILLS = 10;

/**
 * @param {Array<{role: object, score: number, matched: string[]}>} matches
 *   output of rankRoles()
 * @param {Array<{keyword: string, matches: Array<{role: object}>}>} gaps
 *   output of coverageIdeas()
 * @param {{missing?: string[], limit?: number, gapLimit?: number}} [options]
 * @returns {{roles: LibraryRole[], gaps: LibraryGap[], truncated: number}}
 */
export function selectLibraryView(matches, gaps, { missing = [], limit = 6, gapLimit = 12 } = {}) {
  const missingKeys = new Set((missing ?? []).map((keyword) => String(keyword).toLowerCase()));
  const roles = [];
  const seen = new Set();

  for (const match of matches ?? []) {
    if (roles.length >= limit) break;
    const role = match?.role;
    if (!role) continue;
    const key = role.key ?? `${role.library ?? ''}#${role.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    roles.push({
      key,
      id: role.id,
      title: role.title,
      seniority: role.seniority,
      domain: role.domain,
      bullet: role.bullet,
      action: role.action ?? '',
      skills: (role.skills ?? []).slice(0, MAX_SKILLS),
      illustrates: (match.matched ?? []).filter((keyword) => missingKeys.has(String(keyword).toLowerCase())),
      // A candidate-authored task is the only kind the panel may offer as the
      // candidate's own wording; an imported entry is always reference.
      authored: role.authored === 'candidate' ? 'candidate' : '',
      library: role.library ?? '',
    });
  }

  const gapView = [];
  for (const gap of (gaps ?? []).slice(0, gapLimit)) {
    const keyword = String(gap?.keyword ?? '').trim();
    if (!keyword) continue;
    const entries = [];
    for (const match of gap.matches ?? []) {
      const role = match?.role;
      if (!role) continue;
      entries.push({
        key: role.key ?? `${role.library ?? ''}#${role.id}`,
        title: role.title,
        seniority: role.seniority,
        domain: role.domain,
        library: role.library ?? '',
      });
      if (entries.length >= 3) break;
    }
    if (entries.length) gapView.push({ keyword, roles: entries });
  }

  const total = (matches ?? []).length;
  return { roles, gaps: gapView, truncated: Math.max(0, total - roles.length) };
}

/**
 * Which of `candidates` the sentence actually mentions.
 *
 * Applying a task replaces one bullet's keyword set, so the panel must pass
 * only terms the candidate's own sentence contains. Marking a keyword covered
 * because the library entry was tagged with it would let a sentence that never
 * mentions SIEM count as SIEM coverage.
 *
 * @param {string} sentence
 * @param {string[]} candidates
 * @returns {string[]}
 */
export function keywordsPresent(sentence, candidates) {
  const haystack = String(sentence ?? '').toLowerCase();
  if (!haystack) return [];
  const found = new Map();
  for (const raw of candidates ?? []) {
    const keyword = String(raw ?? '').trim();
    if (!keyword) continue;
    const key = keyword.toLowerCase();
    if (found.has(key)) continue;
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'u').test(haystack)) {
      found.set(key, keyword);
    }
  }
  return [...found.values()];
}

/**
 * The keyword set a replacement bullet should count toward coverage.
 *
 * A custom wording replaces the bullet's keyword set, so the set has to be
 * rebuilt from the sentence: carrying the old bullet's tags forward would count
 * a term the new sentence no longer says (the original `cyber security` tag
 * surviving a SIEM/ITSM replacement), and using only the entry's tags would
 * miss a vacancy keyword the candidate did write. Candidates are therefore the
 * bullet's current keywords, the CV's missing keywords, and the entry's own
 * skills/illustrations — all filtered through `keywordsPresent`.
 *
 * @param {string} sentence
 * @param {string[]} [bulletKeywords]
 * @param {string[]} [missing]
 * @param {{skills?: string[], illustrates?: string[]}} [entry]
 * @returns {string[]}
 */
export function replacementKeywords(sentence, bulletKeywords = [], missing = [], entry = {}) {
  return keywordsPresent(sentence, [
    ...(bulletKeywords ?? []),
    ...(missing ?? []),
    ...(entry?.skills ?? []),
    ...(entry?.illustrates ?? []),
  ]);
}
