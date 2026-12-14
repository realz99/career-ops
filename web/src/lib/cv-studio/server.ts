import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { careerOpsRoot, findReportFile, isRegularContainedFile, pdfPathStatusForReport, rootScript } from "@/lib/career-ops";
import { resolveCodeRoot } from "@/lib/core/code-root.mjs";
import { dataFolderMissingMessage, unsafeDataRootMessage } from "@/lib/core/data-root.mjs";
import { atomicWrite, atomicWriteWithBackup } from "@/lib/core/safe-write";
import { resolveTrackerPath } from "@/lib/core/tracker-files.mjs";
import { resolvePdfIndexPath } from "@/lib/core/pdf-index";
import { matchesTailoredCv, mentionsOtherReport, sortNewestFirst } from "@/lib/apply/cv-match.mjs";
import { MAX_TRIM_ATTEMPTS } from "@/lib/cv-trim.mjs";
import { markTrackerReady, OVERFLOW_DRAFT_RE, spawnGeneratePdf, undeliveredRenderError } from "@/lib/pdf-render.mjs";
import { repairConfirmedFactBlockers } from "@/lib/fact-repair.mjs";
import { escapeHtml, htmlText, parseBlocks, renderBlocks, type BlockTree } from "./html-blocks.mjs";
import { parseBaseCv, reportBaseDocument, reportBasePath } from "./base-cv.mjs";
import { unsupportedClaims } from "./rewrite.mjs";
import { withPdfExport } from "./put-order.mjs";
import { studioRenderSources } from "./render-sources.mjs";
import { restoreFullPdfIndex } from "./restore-pdf.mjs";
import { buildStudioDoc, compactStudioHtml, emptyEdits, migrateStudioEdits, parseEdits, resolveStudio, trimStudioEdits, type StudioDoc, type StudioEdits } from "./studio.mjs";
import { refreshReportForCompleteCoverage, updateTrackerScore } from "./report-refresh.mjs";
import { roleBriefingPath } from "@/lib/role-briefing.mjs";
import { confirmationPath } from "@/lib/confirmation-path.mjs";

const EDITED_SUFFIX = "-edited";

export function missingDataFolderMessage(): string | null {
  let root: string;
  try {
    root = careerOpsRoot();
  } catch (err) {
    const unsafe = unsafeDataRootMessage(err);
    if (!unsafe) throw err;
    return unsafe;
  }
  return fs.existsSync(root) ? null : dataFolderMissingMessage(root);
}

export type PdfExportFailure = { ok: false; error: string };
export type StudioRenderProgress = { stage: string; label: string; percent: number };

export type StudioLoad =
  | { ok: true; reportNum: string; company: string; file: string; tree: BlockTree; doc: StudioDoc; edits: StudioEdits; stale: boolean; recovered: boolean; hasBase: boolean; pdfExport: PdfExportFailure | null }
  | { ok: false; reason: "no-report" | "no-tailored-cv" | "unreadable-layout" };

type KeywordMatch = { extractKeywords: (report: string) => string[]; keywordCount: (keyword: string, text: string) => number };

async function coreModule<T>(name: string): Promise<T> {
  return import(/* webpackIgnore: true */ pathToFileURL(rootScript(name)).href) as Promise<T>;
}

function reportIdentity(n: string) {
  const file = findReportFile(n);
  if (!file) return null;
  const m = path.basename(file).match(/^(\d+)-(.+?)-\d{4}-\d{2}-\d{2}\.md$/);
  const reportNum = (m?.[1] ?? n).replace(/^0+(?=\d)/, "").padStart(3, "0");
  return { file, reportNum, slug: m?.[2] ?? "" };
}

function originalOf(htmlPath: string) {
  return htmlPath.replace(new RegExp(`${EDITED_SUFFIX}\\.html$`), ".html");
}

/**
 * The tailored HTML for a report: the HTML path recorded in data/pdf-index.tsv
 * when it sits inside output/, or the sibling of the recorded PDF. Only
 * reports without an index row use a filename match. Studio edits the
 * original the tailor wrote.
 */
