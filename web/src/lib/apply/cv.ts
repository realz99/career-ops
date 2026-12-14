import fs from "node:fs";
import path from "node:path";
import * as yaml from "js-yaml";
import { careerOpsRoot, findApplication, pdfPathStatusForReport, readApplications, readReport } from "@/lib/career-ops";
import { getProfilePath } from "@/lib/core/profile-path.mjs";
import { companySlug } from "@/lib/company-slug.mjs";
import { reportNumberFor } from "@/lib/apply-checklist.mjs";
import { reportNumberFromCell } from "./cv-selection.mjs";
import { distinctReportTokens, matchesCompanyKeys, matchesTailoredCv, reportToken, sortNewestFirst } from "./cv-match.mjs";
import { styledCvNames } from "./ats-pdf.mjs";
import { cvUploadName } from "./upload-name.mjs";

/**
 * Locate the tailored CV PDF for an application. When the tracker application
 * number is known, the report number is reportNumberFor, the same helper the
 * report page uses, and the report -> PDF manifest (via pdfPathStatusForReport,
 * the same resolver /api/cv-pdf uses for its own "n" lookups) is authoritative,
 * so an older role cannot accidentally receive the company's newest CV. Company
 * matching remains as a fallback for manually pasted URLs. Returns an absolute
 * path or null.
 *
 * One employer can have several tailored roles, each with its own CV, and a
 * pasted URL has no application number to tell them apart. The newest would be
 * a coin flip that can upload the other role's CV into this application, so
 * when the company's CVs belong to more than one report, only the one whose
 * tracker role the page's title names (roleText) is resolved, and nothing is
 * resolved when that names none of them.
 *
 * @param roleText The application page's title, naming the role when it can.
 */
export async function resolveTailoredCv(company?: string, applicationNumber?: string, roleText?: string): Promise<string | null> {
  const root = careerOpsRoot();
  if (applicationNumber?.trim()) {
    const id = applicationNumber.trim();
    const app = findApplication(id);
    const report = readReport(id);
    const reportNumber = reportNumberFor(id, app, report?.file ?? null);
    if (!reportNumber) return null;
    const result = await pdfPathStatusForReport(String(reportNumber));
    return result.status === "found" ? result.path : null;
  }

  const c = (company ?? "").trim();
  if (!c) return null;
  const dir = path.join(root, "output");
  let files: string[];
  try {
    files = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith(".pdf"));
  } catch {
    return null;
  }
  // No usable key means this company cannot be identified from a filename, so
  // find nothing. The old empty-string slug was a substring of every name in
  // output/, which resolved the newest unrelated CV instead (#2352).
  const key = companySlug(c);
  if (!key) return null;
  const { keys } = key;
  // `key.first` is deliberately NOT used as a fallback: matching a company by
  // its first token alone made "Acme" resolve an unrelated "Acme Bank" file,
  // and matchesTailoredCv already requires the cv- prefix AND a token boundary.
  const matches = styledCvNames(files.filter((f) => matchesCompanyKeys(matchesTailoredCv, f.toLowerCase(), keys)));
  if (!matches.length) return null;
  const sorted = sortNewestFirst(dir, matches);
  if (!sorted.length) return null;
  // Two roles at one company are two tailored CVs. Without a report number
  // there is nothing to tell them apart, so the newest would upload the other
  // role's CV: narrow to the role the page names, and upload nothing when it
  // names none of them.
  if (distinctReportTokens(sorted).size > 1) {
    const words = new Set(tokenize(roleText));
    const roles = trackerRolesByReport();
    const named = sorted.filter((f: string) => {
      const n = reportToken(f.toLowerCase());
      const jobRole = n ? roles.get(n) : undefined;
      if (!jobRole) return false;
      const tokens = tokenize(jobRole);
      return tokens.length > 0 && tokens.every((t) => words.has(t));
    });
    return named.length === 1 ? path.join(dir, named[0]) : null;
  }
  return path.join(dir, sorted[0]);
}

/** Lower-case word tokens, so "(Products)" and "products" compare equal. */
function tokenize(text: string | null | undefined): string[] {
  return String(text ?? "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

/** The tracker's role for each report number, so a company's several roles can
 *  be told apart by the role the application page names. */
function trackerRolesByReport(): Map<string, string> {
  const roles = new Map<string, string>();
  for (const app of readApplications()) {
    const n = reportNumberFromCell(app.report);
    if (n != null && app.role) roles.set(String(n), app.role);
  }
  return roles;
}

/**
 * The tailored CV for one apply session, resolved once for both halves of it.
 *
 * /api/apply/fill uploads this PDF and /api/apply/prefill drafts the answers
 * typed into the same form, so the two must agree on which document this
 * application is. They disagreed while prefill resolved nothing at all and sent
 * the planner to master cv.md: bullets are reselected per offer, role framing is
 * rewritten toward the employer's domain, and engagements are regrouped, so the
 * reviewer read a resume and a set of answers describing different careers.
 *
 * Both routes call this. Two copies of the same three-way expression, one per
 * route, is how they drift apart again.
 */
export async function resolveSessionCv(opts: { company?: string; application?: string; title?: string }): Promise<string | null> {
  const direct = await resolveTailoredCv(opts.company, opts.application);
  if (direct) return direct;
  // An application number that resolved nothing means THIS role has no tailored
  // CV. Guessing a company off the page title would attach a sibling role's.
  if (opts.application) return null;
  // The title names the role too, not just the company: two roles at one
  // employer must each upload their own CV.
  return resolveTailoredCv(companyFromTitle(opts.title), undefined, opts.title);
}

/**
 * Best-effort company name from an application form/page title. ATS titles look
 * like "Role - Region @ Company" (Ashby) or "Company — Role" / "Role at Company".
 * Used as a fallback when the apply flow was started by pasting a URL (no offer
 * context) rather than from a report's Apply button.
 */
export function companyFromTitle(title?: string): string {
  const t = (title ?? "").trim();
  if (!t) return "";
  const at = t.match(/@\s*([^|@]+?)\s*$/);
  if (at) return at[1].trim();
  const atWord = t.match(/\bat\s+([A-Z][\w&.\- ]+?)\s*$/);
  if (atWord) return atWord[1].trim();
  return "";
}

/**
 * The name the uploaded CV carries (#6399), from the profile's full name and
 * the tracker row's role, else the form title. See upload-name.mjs.
 */
export function uploadNameForCv(opts: { application?: string; title?: string }): string {
  let fullName = "";
  try {
    const profile = yaml.load(fs.readFileSync(getProfilePath(careerOpsRoot()), "utf8")) as { candidate?: { full_name?: string } } | null;
    fullName = profile?.candidate?.full_name ?? "";
  } catch {
    // No or unreadable profile: upload without a name rather than fail the fill.
  }
  const role = (opts.application ? findApplication(opts.application)?.role : undefined) || opts.title || "";
  return cvUploadName({ fullName, role });
}
