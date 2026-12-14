import { firstMarkdownLinkTarget } from "./posting-url.mjs";

const REPORT_FILE = /^(\d+)(?:-.+)?\.md$/i;

/**
 * True when a link target leaves this workspace. A URL that happens to end in
 * `005-post.md` is not a report here; tracker-parse.mjs ignores external URLs
 * for the same reason.
 */
function isExternal(target) {
  return target.startsWith("//") || /^[a-z][a-z0-9+.-]*:/i.test(target);
}

/** The report number an `NNN-name.md` path names, or null. */
function numberFromPath(target) {
  const base = target.split(/[?#]/, 1)[0].split(/[/\\]/).filter(Boolean).pop() ?? "";
  return REPORT_FILE.exec(base)?.[1] ?? null;
}

/**
 * The report number a tracker cell LINKS, from its target's filename:
 * `[005](../reports/005-ofgem-2026-11-29.md)` -> "005". The label is not read,
 * because a label and its target drift apart (`[5](../reports/006-globex.md)`
 * belongs to report 6) and this number selects which tailored CV is served,
 * downloaded, attached and marked ready for a real application.
 *
 * Null for no link, a link out of the workspace, or a target with no leading
 * number, so callers fall back to the report file they resolved rather than
 * guessing from a label. One parser for the whole app: the tracker's row ->
 * report lookup (apply/cv-selection.mjs), the Documents page's company and role
 * (document-title.mjs) and the application kit (api/application-kit/route.ts)
 * all ask this question.
 *
 * @param {string | null | undefined} cell
 * @returns {string | null}
 */
export function reportFileNumber(cell) {
  const target = firstMarkdownLinkTarget(cell);
  if (!target || isExternal(target)) return null;
  return numberFromPath(target);
}

/**
 * One report id, however it is written: "006", 6 and "6" all name report 6.
 * Every comparison of two report numbers goes through this, so a manifest row,
 * a filename token and a tracker row cannot disagree about which report is
 * which. A non-numeric value comes back trimmed and unchanged.
 *
 * This module is client-safe (no node imports): the Documents page and the
 * Copilot list compare report ids in the browser, while cv-match.mjs — which
 * reads the output directory — is server-only.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function reportKey(value) {
  const text = String(value ?? "").trim();
  return /^\d+$/.test(text) ? String(parseInt(text, 10)) : text;
}

/** True when two report ids, however written, name the same report. */
function sameNumber(left, right) {
  const a = reportKey(left);
  return /^\d+$/.test(a) && a === reportKey(right);
}

/**
 * The tracker row a generated PDF belongs to. The report number is the one in
 * the link TARGET's filename, not the number in the label:
 * `[5](../reports/006-globex.md)` is report 6. A row number is used only when
 * that row has no report link, because row numbers and report numbers drift
 * apart the moment a row is deleted or a report is renumbered.
 *
 * Here, beside reportFileNumber, so the one module that says which report a
 * tracker cell names also says which row names a report; the Documents page,
 * the Copilot list and the PDF route all ask it.
 *
 * @param {Array<{ n?: string, company?: string, role?: string, url?: string, report?: string }> | undefined} applications
 * @param {string | number | null | undefined} reportId
 * @returns {{ n?: string, company?: string, role?: string, url?: string, report?: string } | undefined}
 */
export function applicationForReport(applications, reportId) {
  const rows = Array.isArray(applications) ? applications : [];
  const byReport = rows.find((row) => sameNumber(reportFileNumber(row?.report), reportId));
  return byReport
    || rows.find((item) => reportFileNumber(item?.report) == null && sameNumber(item?.n, reportId));
}
