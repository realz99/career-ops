/**
 * @param {{ get(name: string): string | null }} searchParams
 * @returns {{ n: string, company: string, application: string, kind: "cv" | "cover" }}
 */
export function cvPdfSelectors(searchParams) {
  return {
    n: (searchParams.get("n") ?? "").trim(),
    company: (searchParams.get("company") ?? "").trim(),
    application: (searchParams.get("application") ?? "").trim(),
    kind: searchParams.get("kind") === "cover" ? "cover" : "cv",
  };
}

/**
 * The link that opens ONE role's tailored CV.
 *
 * `/api/cv-pdf`'s `n` is a REPORT number, but a report page is addressed by the
 * tracker ROW id, and the two drift apart as soon as a row is deleted or a
 * report is renumbered (row 4 links report 005). Passing the row id as `n`
 * asked for report 4's file: a 404 when that report has no CV, and another
 * role's CV when it has one. The report number is the exact selector; the
 * application id is the fallback for a row whose report could not be resolved,
 * because the tracker still knows which report the row links.
 *
 * @param {{ application?: string, reportNum?: number | string | null, company?: string }} selectors
 * @returns {string}
 */
export function cvPdfViewHref({ application = "", reportNum = null, company = "" } = {}) {
  const q = new URLSearchParams();
  const n = reportNum == null ? "" : String(reportNum).trim();
  const row = String(application).trim();
  if (n) q.set("n", n);
  else if (row) q.set("application", row);
  // The company is only the selector when there is nothing more exact. On a
  // report or row link it is a second source of identity, and label drift
  // ("and" vs "&", a rename after the PDF was written) then refused that
  // role's own CV. `n` and `application` are exact by construction.
  if (!n && !row && String(company).trim()) q.set("company", String(company).trim());
  const query = q.toString();
  return `/api/cv-pdf${query ? `?${query}` : ""}`;
}

export function pdfDownloadHref(viewHref) {
  return `${viewHref}${viewHref.includes("?") ? "&" : "?"}download=1`;
}

export function pdfRevealHref(viewHref) {
  const q = viewHref.indexOf("?");
  const pathname = q === -1 ? viewHref : viewHref.slice(0, q);
  const query = q === -1 ? "" : viewHref.slice(q);
  return `${pathname.replace(/\/api\/cv-pdf$/, "/api/cv-reveal")}${query}`;
}
