import { companySlug } from "./company-slug.mjs";
import { distinctReportTokens, matchesCompanyKeys, matchesTailoredCv, mentionsOtherReport, namesOtherReport } from "./apply/cv-match.mjs";

/** Plain-text body for a CV download that has nothing to serve. */
export const TAILORED_CV_MISSING =
  "No tailored CV file for this offer. On the report, choose Generate tailored CV.";

/** Plain-text body for a company-only CV link when the company has several
 *  tailored roles. Each role's CV is its own file, and picking the newest
 *  would hand this request the other role's (#2599), so the reader is sent to
 *  the application that made the CV they mean. */
export const TAILORED_CV_MULTIPLE =
  "Several tailored CVs exist for this company, one per role. Open the CV from the application that made it.";

/**
 * A View link is honest only when a file is on disk: the pdf index found one,
 * or output/ has a cv-* file whose name matches this company. A tracker check
 * mark is not a file and is not an input here.
 *
 * indexStatus is pdfPathStatusForReport's status. A rejected index row makes
 * /api/cv-pdf answer 404 without trying names, so the view link stays off.
 * Only a report with no usable index row falls back to the filename match.
 * That match can open a file. It is not the PDF Apply attaches. A numbered
 * name for a different report is that report's CV, never this one's.
 *
 * @param {{ indexStatus?: "found" | "rejected" | "not-found" | "invalid", filenames?: string[], company?: string, reportNumber?: string | number | null }} input
 * @returns {boolean}
 */
export function tailoredCvOnDisk({ indexStatus = "not-found", filenames = [], company = "", reportNumber = null } = {}) {
  if (indexStatus === "found") return true;
  if (indexStatus === "rejected") return false;
  const key = companySlug(company);
  if (!key?.slug) return false;
  // A row whose report number did not parse asks the route for "any CV of this
  // company", and that route answers 404 when the company has more than one
  // role's CV. Count the reports on disk the same way before promising a view.
  if (reportNumber === null || reportNumber === undefined || reportNumber === "") {
    const sameCompany = filenames.filter((name) =>
      typeof name === "string" && matchesCompanyKeys(matchesTailoredCv, name.toLowerCase(), key.keys));
    if (distinctReportTokens(sameCompany).size > 1) return false;
  }
  for (const name of filenames) {
    if (typeof name !== "string") continue;
    const lower = name.toLowerCase();
    // Both guards the viewer applies: a standard name starts with its report
    // number, an older cv-…-NNN-company name carries it as a token. A file that
    // belongs to another report is not this row's, so the button must not
    // promise a view the route would answer with 404.
    if (namesOtherReport(lower, reportNumber) || mentionsOtherReport(lower, reportNumber)) continue;
    if (matchesCompanyKeys(matchesTailoredCv, lower, key.keys)) return true;
  }
  return false;
}

export function reportApplyPdfReady(indexStatus) {
  return indexStatus === "found";
}