async function findTailoredHtml(reportNum: string, slug: string): Promise<string | null> {
  const dir = path.join(careerOpsRoot(), "output");
  const indexed = await pdfPathStatusForReport(reportNum);
  if ("html" in indexed && indexed.html) {
    const candidate = originalOf(indexed.html);
    const name = path.basename(candidate).toLowerCase();
    if (name.endsWith(".html") && !name.endsWith(`${EDITED_SUFFIX}.html`) && isRegularContainedFile(candidate, dir)) return candidate;
  }
  if (indexed.status === "found") {
    const sibling = originalOf(indexed.path.replace(/\.pdf$/i, ".html"));
    if (isRegularContainedFile(sibling, dir)) return sibling;
  }
  // An indexed report must not borrow another application's matching HTML
  // when its own files are missing or rejected. Keep guessing for legacy rows only.
  if (indexed.status !== "not-found") return null;
  if (!slug) return null;
  let files: string[];
  try {
    files = fs
      .readdirSync(dir)
      .filter((f) => {
        const name = f.toLowerCase();
        return name.endsWith(".html") && !name.endsWith(`${EDITED_SUFFIX}.html`) && !name.endsWith("-ats.html");
      })
      .filter((f) => matchesTailoredCv(f.toLowerCase(), slug))
      .filter((f) => !mentionsOtherReport(f.toLowerCase(), reportNum))
      .filter((f) => isRegularContainedFile(path.join(dir, f), dir));
  } catch {
    return null;
  }
  const sorted = sortNewestFirst(dir, files);
  return sorted.length ? path.join(dir, sorted[0]) : null;
}

function editsPath(reportNum: string) {
  return path.join(careerOpsRoot(), ".career-ops-web", "cv-studio", `${reportNum}.json`);
}

