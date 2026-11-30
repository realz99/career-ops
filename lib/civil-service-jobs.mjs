/**
 * civil-service-jobs.mjs — read Civil Service Jobs (CSJ) links and pasted adverts.
 *
 * CSJ (www.civilservicejobs.service.gov.uk) serves every advert behind a
 * "Quick Check Needed / confirm you're a real person" page that needs a human
 * to tick a box. No fetch path here tries to get past it: a JD read off that
 * page would be the check page, not the posting. So CSJ support is two pure
 * pieces that work with what the user can always get, the link and the page
 * text copied from their own browser:
 *
 *   1. Link decoding. A link copied from search results is
 *      `/csr/index.cgi?SID=<base64>`, where the base64 is a query string that
 *      carries the vacancy id (`joblist_view_vac=2023116`) next to the search
 *      context and a time-stamped `reqsig`. That link changes with every search
 *      and expires, so the same job pasted twice became two tracker rows. The
 *      vacancy id gives one stable link: `/csr/jobs.cgi?jcode=2023116`.
 *
 *   2. Advert structuring. A Ctrl+A copy of an advert carries the job's key
 *      fields as label/value lines ("Reference number", "Salary", "Job grade",
 *      ...) plus page chrome ("Return to search results", the Contents list).
 *      structureCsjAdvert() lifts the fields into a header the evaluator and
 *      closing-soon.mjs can read (ISO closing date), and keeps the advert text
 *      itself verbatim apart from that chrome.
 *
 * No imports, no network: safe to call from any script.
 */

export const CSJ_HOST = 'www.civilservicejobs.service.gov.uk';
const CSJ_HOSTS = new Set([CSJ_HOST, 'civilservicejobs.service.gov.uk']);
// Query keys that carry the vacancy id, on the page URL itself or inside SID.
const VACANCY_KEYS = ['jcode', 'joblist_view_vac', 'vacancy_id', 'vac_id'];

function foldHost(host) {
  return String(host || '').toLowerCase().replace(/\.$/, '');
}

/** Is this a Civil Service Jobs URL? */
export function isCsjUrl(raw) {
  if (typeof raw !== 'string') return false;
  try {
    const u = new URL(raw.trim());
    return (u.protocol === 'https:' || u.protocol === 'http:') && CSJ_HOSTS.has(foldHost(u.hostname));
  } catch { return false; }
}

/**
 * Decode a CSJ `SID` value (standard or URL-safe base64, padding optional)
 * into its query parameters. Null when it is not base64 of a query string.
 *
 * @param {string} sid
 * @returns {URLSearchParams|null}
 */
export function decodeCsjSid(sid) {
  if (typeof sid !== 'string' || !sid) return null;
  // A `+` in an unencoded query reads back as a space; put it back.
  const b64 = sid.trim().replace(/ /g, '+').replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  if (!/^[A-Za-z0-9+/]+$/.test(b64)) return null;
  let text;
  // atob, not Buffer: the same decode runs in the web app's client bundle.
  try { text = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)); } catch { return null; }
  // A decoded SID is a plain query string: printable ASCII with `=` pairs.
  if (!/^[\x20-\x7e]+$/.test(text) || !text.includes('=')) return null;
  return new URLSearchParams(text);
}

/**
 * The vacancy id a CSJ URL points at, or null (a search page, a non-CSJ URL,
 * or a SID that carries no vacancy).
 *
 * @param {string} raw
 * @returns {string|null}
 */
export function csjVacancyId(raw) {
  if (!isCsjUrl(raw)) return null;
  const u = new URL(raw.trim());
  const sources = [u.searchParams];
  const sid = u.searchParams.get('SID') ?? u.searchParams.get('sid');
  const decoded = sid ? decodeCsjSid(sid) : null;
  if (decoded) sources.push(decoded);
  for (const params of sources) {
    for (const key of VACANCY_KEYS) {
      const value = params.get(key);
      if (value && /^\d{3,10}$/.test(value.trim())) return value.trim();
    }
  }
  return null;
}

/**
 * The stable advert link for a CSJ URL: `https://www.civilservicejobs.service.gov.uk/csr/jobs.cgi?jcode=<id>`.
 * Null when the URL names no vacancy, so callers keep the original.
 *
 * @param {string} raw
 * @returns {string|null}
 */
export function canonicalCsjUrl(raw) {
  const id = csjVacancyId(raw);
  return id ? `https://${CSJ_HOST}/csr/jobs.cgi?jcode=${id}` : null;
}

