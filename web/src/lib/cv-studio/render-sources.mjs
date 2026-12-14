import fs from "node:fs";

/**
 * The files a CV Studio re-render trusts as evidence.
 *
 * The vacancy briefing, the candidate's confirmation and the report's base
 * document (`<reportNum>-base.md`, the CV history Studio aligns this report
 * to) are extra fact-gate sources. The base document matters because the
 * tailored CV was built from it: a bullet copied from that history is
 * documented evidence even when campaign cv.md belongs to a different role
 * family. Without it, Studio re-litigated the base's own wording against
 * cv.md alone and reported an unrelated cv.md line as the source.
 *
 * The base tailored HTML is the document Studio loaded: accepting it stops
 * unchanged wording and facts ("Facilitated" in an existing task, the tools
 * and certifications those bullets already carry) from being re-litigated
 * against cv.md alone on every save. It is still a scoped source, not a config
 * change: an edit cannot add a claim absent from the base documents, cv.md or
 * the vacancy evidence. The base HTML is evidence only while it stays inside
 * output/; the base document is the fixed file `reportBasePath` already reads
 * for this report, never a path supplied by a request.
 *
 * @param {{evidence?: string | null, confirmation?: string | null, baseDocument?: string | null, baseHtml?: string | null, isContainedFile?: (file: string) => boolean}} [input]
 * @returns {string[]}
 */
export function studioRenderSources({ evidence, confirmation, baseDocument, baseHtml, isContainedFile = (file) => fs.existsSync(file) } = {}) {
  const sources = [evidence, confirmation, baseDocument]
    .filter((file) => typeof file === "string" && fs.existsSync(file));
  if (typeof baseHtml === "string" && isContainedFile(baseHtml)) sources.push(baseHtml);
  // Callers omit reportBaseDocument's cv.md fallback because generate-pdf.mjs
  // already reads cv.md; the Set still guards a caller that names one file
  // twice, which must not read as two independent pieces of evidence.
  return [...new Set(sources)];
}
