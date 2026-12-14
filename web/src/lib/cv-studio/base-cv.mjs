import fs from "node:fs";
import path from "node:path";

/**
 * The parts of cv.md the Studio compares a tailored CV against: the summary
 * paragraph and each experience entry's bullets.
 *
 * cv.md's shape knowledge lives in the core's lib/cv-markdown.mjs, which the
 * caller passes in. The web app cannot import core modules statically, and a
 * second copy of the Pandoc rules would drift from the checks that use them.
 *
 * @typedef {{company: string, bullets: string[]}} BaseEntry
 * @typedef {{summary: string|null, entries: BaseEntry[]}} BaseCv
 * @typedef {typeof import("../../../../lib/cv-markdown.mjs")} CvMarkdown
 */

/**
 * The markdown base a report's Studio diff aligns to. A report may use a
 * different documented CV history from the campaign cv.md (a project-support
 * application can use the BA/PMO history); `<reportNum>-base.md` beside the
 * Studio state names that base. Falls back to cv.md when the report has none.
 *
 * @param {string} root - career-ops workspace root
 * @param {string} reportNum - zero-padded report number, e.g. "013"
 * @param {(file: string) => boolean} [exists]
 * @returns {string}
 */
export function reportBasePath(root, reportNum, exists = fs.existsSync) {
  return reportBaseDocument(root, reportNum, exists) ?? path.join(root, "cv.md");
}

/**
 * The report's own base history, or null when it uses the cv.md fallback.
 * A caller that passes this as an extra fact-gate source must omit the
 * fallback, because the gate already reads cv.md; naming it twice would read
 * one document as two independent pieces of evidence.
 *
 * @param {string} root - career-ops workspace root
 * @param {string} reportNum - zero-padded report number, e.g. "013"
 * @param {(file: string) => boolean} [exists]
 * @returns {string | null}
 */
export function reportBaseDocument(root, reportNum, exists = fs.existsSync) {
  const id = String(reportNum ?? "");
  if (!/^\d+$/.test(id)) return null;
  const dir = path.join(root, ".career-ops-web", "cv-studio");
  // The caller may hold the tracker row ("42") or the zero-padded report
  // number ("042"). A base file written under either name belongs to the same
  // report, so try the exact id, the unpadded form and the padded form.
  const unpadded = id.replace(/^0+(?=\d)/, "");
  const names = [...new Set([`${id}-base.md`, `${unpadded}-base.md`, `${unpadded.padStart(3, "0")}-base.md`])];
  for (const name of names) {
    const candidate = path.join(dir, name);
    if (exists(candidate)) return candidate;
  }
  return null;
}

const SUMMARY_HEADING = /^(professional\s+)?(summary|profile|about( me)?)$/i;
const BULLET = /^\s*[-*+]\s+(.*)$/;

/**
 * @param {string} md
 * @param {CvMarkdown} cvMarkdown
 * @returns {BaseCv}
 */
export function parseBaseCv(md, cvMarkdown) {
  const { findExperienceSections, parseCompanyHeading, headingText, normalizePandocLine, toPlainText } = cvMarkdown;
  /** @type {BaseEntry[]} */
  const entries = [];
  for (const lines of findExperienceSections(md)) {
    let current = null;
    for (const line of lines) {
      const heading = parseCompanyHeading(line) ?? (headingText(line, 3) !== null ? { company: toPlainText(headingText(line, 3)) } : null);
      if (heading) {
        current = { company: toPlainText(heading.company), bullets: [] };
        entries.push(current);
        continue;
      }
      const bullet = BULLET.exec(line);
      if (bullet && current) current.bullets.push(toPlainText(bullet[1]));
    }
  }
  return { summary: summaryOf(md, headingText, normalizePandocLine, toPlainText), entries };
}

function summaryOf(md, headingText, normalizePandocLine, toPlainText) {
  const lines = md.replace(/\r\n/g, "\n").split("\n").map(normalizePandocLine);
  const start = lines.findIndex((l) => {
    const h = headingText(l, 2);
    return h !== null && SUMMARY_HEADING.test(toPlainText(h).trim());
  });
  if (start < 0) return null;
  const body = [];
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,2}\s/.test(line)) break;
    if (line.trim()) body.push(line.trim());
    else if (body.length) break;
  }
  return body.length ? toPlainText(body.join(" ")) : null;
}
