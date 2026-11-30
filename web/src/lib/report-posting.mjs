/**
 * The URL and the verbatim advert a report archived.
 * @param {string} report
 * @returns {{ url: string, description: string } | null}
 */
export function archivedPosting(report) {
  const url = /^\*\*URL:\*\*\s*(https?:\/\/\S+)/m.exec(report)?.[1] ?? "";
  const start = /^## Job Description \(archived verbatim\)[^\n]*\n/m.exec(report);
  if (!start) return null;
  let text = report.slice(start.index + start[0].length);
  // An advert can hold its own ## lines, so only the report's last section ends it.
  const end = text.lastIndexOf("\n## Machine Summary");
  if (end >= 0) text = text.slice(0, end);
  text = text.trim().replace(/^Posted:[^\n]*\n+/, "");
  // A Civil Service Jobs archive starts with the header csj-advert.mjs adds again.
  const advert = /^--- Advert text ---\s*$/m.exec(text);
  if (advert && text.startsWith("Civil Service Jobs advert")) text = text.slice(advert.index + advert[0].length);
  text = text.trim();
  return text ? { url, description: text } : null;
}
