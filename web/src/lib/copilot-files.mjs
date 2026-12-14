import { reportToken } from "./apply/cv-match.mjs";
import { encodeId } from "./document-id.mjs";
import { applicationForReport, reportKey } from "./report-cell.mjs";

/** kind:report -> the manifest's current filename, report ids normalised. */
function currentByReport(currentFiles) {
  if (!(currentFiles instanceof Map)) return null;
  const current = new Map();
  for (const [key, name] of currentFiles) {
    const [kind, report] = String(key).split(":");
    current.set(`${kind}:${reportKey(report)}`, name);
  }
  return current;
}

/**
 * The documents the browser Copilot offers, one entry per role's current file.
 *
 * One role leaves several PDFs in output/ over its life: every regeneration
 * keeps the file it replaced, and an over-budget render leaves a draft. Listing
 * them all offered one role as several CVs. data/pdf-index.tsv is the record of
 * which file is a report's CURRENT artifact — one row per report and kind, each
 * render superseding its own row — and `currentFiles` is that record as the
 * View/Download routes read it, so the panel offers exactly the file
 * `?n=<report>` opens rather than a second answer from an mtime tiebreak.
 *
 * A file the manifest never recorded is still a real CV on disk. When its name
 * carries the report of a role the manifest knows, it is a superseded copy and
 * stays out. Anything else is listed with no company or role — the panel shows
 * it among the other CVs, where attaching it takes an explicit choice, rather
 * than hiding a document the user can see on the Documents page.
 *
 * Attribution is applicationForReport's, the same resolver the Documents page
 * uses; it reads the report number from the report LINK TARGET, so a row whose
 * label says `[5]` but links `006-globex.md` shows report 6's role.
 *
 * @param {Array<{ filename: string, kind: string, reportId: string | null }>} documents
 * @param {Array<{ n?: string, company?: string, role?: string, url?: string, report?: string }> | undefined} applications
 * @param {Map<string, string> | null} [currentFiles] kind:report -> the manifest's current filename
 * @returns {Array<{ id: string, name: string, kind: string, company: string, role: string }>}
 */
export function copilotFileList(documents, applications, currentFiles = null) {
  const rows = (Array.isArray(documents) ? documents : []).filter((doc) => doc && doc.kind !== "unknown");
  const current = currentByReport(currentFiles);
  // A manifest row whose file could not be named leaves the map empty, but the
  // documents still carry their report ids: that is still a manifest, so its
  // superseded copies must not come back as legacy files.
  const known = new Set();
  for (const doc of rows) if (doc.reportId) known.add(reportKey(doc.reportId));
  if (current) for (const key of current.keys()) known.add(key.split(":")[1]);

  const files = [];
  const seen = new Set();
  for (const doc of rows) {
    if (known.size > 0) {
      if (!doc.reportId) {
        const token = reportKey(reportToken(doc.filename));
        if (token && known.has(token)) continue; // a superseded copy of a known role
      } else {
        const key = `${doc.kind}:${reportKey(doc.reportId)}`;
        if (seen.has(key)) continue; // one entry per role and kind
        const named = current?.get(key);
        if (named && named !== doc.filename) continue; // the manifest names another file
        seen.add(key);
      }
    }
    const app = applicationForReport(applications, doc.reportId);
    files.push({
      id: encodeId(doc.filename),
      name: doc.filename,
      kind: doc.kind,
      company: app?.company || "",
      role: app?.role || "",
    });
  }
  return files;
}
