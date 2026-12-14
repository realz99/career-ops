/**
 * posting-url-from-jd.mjs: the advert URL carried by a saved pasted JD.
 *
 * A pasted JD has no posting URL in the tracker (the TSV url field stays empty
 * because merge-tracker keys on it), but the capture header written with the JD
 * still records the real advert URL. The Pipeline inbox row that the user added
 * earlier, before pasting, is keyed by that URL. Reading it from the header lets
 * an evaluation mark that existing row processed instead of leaving a duplicate
 * pending entry behind.
 *
 * Deliberately narrow: only the labelled header line, only http(s), and never a
 * URL containing whitespace or a pipe (a pipe would split a pipeline row).
 */

// The capture header is `- **URL:** https://…`, so the closing bold marker sits
// after the colon; `**URL**:` is accepted too. Exactly one colon, either side.
const HEADER_URL =
  /^[ \t]*(?:[-*][ \t]+)?(?:\*\*)?URL[ \t]*(?::[ \t]*(?:\*\*)?[ \t]*|(?:\*\*)[ \t]*:[ \t]*)(https?:\/\/[^\s|]+)[ \t]*$/im;

/**
 * @param {string} text saved job-description markdown
 * @returns {string} the header URL, or "" when there is none/unusable
 */
export function postingUrlFromJdText(text) {
  if (typeof text !== "string") return "";
  const match = HEADER_URL.exec(text);
  if (!match) return "";
  const raw = match[1];
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    if (!parsed.hostname || parsed.username || parsed.password) return "";
    return raw;
  } catch {
    return "";
  }
}