// ---------------------------------------------------------------------------
// Advert text
// ---------------------------------------------------------------------------

// The "Details" block labels, in page order. Each value runs to the next label.
const DETAIL_LABELS = [
  'Reference number',
  'Salary',
  'Job grade',
  'Contract type',
  'Length of employment',
  'Business area',
  'Type of role',
  'Working pattern',
  'Number of jobs available',
];
// Headings that end the Details block or a Location value.
const SECTION_HEADINGS = [
  'Contents',
  'Location',
  'About the job',
  'Job summary',
  'Job description',
  'Person specification',
  'Behaviours',
  'Technical skills',
  'Experience',
  'Strengths',
  'Benefits',
  'Things you need to know',
  'Selection process details',
  'Apply and further information',
  'Contact point for applicants',
];
// Page chrome a Ctrl+A copy picks up. Dropped only as whole lines.
const CHROME_LINES = new Set([
  'return to search results',
  'skip to main content',
  'print this page',
  'share this page',
  'save this job',
  'saved jobs',
  'sign in',
  'sign out',
  'create an account',
]);

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

const norm = (line) => line.replace(/\s+/g, ' ').trim();
const lc = (line) => norm(line).toLowerCase();
const isLabel = (line, labels) => labels.some((l) => lc(line) === l.toLowerCase());

/**
 * Read "Apply before 11:55 pm on Thursday 10th December 2026" (or a
 * "Closing date: ..." line written the same way) into a date and 24h time.
 *
 * @param {string} line
 * @returns {{date: string, time: string|null, raw: string}|null}
 */
