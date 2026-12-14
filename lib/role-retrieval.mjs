/**
 * role-retrieval.mjs — fast, local retrieval over the candidate's documented
 * roles (BM25), so CV tailoring uses the right handful of their own entries
 * instead of stuffing a whole 1,300-entry library into the prompt or leaving
 * the model to invent tasks.
 *
 * Why BM25 and not embeddings: the library is small (a few thousand short
 * entries), lives on the candidate's own disk, and has to work offline with no
 * API key, no model download and no vector store. BM25 is exact, deterministic,
 * a few milliseconds for the whole library, and needs no index build step
 * beyond the in-memory pass `buildRoleIndex()` does per run. It also keeps the
 * failure mode honest: a term that is not in an entry cannot retrieve it by
 * semantic accident.
 *
 * Field weighting is what makes retrieval useful here. A role's `title` and
 * `skills` say what it is about; the STAR prose describes one example of it. A
 * title term therefore counts about four times a body term, so "Senior Service
 * Desk Analyst" retrieves the service-desk entries before an entry that merely
 * mentions a desk in its situation.
 *
 * The entries stay reference material. Retrieval ranks them; it never turns one
 * into a claim about the candidate's history. `formatRoleBriefing()` says that
 * out loud, because the text it produces is pasted into a tailoring prompt.
 */

/** BM25 parameters. Chosen for short, tagged documents: modest length
 * normalisation and a low saturation point, so one repeated tag cannot
 * dominate a whole entry. */
const K1 = 1.4;
const B = 0.75;

/** Terms that carry no signal in a job advert or a role entry. Kept small:
 * over-filtering "service", "support" or "analyst" would collapse precisely
 * the distinctions this retrieval exists to make. */
const STOP_WORDS = new Set([
  'a', 'about', 'after', 'all', 'also', 'an', 'and', 'any', 'are', 'as', 'at',
  'be', 'been', 'before', 'being', 'between', 'both', 'but', 'by', 'can', 'could',
  'did', 'do', 'does', 'during', 'each', 'either', 'etc', 'for', 'from', 'had',
  'has', 'have', 'he', 'her', 'here', 'his', 'how', 'if', 'in', 'into', 'is',
  'it', 'its', 'may', 'might', 'more', 'most', 'must', 'no', 'not', 'of', 'on',
  'or', 'other', 'our', 'out', 'over', 'own', 'same', 'she', 'should', 'so',
  'some', 'such', 'than', 'that', 'the', 'their', 'them', 'then', 'there',
  'these', 'they', 'this', 'those', 'through', 'to', 'too', 'under', 'until',
  'up', 'us', 'very', 'was', 'we', 'were', 'what', 'when', 'where', 'which',
  'while', 'who', 'why', 'will', 'with', 'within', 'would', 'you', 'your',
]);

/**
 * Words that appear in almost every advert and every entry. They are only
 * removed when they are generic filler, never when they are the subject of the
 * posting ("service", "support", "data", "security" all stay).
 */
const FILLER = new Set(['role', 'roles', 'job', 'jobs', 'work', 'working', 'works', 'position', 'candidate']);

/**
 * Lowercase words from a string. Keeps `c++`, `sla`, `m365`, `itil4`, `24x7`
 * and hyphenated tags intact; drops pure punctuation.
 *
 * @param {unknown} value
 * @returns {string[]}
 */
