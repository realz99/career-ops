import fs from "node:fs";
import path from "node:path";
import { styledCvNames } from "@/lib/apply/ats-pdf.mjs";
import { resolveTailoredCv } from "@/lib/apply/cv";
import {
  matchesCompanyKeys,
  matchesTailoredCover,
  matchesTailoredCv,
  distinctReportTokens,
  mentionsOtherReport,
  namesOtherReport,
  sameCompanyName,
  sortNewestFirst,
} from "@/lib/apply/cv-match.mjs";
import { careerOpsRoot, isRegularContainedFile, pdfPathStatusForReport, readApplications } from "@/lib/career-ops";
import { companySlug } from "@/lib/company-slug.mjs";
import { applicationForReport } from "@/lib/report-cell.mjs";
import { TAILORED_CV_MISSING, TAILORED_CV_MULTIPLE } from "@/lib/tailored-cv-ready.mjs";

export type CvPdfSelectors = {
  n: string;
  company: string;
  application: string;
  kind: "cv" | "cover";
};

export type LocatedCvPdf = { file: string } | { status: number; message: string };

/** The one 404 body for "this role has no indexed file", for either kind. */
function unavailable(kind: "cv" | "cover"): { status: number; message: string } {
  return {
    status: 404,
    message: kind === "cover" ? "indexed cover letter is unavailable" : "indexed tailored CV is unavailable",
  };
}

export async function locateTailoredPdf(query: CvPdfSelectors): Promise<LocatedCvPdf> {
  const n = query.n.trim();
  const company = query.company.trim();
  const application = query.application.trim();
  const kind = query.kind === "cover" ? "cover" : "cv";

  if (kind === "cover" && !n) return unavailable(kind);

  // Resolved once when a row is named: it serves that row's own CV, and it
  // catches a URL that names two selectors belonging to different roles.
  let byRow: string | null = null;
  if (application) {
    byRow = await resolveTailoredCv(undefined, application);
  }

  if (n) {
    if (!/^\d+$/.test(n)) return { status: 400, message: "invalid report number" };
    const exact = await pdfPathStatusForReport(n, kind);
    if (exact.status === "found") {
      // A cover's byRow is the CV resolver's answer, so the contradiction test
      // only compares CVs; a cover is checked by its own report path above.
      if (kind === "cv" && byRow && path.resolve(byRow) !== path.resolve(exact.path)) return unavailable(kind);
      if (company && !answersForCompany(exact.path, n, company, kind, true)) return unavailable(kind);
      return { file: exact.path };
    }
    if (exact.status === "rejected" || kind === "cover") return unavailable(kind);
  }

  if (byRow) {
    if (company && !answersForCompany(byRow, application, company, "cv", false)) return unavailable(kind);
    return { file: byRow };
  }

  if (!company) return { status: 400, message: "company required" };
  const key = companySlug(company);
  if (!key) return { status: 404, message: TAILORED_CV_MISSING };
  const { keys } = key;
  const dir = path.join(careerOpsRoot(), "output");

  let files: string[];
  try {
    files = fs
      .readdirSync(dir)
      .filter((f) => f.toLowerCase().endsWith(".pdf"))
      .filter((f) => matchesCompanyKeys(matchesTailoredCv, f.toLowerCase(), keys))
      // A report with no indexed CV must not be served another report's CV for
      // the same company. A standard name starts with that report's number
      // (report 81 was shown 080-acme-cv-...); an older name such as
      // cv-…-005-acme-… does not, so namesOtherReport alone cannot see it and
      // mentionsOtherReport reads its -NNN- token.
      .filter((f) => !namesOtherReport(f.toLowerCase(), n) && !mentionsOtherReport(f.toLowerCase(), n))
      // sortNewestFirst already drops directories and files that vanish under
      // it, but not a symlink PLACED in output/ that resolves elsewhere: that
      // one stats as a regular file and would be served. The realpath check is
      // the same one the indexed path above applies.
      .filter((f) => isRegularContainedFile(path.join(dir, f), dir));
  } catch {
    return { status: 404, message: TAILORED_CV_MISSING };
  }
  if (!files.length) return { status: 404, message: TAILORED_CV_MISSING };

  const sorted = sortNewestFirst(dir, styledCvNames(files));
  if (!sorted.length) return { status: 404, message: TAILORED_CV_MISSING };
  // One employer can have several tailored roles, each with its own CV. A
  // company-only link has nothing to tell them apart, so the newest would be a
  // coin flip that hands the reader the other role's CV. Only a company with
  // one report's CV answers it; the rest open their CV from the application.
  if (!n && distinctReportTokens(sorted).size > 1) return { status: 404, message: TAILORED_CV_MULTIPLE };
  return { file: path.join(dir, sorted[0]) };
}

/** The company the tracker stores for a selector: a report number, or a row id. */
function trackerCompany(selector: string, byReport: boolean): string | undefined {
  try {
    const rows = readApplications();
    const row = byReport
      ? applicationForReport(rows, selector)
      : rows.find((item) => String(item?.n ?? "").trim() === selector.trim());
    return row?.company;
  } catch {
    return undefined;
  }
}

/**
 * True when `file` is this company's artifact of `kind`.
 *
 * A report number is global. `?n=<report>&company=<name>` is built from two
 * sources — the report number a tracker cell links and the row's company
 * cell — and when they disagree the report was still served: `?n=1&company=OFGEM`
 * returned DSIT's CV under an OFGEM link. A mismatch is a 404, never a fallback
 * to a company scan; answersForCompany() also accepts the tracker row's own
 * company, so a renamed label is not a false 404.
 *
 * @param {string} file path to the artifact about to be served
 * @param {string} company the company the caller asked for
 * @param {"cv" | "cover"} kind
 */
export function fileBelongsToCompany(file: string, company: string, kind: "cv" | "cover"): boolean {
  const keys = companySlug(company)?.keys ?? [];
  if (!keys.length) return false;
  const name = path.basename(file).toLowerCase();
  return matchesCompanyKeys(kind === "cover" ? matchesTailoredCover : matchesTailoredCv, name, keys);
}

/**
 * True when an exact hit may answer for `company`: its own filename names that
 * employer, or the tracker row behind the selector names the same one.
 */
function answersForCompany(
  file: string,
  selector: string,
  company: string,
  kind: "cv" | "cover",
  byReport: boolean,
): boolean {
  if (fileBelongsToCompany(file, company, kind)) return true;
  return sameCompanyName(trackerCompany(selector, byReport), company);
}