export function parseCsjClosing(line) {
  const text = norm(String(line ?? ''));
  const m = /(?:apply before|closing date:?|closes:?)\s*(?:(\d{1,2})(?::(\d{2}))?\s*(am|pm)\s*(?:on\s+)?)?(?:[a-z]+day\s+)?(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+)\s+(\d{4})/i.exec(text);
  if (!m) return null;
  const month = MONTHS.indexOf(m[5].toLowerCase()) + 1;
  const day = Number(m[4]);
  if (month < 1 || day < 1 || day > 31) return null;
  let time = null;
  if (m[1]) {
    let hour = Number(m[1]) % 12;
    if (m[3].toLowerCase() === 'pm') hour += 12;
    time = `${String(hour).padStart(2, '0')}:${m[2] ?? '00'}`;
  }
  const date = `${m[6]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return { date, time, raw: text };
}

/**
 * Does this text look like a copied CSJ advert? Needs the "Apply before" line
 * and at least three of the Details labels, so an ordinary JD that happens to
 * mention a salary is not restructured.
 */
export function looksLikeCsjAdvert(text) {
  if (typeof text !== 'string' || !text) return false;
  const lines = text.split(/\r?\n/).map(lc);
  const labels = DETAIL_LABELS.filter((l) => lines.includes(l.toLowerCase())).length;
  return labels >= 3 && lines.some((l) => l.startsWith('apply before'));
}

/** "Analytical EconomistOperational Research" (pasted tags) → "Analytical Economist, Operational Research". */
function splitRunTogether(value) {
  return value.replace(/([a-z\)])([A-Z])/g, '$1, $2');
}

/**
 * Pull the key fields out of a copied CSJ advert. Every field is optional:
 * a value the page did not show is left out, never guessed.
 *
 * @param {string} text
 * @returns {{title?: string, department?: string, closing?: {date: string, time: string|null, raw: string},
 *   fields: Record<string, string>, location?: string, sections: string[]}}
 */
export function parseCsjAdvert(text) {
  const lines = String(text ?? '').split(/\r?\n/).map(norm).filter(Boolean);
  const out = { fields: {}, sections: [] };

  const applyIdx = lines.findIndex((l) => /^apply before\b/i.test(l));
  if (applyIdx >= 0) {
    out.closing = parseCsjClosing(lines[applyIdx]) ?? undefined;
    const before = lines.slice(0, applyIdx).filter((l) => !CHROME_LINES.has(l.toLowerCase()));
    if (before.length >= 2) {
      out.department = before[before.length - 1];
      out.title = before[before.length - 2];
    } else if (before.length === 1) {
      out.title = before[0];
    }
  }
  if (!out.closing) {
    const closingLine = lines.find((l) => /^(?:closing date|closes)\b/i.test(l));
    if (closingLine) out.closing = parseCsjClosing(closingLine) ?? undefined;
  }

  const stops = [...DETAIL_LABELS, ...SECTION_HEADINGS];
  const firstDetail = lines.findIndex((l) => isLabel(l, DETAIL_LABELS));
  if (firstDetail >= 0) {
    for (let i = firstDetail; i < lines.length; i++) {
      if (isLabel(lines[i], SECTION_HEADINGS)) break;
      const label = DETAIL_LABELS.find((l) => lc(lines[i]) === l.toLowerCase());
      if (!label || out.fields[label]) continue;
      const values = [];
      for (let j = i + 1; j < lines.length && !isLabel(lines[j], stops); j++) values.push(lines[j]);
      if (!values.length) continue;
      // Salary keeps its first line (the band); the pay detail stays in the advert text.
      let value = label === 'Salary' ? values[0] : values.join('; ');
      if (label === 'Type of role') value = splitRunTogether(value);
      out.fields[label] = value.slice(0, 400);
    }
  }

  // Location: the "Location" heading that is followed by a value, not by the
  // next Contents entry.
  for (let i = 0; i < lines.length; i++) {
    if (lc(lines[i]) !== 'location') continue;
    const next = lines[i + 1];
    if (next && !isLabel(next, stops)) { out.location = next.slice(0, 400); break; }
  }

  for (const heading of SECTION_HEADINGS) {
    if (heading === 'Contents' || heading === 'Location') continue;
    if (lines.some((l) => lc(l) === heading.toLowerCase())) out.sections.push(heading);
  }
  return out;
}

/**
 * Drop the page chrome from a copied advert: anything above the title, the
 * "Return to search results"-style lines, and the Contents list. Every other
 * line is kept exactly as pasted.
 */
export function cleanCsjAdvertText(text, title) {
  const raw = String(text ?? '').split(/\r?\n/);
  let start = 0;
  if (title) {
    const at = raw.findIndex((l) => norm(l) === title);
    if (at >= 0) start = at;
  }
  const kept = [];
  let inContents = false;
  const contentsEntries = new Set(['location', 'about the job', 'benefits', 'things you need to know', 'apply and further information']);
  for (const line of raw.slice(start)) {
    const key = lc(line);
    if (key === 'contents') { inContents = true; continue; }
    if (inContents) {
      if (!key || contentsEntries.has(key)) {
        // The Contents list ends at its last entry; the real "Location" heading follows it.
        if (key === 'apply and further information') inContents = false;
        continue;
      }
      inContents = false;
    }
    if (CHROME_LINES.has(key)) continue;
    kept.push(line.replace(/\s+$/, ''));
  }
  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Turn a copied CSJ advert into the JD text the pipeline reads: a short header
 * of the parsed fields (with an ISO closing date closing-soon.mjs can read),
 * then the advert text with page chrome removed.
 *
 * @param {string} text - the pasted page text
 * @param {string} [url] - the posting URL, canonicalised when it is a CSJ link
 * @returns {{url: string, text: string, parsed: ReturnType<typeof parseCsjAdvert>}}
 */
export const CSJ_HEADER = 'Civil Service Jobs advert (key fields read from the pasted page)';

export function structureCsjAdvert(text, url = '') {
  const parsed = parseCsjAdvert(text);
  const link = canonicalCsjUrl(url) ?? (url || '');
  // Already structured (a capture re-read, a second pass): leave it as it is.
  if (String(text ?? '').trimStart().startsWith(CSJ_HEADER)) return { url: link, text: String(text), parsed };
  const header = [CSJ_HEADER];
  if (link) header.push(`URL: ${link}`);
  // The link as pasted, when the stable one replaced it.
  const pasted = norm(String(url ?? ''));
  if (pasted && pasted !== link) header.push(`Original link: ${pasted}`);
  if (parsed.title) header.push(`Title: ${parsed.title}`);
  if (parsed.department) header.push(`Department: ${parsed.department}`);
  if (parsed.closing) {
    const when = parsed.closing.time ? ` ${parsed.closing.time} UK time` : '';
    header.push(`Closing date: ${parsed.closing.date}${when} (advert says: "${parsed.closing.raw}")`);
  }
  for (const [label, value] of Object.entries(parsed.fields)) header.push(`${label}: ${value}`);
  if (parsed.location) header.push(`Location: ${parsed.location}`);
  const body = cleanCsjAdvertText(text, parsed.title);
  return { url: link, text: `${header.join('\n')}\n\n--- Advert text ---\n\n${body}\n`, parsed };
}