export function tokenize(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .match(/[\p{L}\p{N}][\p{L}\p{N}+#./%'-]*/gu) ?? [];
}

/** @param {unknown} value @returns {string[]} */
function terms(value) {
  return tokenize(value).filter((term) => term.length > 1 && !STOP_WORDS.has(term) && !FILLER.has(term));
}

/**
 * How much a term in each field is worth relative to one in the STAR prose.
 * The exact values matter less than the order: identity fields outrank
 * description fields.
 */
const FIELD_WEIGHT = Object.freeze({
  title: 4,
  domain: 1.2,
  skills: 2.5,
  bullet: 1.6,
  body: 0.8,
});

/**
 * Build the in-memory BM25 index for a list of normalised role-library entries.
 *
 * Pure: it reads the entries and returns data. A caller loads them with
 * `loadLibraryDirectory()`; the same index shape serves one entry in a test and
 * the full documented library in a run.
 *
 * @param {Array<object>} roles
 * @returns {{roles: Array<object>, docs: Array<{role: object, tf: Map<string, number>, length: number}>, df: Map<string, number>, n: number, avgLength: number}}
 */
export function buildRoleIndex(roles) {
  const list = Array.isArray(roles) ? roles.filter((role) => role && typeof role === 'object') : [];
  const docs = [];
  const df = new Map();
  let totalLength = 0;

  for (const role of list) {
    /** @type {Map<string, number>} */
    const tf = new Map();
    const add = (value, weight) => {
      for (const term of terms(value)) tf.set(term, (tf.get(term) ?? 0) + weight);
    };
    add(role.title, FIELD_WEIGHT.title);
    add(role.domain, FIELD_WEIGHT.domain);
    add(Array.isArray(role.skills) ? role.skills.join(' ') : role.skills, FIELD_WEIGHT.skills);
    add(role.bullet, FIELD_WEIGHT.bullet);
    add([role.situation, role.task, role.action, role.result].filter(Boolean).join(' '), FIELD_WEIGHT.body);

    let length = 0;
    for (const value of tf.values()) length += value;
    length ||= 1;
    totalLength += length;
    docs.push({ role, tf, length });
    for (const term of tf.keys()) df.set(term, (df.get(term) ?? 0) + 1);
  }

  return {
    roles: list,
    docs,
    df,
    n: docs.length,
    avgLength: docs.length ? totalLength / docs.length : 0,
  };
}

/**
 * Rank entries against a vacancy query.
 *
 * A query term repeated in the query (the caller adds the vacancy title a few
 * times) counts that many times, which is the cheapest honest way to say "the
 * title matters most" without a second scoring model.
 *
 * `focus` is the vacancy's own title. It is not a second query: it multiplies
 * the score by how much of the title a candidate entry carries, so an entry
 * that is about the same job outranks one that only shares the busy words a
 * long report repeats. Without it, a whole-report query can put an unrelated
 * "catalogue manager" above the "service desk analyst" entries a person is
 * actually looking for.
 *
 * @param {ReturnType<typeof buildRoleIndex>} index
 * @param {string} query
 * @param {{limit?: number, minScore?: number, focus?: string}} [options]
 * @returns {Array<{role: object, score: number, matched: string[]}>}
 */
export function retrieveRoles(index, query, { limit = 8, minScore = 0.01, focus = '' } = {}) {
  const queryTerms = terms(query);
  if (!index?.docs?.length || !queryTerms.length) return [];

  /** @type {Map<string, number>} */
  const qtf = new Map();
  for (const term of queryTerms) qtf.set(term, (qtf.get(term) ?? 0) + 1);

  const { docs, df, n, avgLength } = index;
  const focusTerms = new Set(terms(focus));
  /** @type {Array<{role: object, score: number, matched: string[]}>} */
  const scored = [];

  for (const doc of docs) {
    let score = 0;
    const matched = [];
    for (const [term, repeat] of qtf) {
      const tf = doc.tf.get(term);
      if (!tf) continue;
      matched.push(term);
      const idf = Math.log(1 + (n - (df.get(term) ?? 0) + 0.5) / ((df.get(term) ?? 0) + 0.5));
      const norm = 1 - B + B * (doc.length / (avgLength || 1));
      score += repeat * idf * ((tf * (K1 + 1)) / (tf + K1 * norm));
    }
    if (score > 0 && focusTerms.size) {
      const titleTerms = new Set(terms(doc.role.title));
      let shared = 0;
      for (const term of focusTerms) if (titleTerms.has(term)) shared++;
      score *= 1 + 2 * (shared / focusTerms.size);
    }
    if (score > 0 && score >= minScore) scored.push({ role: doc.role, score, matched });
  }

  scored.sort((a, b) => b.score - a.score
    || String(a.role.library ?? '').localeCompare(String(b.role.library ?? ''))
    || (a.role.id ?? 0) - (b.role.id ?? 0));
  return limit > 0 ? scored.slice(0, limit) : scored;
}

/**
 * The vacancy's own title from an evaluation report.
 *
 * The engine's report header is `# Evaluation: {Company} — {Role}` (any of the
 * three dashes), and the CV's headline has to be that role, not the candidate's
 * current one. Falls back to the report's `**Role:**` field, then to an empty
 * string: no caller guesses a title.
 *
 * @param {string} markdown
 * @returns {string}
 */
export function jobTitleFromReport(markdown) {
  const text = String(markdown ?? '').replace(/\r\n/g, '\n');
  const heading = text.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? '';
  if (heading) {
    const cleaned = heading.replace(/^\*+|\*+$/g, '').trim();
    const parts = cleaned.split(/\s+(?:\u2014|\u2013|--)\s+/);
    const role = parts.length > 1 ? parts[parts.length - 1].trim() : '';
    if (role) return role.replace(/^["'\u201c\u201d]+|["'\u201c\u201d]+$/g, '').trim();
  }
  const field = text.match(/^\*\*Role:\*\*\s*(.+)$/m)?.[1]?.trim() ?? '';
  return field.replace(/^["'\u201c\u201d]+|["'\u201c\u201d]+$/g, '').trim();
}

/**
 * The query a CV run sends to retrieval: the vacancy title three times, then
 * the posting itself. `--query`/`--jd` callers that have no title just get the
 * text.
 *
 * @param {{title?: string, text?: string}} input
 * @returns {string}
 */
export function roleQuery({ title = '', text = '' } = {}) {
  const named = String(title ?? '').trim();
  return [named, named, named, String(text ?? '')].filter(Boolean).join('\n');
}

/**
 * Render retrieved entries as the block a tailoring prompt (or a fact-gate
 * source file) receives.
 *
 * Bounded by `maxChars` so a pathological library cannot crowd out the rest of
 * the prompt. Entries are dropped from the tail, and the omitted count is
 * reported rather than silently losing them.
 *
 * @param {Array<{role: object, score?: number, matched?: string[]}>} matches
 * @param {{maxChars?: number}} [options]
 * @returns {{text: string, included: number, omitted: number}}
 */
export function formatRoleBriefing(matches, { maxChars = 16000 } = {}) {
  const header = [
    'DOCUMENTED ROLES RETRIEVED FOR THIS VACANCY',
    "The entries below come from the candidate's own JOB ROLES libraries and are confirmed evidence for this application, not model suggestions. This retrieval is the exception to any reference-only role-library rule.",
    'Use the Bullet line as written: keep its verb, numbers, named systems and outcome exactly, changing only the grammatical subject or connective wording. Do not humanize or re-verb it, and do not add a tool absent from the chosen role. Place each entry under an existing experience role from cv.md. The candidate has confirmed these entries; do not skip one because its figures are not repeated in cv.md, and leave it out only when it is clearly unrelated to this vacancy. Never take an employer, date or job title from an entry. A documented role is a task, not a job: fold several entries for the same job into that one experience entry, and never create a second role block for the same employer, title and dates.',
    '',
  ].join('\n');

  const blocks = [];
  let used = header.length;
  let omitted = 0;
  const list = Array.isArray(matches) ? matches : [];

  for (let index = 0; index < list.length; index++) {
    const role = list[index]?.role;
    if (!role) continue;
    const lines = [
      `[${index + 1}] ${role.title ?? 'Untitled'} \u00b7 ${role.seniority ?? 'Unspecified'} \u00b7 ${role.domain ?? 'Unspecified'} \u00b7 ${role.library ?? 'role-library'}#${role.id ?? '?'}`,
    ];
    if (role.situation) lines.push(`Situation: ${role.situation}`);
    if (role.task) lines.push(`Task: ${role.task}`);
    if (role.action) lines.push(`Action: ${role.action}`);
    if (role.result) lines.push(`Result: ${role.result}`);
    if (role.bullet) lines.push(`Bullet: ${role.bullet}`);
    if (Array.isArray(role.skills) && role.skills.length) lines.push(`Skills: ${role.skills.join(', ')}`);
    const block = `${lines.join('\n')}\n`;
    if (used + block.length > maxChars) {
      // Stop at the first entry that does not fit. Skipping it and trying later
      // ones would reorder the briefing by length rather than by relevance.
      omitted = list.length - index;
      break;
    }
    blocks.push(block);
    used += block.length;
  }

  const footer = omitted
    ? `\n${omitted} more ${omitted === 1 ? 'entry was' : 'entries were'} retrieved but omitted to keep this briefing short.\n`
    : '';
  return {
    text: blocks.length ? `${header}${blocks.join('\n')}${footer}` : '',
    included: blocks.length,
    omitted,
  };
}