function companyOf(reportText: string, slug: string) {
  return reportText.match(/^#\s.*?:\s*(.+?)\s+(?:--|—|–)\s+/m)?.[1]?.trim() ?? slug;
}

export async function loadStudio(n: string): Promise<StudioLoad> {
  if (!/^\d+$/.test(n)) return { ok: false, reason: "no-report" };
  const id = reportIdentity(n);
  if (!id) return { ok: false, reason: "no-report" };
  // n is the tracker row; the manifest is keyed by report number, and the two
  // differ once a row is deleted or reports are renumbered (#1733).
  const file = await findTailoredHtml(id.reportNum, id.slug);
  if (!file) return { ok: false, reason: "no-tailored-cv" };

  const html = fs.readFileSync(file, "utf8");
  const tree = parseBlocks(html);
  if (!tree.sections.some((s) => s.items.some((i) => i.bullets.length))) return { ok: false, reason: "unreadable-layout" };

  const reportText = fs.readFileSync(id.file, "utf8");
  const km = await coreModule<KeywordMatch>("keyword-match");
  const keywords = km.extractKeywords(reportText);
  const keywordsIn = (text: string) => keywords.filter((k) => km.keywordCount(k, text) > 0);

  let cvMd = "";
  try {
    cvMd = fs.readFileSync(reportBasePath(careerOpsRoot(), id.reportNum), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
  const base = parseBaseCv(cvMd, await coreModule("lib/cv-markdown"));

  const bulletIds = tree.sections.flatMap((s) => s.items.flatMap((i) => i.bullets.map((b) => b.id)));
  const itemIds = tree.sections.flatMap((s) => s.items.map((i) => i.id));
  const items = new Map(tree.sections.flatMap((s) => s.items.map((i) => [i.id, i] as const)));
  const itemText = (itemId: string) => {
    const item = items.get(itemId)!;
    let out = html.slice(item.start, item.end);
    for (const b of [...item.bullets].reverse()) out = out.slice(0, b.start - item.start) + out.slice(b.end - item.start);
    return htmlText(out);
  };
  let withoutStyle = renderBlocks(tree, { hidden: new Set([...itemIds, ...bulletIds]), order: {}, text: {} });
  // Drop <style> blocks until stable so nested markers cannot leave a live tag.
  for (let prev = null; withoutStyle !== prev; ) {
    prev = withoutStyle;
    withoutStyle = withoutStyle.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "");
  }
  const fixedText = htmlText(withoutStyle);

  const sourceHash = crypto.createHash("sha256").update(html).digest("hex").slice(0, 16);
  const doc = buildStudioDoc({ tree, base, keywords, sourceHash, keywordsIn, itemText, fixedText });

  let raw: unknown = null;
  try {
    raw = JSON.parse(fs.readFileSync(editsPath(id.reportNum), "utf8"));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
  let parsed = parseEdits(raw, sourceHash);
  let recovered = false;
  if (parsed?.stale && raw && typeof raw === "object") {
    const oldHash = (raw as { sourceHash?: unknown }).sourceHash;
    const previous = typeof oldHash === "string" ? parseEdits(raw, oldHash) : null;
    const migrated = previous && !previous.stale ? migrateStudioEdits(previous.edits, doc) : null;
    if (migrated) {
      parsed = { edits: migrated, stale: false };
      recovered = true;
    }
  }
  const { edits, stale } = parsed ?? { edits: emptyEdits(sourceHash), stale: false };
  for (const use of Object.values(edits.use)) {
    if (use.kind === "custom") use.keywords = keywordsIn(use.text);
  }
  // Added roles carry keywords for coverage. Recompute them from the current
  // report so a role saved before a re-evaluation cannot keep stale matches,
  // and drop a role whose experience section no longer exists.
  edits.addedRoles = edits.addedRoles
    .filter((role) => doc.sections.some((section) => section.id === role.sectionId && section.kind === "experience"))
    .map((role) => ({
      ...role,
      keywords: keywordsIn([role.company, role.role, role.period, role.location, ...role.bullets].filter(Boolean).join("\n")),
    }));
  const pdfExport = stale ? null : readPdfExport(raw);
  return { ok: true, reportNum: id.reportNum, company: companyOf(reportText, id.slug), file: path.relative(path.join(careerOpsRoot(), "output"), file).split(path.sep).join("/"), tree, doc, edits, stale, recovered, hasBase: base.entries.length > 0 || base.summary !== null, pdfExport };
}

function readPdfExport(raw: unknown): PdfExportFailure | null {
  const flag = raw && typeof raw === "object" ? (raw as { pdfExport?: { ok?: unknown; error?: unknown } }).pdfExport : null;
  if (flag && flag.ok === false && typeof flag.error === "string" && flag.error.length > 0) return { ok: false, error: flag.error };
  return null;
}

export function saveEdits(reportNum: string, edits: StudioEdits, pdfExport?: PdfExportFailure | null) {
  const file = editsPath(reportNum);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let stored: PdfExportFailure | null = null;
  if (pdfExport === undefined) {
    try {
      stored = readPdfExport(JSON.parse(fs.readFileSync(file, "utf8")));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
  }
  atomicWrite(file, JSON.stringify(withPdfExport(edits, stored, pdfExport), null, 2) + "\n");
}

/** Write the PDF result onto the draft already on disk. A save that landed during the render keeps its edits. */
export function recordPdfExport(reportNum: string, pdfExport: PdfExportFailure | null) {
  const file = editsPath(reportNum);
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    return;
  }
  if (!raw || typeof raw !== "object") return;
  atomicWrite(file, JSON.stringify(withPdfExport(raw, null, pdfExport), null, 2) + "\n");
}

type IndexLock = {
  withPipelineLock?: (
    target: string,
    fn: () => { restored: boolean; reason?: "missing" },
    options?: { timeoutMs?: number; retryMs?: number },
  ) => Promise<{ restored: boolean; reason?: "missing" }>;
};

/** Point Apply back at the full PDF after Reset, when that file is still on disk. */
export async function restoreIndexedFullPdf(reportNum: string): Promise<{ restored: boolean; reason?: "missing" }> {
  const indexPath = await resolvePdfIndexPath();
  if (!indexPath || !fs.existsSync(indexPath)) return { restored: false };
  // generate-pdf.mjs holds this same lock while it rewrites the index.
  const lockFile = path.join(resolveCodeRoot(process.cwd(), process.env), "pipeline-lock.mjs");
  const mod = (await import(/* webpackIgnore: true */ pathToFileURL(lockFile).href)) as IndexLock;
  if (typeof mod.withPipelineLock !== "function") throw new Error("pipeline-lock.mjs has no withPipelineLock");
  const timeoutMs = Number(process.env.CAREER_OPS_WEB_LOCK_TIMEOUT_MS) || 5_000;
  return mod.withPipelineLock(indexPath, () => {
    const text = fs.readFileSync(indexPath, "utf8");
    const root = careerOpsRoot();
    const outputDir = path.resolve(root, "output");
    const result = restoreFullPdfIndex(text, reportNum, (rel) => {
      const abs = path.resolve(root, rel);
      return abs.startsWith(`${outputDir}${path.sep}`) && isRegularContainedFile(abs, outputDir);
    });
    if (!result.restored) return { restored: false, reason: result.reason };
    atomicWrite(indexPath, result.text.endsWith("\n") ? result.text : `${result.text}\n`);
    return { restored: true };
  }, { timeoutMs, retryMs: 50 });
}

export async function keywordsInText(n: string, text: string): Promise<string[] | null> {
  const id = reportIdentity(n);
  if (!id) return null;
  const km = await coreModule<KeywordMatch>("keyword-match");
  return km.extractKeywords(fs.readFileSync(id.file, "utf8")).filter((k) => km.keywordCount(k, text) > 0);
}

type VerifyCvFacts = {
  verifyFacts: (text: string, opts: { sourcePaths: string[]; configPath: string }) => Parameters<typeof unsupportedClaims>[0];
  auditClaims: (text: string, sourceText: string) => Parameters<typeof unsupportedClaims>[1];
};

type CvVoice = {
  voiceIssues: (generated: string, source: string) => { kind: string; value: string }[];
  voiceDashWarning: (issues: { kind: string; value: string }[], label?: string) => string | null;
  candidateOwnWords: (root: string) => string;
};

/**
 * The extra files the save gate trusts for one report, in one place: the
 * vacancy briefing, the candidate's confirmation, the report's own base
 * history and the pre-edit tailored HTML. generate-pdf.mjs adds cv.md and
 * article-digest.md itself, so both are omitted here.
 */
function factSourcesForReport(root: string, reportNum: string, baseHtml: string | null): string[] {
  return studioRenderSources({
    evidence: roleBriefingPath(root, reportNum),
    confirmation: confirmationPath(root, reportNum),
    baseDocument: reportBaseDocument(root, reportNum),
    baseHtml,
    isContainedFile: (file) => isRegularContainedFile(file, path.join(root, "output")),
  });
}

/** Claims and stock wording that discard a rewrite, plus a long-dash warning that does not. */
export async function unsupportedRewriteClaims(
  text: string,
  bulletText: string,
  summary = false,
  options: { reportNum?: string; reportFile?: string } = {},
): Promise<{ claims: string[]; warning: string | null }> {
  const root = careerOpsRoot();
  const { verifyFacts, auditClaims } = await coreModule<VerifyCvFacts>("verify-cv-facts");
  const voice = await coreModule<CvVoice>("cv-voice");
  const cvPath = path.join(root, "cv.md");
  // The same evidence the save gate uses, so a rewrite the Studio offers is
  // not rejected on save and a true rewrite is not rejected here. Without the
  // report's own base, a documented base bullet is checked against cv.md from
  // a different role family.
  const baseHtml = options.reportNum && options.reportFile
    ? path.join(root, "output", options.reportFile)
    : null;
  const extraSources = options.reportNum ? factSourcesForReport(root, options.reportNum, baseHtml) : [];
  // Checked as the list item it will render as: the PDF gate anchors each
  // <li> to its source bullet (bullet drift, #1411), and a bare string is not
  // a list item, so a rewrite that changed the verb would pass here and then
  // block the render on save.
  const html = summary ? `<p>${escapeHtml(text)}</p>` : `<ul><li>${escapeHtml(text)}</li></ul>`;
  const cv = verifyFacts(html, {
    sourcePaths: [cvPath, path.join(root, "article-digest.md"), ...extraSources],
    configPath: path.join(root, "config", "cv-facts.json"),
  });
  // Wording evidence matches the save gate: cv.md plus the render's extra
  // sources. The tailored bullet is not the candidate's own words; the fact
  // audit below stays on this bullet.
  const voiceText = [cvPath, ...extraSources]
    .flatMap((file) => {
      try {
        return [fs.readFileSync(file, "utf8")];
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
        return [];
      }
    })
    .join("\n");
  const issues = voice.voiceIssues(text, `${voiceText}\n${voice.candidateOwnWords(root)}`);
  const tells = issues.filter((issue) => issue.kind === "banned-phrase").map((issue) => issue.value);
  const claims = [...new Set([...unsupportedClaims(cv, auditClaims(text, bulletText)), ...tells])];
  return { claims, warning: voice.voiceDashWarning(issues) };
}

export type RenderOutcome = { ok: true; pdf: string; indexed: boolean; warnings: string[]; edits: StudioEdits; verdict?: { score: string; decision: string } } | { ok: false; error: string };

function profileConfirmsUkWorkAuthorisation(root: string) {
  try {
    const profile = fs.readFileSync(path.join(root, "config", "profile.yml"), "utf8");
    return /authorized_in:\s*\n(?:\s+-[^\n]*\n)*\s+-?\s*["']?United Kingdom["']?/i.test(profile)
      && /^\s*needs_sponsorship:\s*false\s*$/mi.test(profile);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return false;
  }
}

function cvSupportsAnalyticalProfessionRoute(root: string) {
  try {
    const cv = fs.readFileSync(path.join(root, "cv.md"), "utf8");
    return /\bBSc\b/i.test(cv)
      && /commissioned survey research|survey analysis/i.test(cv)
      && /evaluation frameworks|programme evaluation/i.test(cv);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return false;
  }
}

function refreshEvaluationAfterSave(load: Extract<StudioLoad, { ok: true }>, keywords: string[], total: number) {
  const reportFile = findReportFile(load.reportNum);
  if (!reportFile) return null;
  const original = fs.readFileSync(reportFile, "utf8");
  const refreshed = refreshReportForCompleteCoverage(original, {
    present: keywords.length,
    total,
    keywords,
    workAuthorized: profileConfirmsUkWorkAuthorisation(careerOpsRoot()),
    professionEligible: cvSupportsAnalyticalProfessionRoute(careerOpsRoot()),
  });
  if (!refreshed.changed || !refreshed.score || !refreshed.decision) return null;

  const trackerFile = resolveTrackerPath(careerOpsRoot());
  const tracker = fs.readFileSync(trackerFile, "utf8");
  const nextTracker = updateTrackerScore(tracker, load.reportNum, refreshed.score);
  atomicWriteWithBackup(reportFile, refreshed.markdown);
  if (nextTracker !== tracker) atomicWriteWithBackup(trackerFile, nextTracker);
  return { score: refreshed.score, decision: refreshed.decision };
}

/**
 * Write the edited CV beside the original and render it through the same
 * generate-pdf.mjs the pdf flow uses, so the fact gate runs on every edit and
 * data/pdf-index.tsv points Apply at the edited PDF. `indexed` is false when
 * the render succeeded but the index still names another PDF.
 */
export async function renderEditedPdf(
  load: Extract<StudioLoad, { ok: true }>,
  edits: StudioEdits,
  options: { onProgress?: (progress: StudioRenderProgress) => void; save?: boolean } = {},
): Promise<RenderOutcome> {
  const root = careerOpsRoot();
  const progress = (stage: string, label: string, percent: number) => options.onProgress?.({ stage, label, percent });
  progress("preparing", "Preparing the full CV", 5);
  let finalEdits = edits;
  let resolved = resolveStudio(load.doc, finalEdits);
  let sourceHtml = renderBlocks(load.tree, resolved.view, { added: resolved.added, roles: resolved.roles });
  let html = sourceHtml;
  const outDir = path.join(root, "output");
  const editedStem = path.join(outDir, load.file.replace(/\.html$/i, EDITED_SUFFIX));
  const editedHtml = `${editedStem}.html`;
  const editedPdf = `${editedStem}.pdf`;
  const previousHtml = fs.existsSync(editedHtml) ? fs.readFileSync(editedHtml, "utf8") : null;
  atomicWrite(editedHtml, html);
  // The HTML builder declares the sheet through its body width. A plain
  // template may have no @page size rule until the PDF renderer adds it.
  const format = /(?:\bsize:\s*a4\b|\bmax-width:\s*210mm\b)/i.test(html) ? "a4" : "letter";
  const coreRoot = resolveCodeRoot(process.cwd(), process.env);
  // What this re-render trusts: the vacancy briefing, the candidate's
  // confirmation, the report's base CV history, and the base tailored HTML
  // Studio loaded. The base document is why a bullet from that history (the
  // 013 BA/PMO base, say) is not re-litigated against campaign cv.md alone.
  // The policy lives in render-sources.mjs so it can be tested without
  // spawning a render.
  const sources = factSourcesForReport(root, load.reportNum, path.join(outDir, load.file));
  progress("validating", "Validating facts and page count", 18);
  let render = await spawnGeneratePdf({ spawnFn: spawn, execPath: process.execPath, coreRoot, dataRoot: root, html: editedHtml, finalPdf: editedPdf, format, reportNum: load.reportNum, sources });
  const trimWarnings: string[] = [];

  const overflowMessage = () => /CV is \d+ pages?; the allowed maximum is \d+ pages?\./.exec(render.stderr)?.[0] ?? null;
  const removeOverflowDraft = () => {
    const draft = OVERFLOW_DRAFT_RE.exec(render.stderr)?.[1];
    if (draft && path.dirname(path.resolve(draft)) === outDir) fs.rmSync(path.resolve(draft), { force: true });
  };

  for (let density = 1; !render.delivered && density <= 2; density++) {
    const over = overflowMessage();
    if (!over) break;
    progress("compressing", density === 1 ? "Tightening spacing while keeping every role" : "Applying the compact two-page layout", density === 1 ? 38 : 55);
    removeOverflowDraft();
    html = compactStudioHtml(sourceHtml, density);
    atomicWrite(editedHtml, html);
    render = await spawnGeneratePdf({ spawnFn: spawn, execPath: process.execPath, coreRoot, dataRoot: root, html: editedHtml, finalPdf: editedPdf, format, reportNum: load.reportNum, sources });
    if (render.delivered) trimWarnings.push(`${over} Compressed the print layout to retain the full experience evidence.`);
  }

  for (let attempt = 1; !render.delivered && attempt <= MAX_TRIM_ATTEMPTS; attempt++) {
    const over = overflowMessage();
    if (!over) break;
    const trimmed = trimStudioEdits(load.doc, edits, attempt);
    if (!trimmed.removed.length) break;
    progress("balancing", `Balancing role detail, pass ${attempt} of ${MAX_TRIM_ATTEMPTS}`, 65 + attempt * 7);
    finalEdits = trimmed.edits;
    resolved = resolveStudio(load.doc, finalEdits);
    sourceHtml = renderBlocks(load.tree, resolved.view, { added: resolved.added, roles: resolved.roles });
    html = compactStudioHtml(sourceHtml, 2);
    removeOverflowDraft();
    atomicWrite(editedHtml, html);
    render = await spawnGeneratePdf({ spawnFn: spawn, execPath: process.execPath, coreRoot, dataRoot: root, html: editedHtml, finalPdf: editedPdf, format, reportNum: load.reportNum, sources });
    trimWarnings.push(`${over} Balanced the CV to fit (pass ${attempt}): removed ${trimmed.removed.length} lower-priority bullet(s) while retaining at least three substantive bullets in each established role.`);
  }
  // The same candidate-confirmed evidence repair the PDF flow uses. Studio
  // edits can introduce a phrase cv.md does not contain; when this report has
  // an explicit confirmation, record the allowed claims and retry once.
  if (!render.delivered && /Fact check failed/i.test(render.stderr)) {
    const repair = await repairConfirmedFactBlockers({
      coreRoot,
      dataRoot: root,
      reportNum: load.reportNum,
      html: fs.readFileSync(editedHtml, "utf8"),
      failure: render.stderr,
      baseHtml: path.join(outDir, load.file),
    });
    if (repair.error) trimWarnings.push(repair.error);
    if (repair.repaired) {
      trimWarnings.push(...repair.warnings);
      render = await spawnGeneratePdf({ spawnFn: spawn, execPath: process.execPath, coreRoot, dataRoot: root, html: editedHtml, finalPdf: editedPdf, format, reportNum: load.reportNum, sources });
    }
  }
  // A render over a warn-only page budget exits 0 but leaves nothing at
  // editedPdf (the PDF went to a sibling .overflow.pdf draft, #6377), so the
  // exit code alone would keep an HTML and mark the tracker ready for a PDF
  // that was never written. Delivery is the file landing, same as the pdf run.
  if (!render.delivered) {
    if (previousHtml === null) fs.rmSync(editedHtml, { force: true });
    else atomicWrite(editedHtml, previousHtml);
    return { ok: false, error: undeliveredRenderError(render, editedPdf) };
  }
  const warnings = [...trimWarnings, ...render.stderr.split("\n").map((l: string) => l.trim()).filter(Boolean)];
  // The save route writes the draft only after a successful render, and only
  // when no newer autosave landed during it. Other callers keep the default.
  if (options.save !== false) saveEdits(load.reportNum, finalEdits);
  progress("indexing", "Saving the PDF for Apply", 92);
  const mark = await markTrackerReady({ spawnFn: spawn, execPath: process.execPath, coreRoot: resolveCodeRoot(process.cwd(), process.env), dataRoot: root, reportNum: load.reportNum });
  if (!mark.ok) warnings.push(`PDF rendered, but the tracker's PDF column was not updated${mark.data?.error ? `: ${mark.data.error}` : "."}`);
  const verdict = refreshEvaluationAfterSave(load, resolved.coverage.present, resolved.coverage.present.length + resolved.coverage.missing.length);
  const index = await pdfPathStatusForReport(load.reportNum);
  progress("complete", "CV ready for your application", 100);
  return { ok: true, pdf: path.basename(editedPdf), indexed: index.status === "found" && index.path === path.resolve(editedPdf), warnings, edits: finalEdits, ...(verdict ? { verdict } : {}) };
}
