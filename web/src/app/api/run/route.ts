// Both spawners are needed here, and the distinction matters: the agent CLI goes
// through spawnHeadlessCli (which closes stdin so `codex exec` can't hang waiting
// on it, #2085), while the PDF render is a plain Node child process with no CLI
// sandbox in the way (#2172) and so passes `spawn` itself to renderAndMarkPdf.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { cliSubstitutionNotice, cliUnavailableError, resolveCliOrFallback } from "@/lib/clis";
import { localISODate } from "@/lib/followups";
import { accumulateTokens, createAgentTextJoiner, isFatalGenericStderr, killMsForKind, noOutputError, timeoutMessage } from "@/lib/run-cli-support.mjs";
import { spawnHeadlessCli } from "@/lib/spawn-cli.mjs";
import { cosSessionSignal, cosTokensForRun } from "@/lib/cos-usage.mjs";
import { careerOpsRoot, readMemory, findReportFile, readInbox, readScanDates, readLanguageConfig } from "@/lib/career-ops";
import { resolveCodeRoot } from "@/lib/core/code-root.mjs";
import { dataFolderMissingMessage, unsafeDataRootMessage } from "@/lib/core/data-root.mjs";
import { resolvePdfPaths, type PdfPaths } from "@/lib/pdf-paths.mjs";
import { renderAndMarkPdf, writeCvHtml, pdfRunOutcome } from "@/lib/pdf-render.mjs";
import { materializeTailoredCv, withSharedPdfPath } from "@/lib/cv-from-json.mjs";
import { trimCvPayload } from "@/lib/cv-trim.mjs";
import { saveBuiltCv } from "@/lib/pdf-run-save.mjs";
import { retrieveRoleBriefing, writeRoleBriefing } from "@/lib/role-briefing.mjs";
import { confirmationPath } from "@/lib/confirmation-path.mjs";
import { reportBaseDocument } from "@/lib/cv-studio/base-cv.mjs";
import { createCvEnvelopeFilter } from "@/lib/cv-envelope.mjs";
import { createReportEnvelopeFilter } from "@/lib/report-envelope.mjs";
import { persistEvaluation, evaluateRunOutcome, evaluationOutcomeEvent } from "@/lib/report-persist.mjs";
import { postingUrlFromJdText } from "@/lib/posting-url-from-jd.mjs";
import { buildPrompt, isShellSafeCompanyName } from "@/lib/run-prompts.mjs";
import { isTruncatedJd, prefetchJd } from "@/lib/jd-prefetch.mjs";
import { CSJ_PASTE_MESSAGE, prepareCsjPosting } from "@/lib/csj-posting";
import { isLocalInput, isWorkerReadLocalCapture, matchingCaptureRef, readLocalJd } from "@/lib/jd-local.mjs";
import { runCoreCli } from "@/lib/core-cli";
import { parseCoverRequest } from "@/lib/cover-brief.mjs";
import { capabilitiesFor } from "@/lib/worker-capabilities.mjs";
import { fencingReport, isCliAllowedForCapabilities } from "@/lib/cli-fencing.mjs";
import { claudeCliArgs } from "@/lib/claude-invocation.mjs";
import { resolveCvTemplate, resolveUserTemplatesDir } from "@/lib/core/cv-template.mjs";
import { getProfilePath, profileRef } from "@/lib/core/profile-path.mjs";
import { readPageFormatSetting, resolveRenderPageFormat, type PageFormatSetting } from "@/lib/core/page-format.mjs";
import { acquireTrackerWrite, releaseTrackerWrite } from "@/lib/core/run-registry";
import { createRunFinalizer } from "@/lib/run-finalizer.mjs";
import { readJsonObject } from "@/lib/json-body";
import { writeEvaluationInstructions } from "@/lib/evaluation-instructions-file.mjs";
import { spillOversizedPrompt } from "@/lib/oversized-prompt.mjs";
import { evaluationReportTemplate, evaluationScoringInstructions, machineSummarySchema, parseEvaluationOptions, selectedEvaluationInstructions } from "@/lib/evaluation-options.mjs";
import { promptBudgetError } from "@/lib/prompt-budget.mjs";
import { parseEvaluationPosting } from "@/lib/evaluation-posting.mjs";
import { readRoleContext, savedPosting } from "@/lib/role-context";
import { createPostingKeeper } from "@/lib/posting-keeper.mjs";
import { alreadyEvaluatingMessage, claimEvaluation, isEvaluationActive } from "@/lib/active-evaluations.mjs";
import { activeRunStatus, beginActiveRun } from "@/lib/active-runs.mjs";
import { safeRunId, verdictOf, writeRunLog } from "@/lib/run-log.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 800; // a real oferta evaluation / pdf-mode CV tailoring + render is heavy and multi-step

/** A run that ended without a report says what was kept of its posting. */
function withKeptNote(obj: unknown, note: string): unknown {
  const ev = obj as { type?: string; msg?: unknown; message?: unknown };
  if (note && ev.type === "error" && typeof ev.msg === "string") return { ...ev, msg: `${ev.msg} ${note}` };
  if (note && ev.type === "gated" && typeof ev.message === "string") return { ...ev, message: `${ev.message} ${note}` };
  return obj;
}

// Is this run still going? A page whose stream dropped asks before it says so.
export async function GET(req: Request) {
  const runId = safeRunId(new URL(req.url).searchParams.get("runId"));
  const root = careerOpsRoot();
  const status = activeRunStatus(root, runId);
  if (status.active) return Response.json(status);
  return Response.json({ active: isEvaluationActive(root, runId) });
}

export async function POST(req: Request) {
  const body = await readJsonObject<{ kind?: string; input?: string; cliId?: string; brief?: unknown; evaluationSections?: unknown; ats?: unknown; jobDescription?: unknown; runId?: unknown; title?: unknown; page?: unknown; reevaluate?: unknown }>(req);
  if (!body) return new Response(JSON.stringify({ error: "bad json" }), { status: 400 });
  const { kind = "evaluate", cliId: requestedCliId, brief } = body;
  const runId = safeRunId(body.runId) || `job-${Date.now()}-server`;
  const evaluation = kind === "evaluate" ? parseEvaluationOptions(body.evaluationSections) : undefined;
  if (evaluation && !evaluation.ok) return Response.json({ error: evaluation.error }, { status: 400 });
  // Score a tracked role again from its saved advert and the context the candidate
  // saved for it. The server reads both, so a page cannot swap in another advert.
  const reevaluate = kind === "evaluate" && typeof body.reevaluate === "string" ? body.reevaluate : "";
  let candidateContext = "";
  if (reevaluate) {
    let context: string | null;
    try {
      context = readRoleContext(reevaluate);
    } catch {
      return Response.json({ error: "The saved context could not be read. No AI run was started." }, { status: 500 });
    }
    const saved = context === null ? null : savedPosting(reevaluate);
    if (!saved) return Response.json({ error: "This role has no saved job description to score again. Paste the advert into the Job description box on Today." }, { status: 422 });
    if (isTruncatedJd(saved.description)) {
      return Response.json({ error: "The saved job description was cut short when it was archived, so it was not scored again. Paste the whole posting on Today. No AI run was started." }, { status: 422 });
    }
    candidateContext = context ?? "";
    body.input = saved.url;
    body.jobDescription = saved.description;
  }
  // A local:jds/{file} input is an archive reference, not a URL: jd-local.mjs
  // owns its validation and reads it further down. Running the Today form's
  // URL/paste parser first would reject every saved paste before that read.
  // A re-evaluate reads the report's saved advert server-side, so the Today
  // form's 60,000-character paste cap does not apply to it either.
  const posting = kind === "evaluate" && !reevaluate && !isLocalInput(body.input) ? parseEvaluationPosting(body.input, body.jobDescription) : undefined;
  if (posting && !posting.ok) return Response.json({ error: posting.error }, { status: 400 });
  let input = posting?.url ?? body.input ?? "";
  // A re-evaluate (and a local archive) skips the parser above, so keep the
  // description the request already carries instead of dropping it with posting.
  let jobDescription = posting?.description ?? (kind === "evaluate" && typeof body.jobDescription === "string" ? body.jobDescription : undefined);
  // Civil Service Jobs: the advert's stable link, and the pasted page's key
  // fields lifted into a header (core csj-advert.mjs). Other postings pass through.
  const csj = kind === "evaluate" ? await prepareCsjPosting(input, jobDescription, req.signal) : null;
  if (csj?.csj) {
    input = csj.url;
    jobDescription = csj.description;
  }
  // Keep the posting before anything below can refuse or fail the run.
  const keeper = createPostingKeeper(runCoreCli);
  // A re-evaluate works from the advert already archived with its report: the
  // report is the durable copy, so never write a second jds/ capture or a
  // "saved" note for it.
  if (reevaluate) keeper.alreadyKept();
  let userRootOk = false;
  // Held until the worker and its report save finish, page or no page.
  let claim: { release: () => void } | null = null;
  let runActivity: ReturnType<typeof beginActiveRun> | null = null;
  let workerStarted = false;
  const respond = async (run: () => Promise<Response>): Promise<Response> => {
    let res: Response;
    try {
      res = await run();
    } finally {
      if (!workerStarted) claim?.release();
    }
    // Refused before a worker started: keep at least the link, and say so.
    if (kind !== "evaluate" || res.ok || !userRootOk) return res;
    // A local:jds/… reference is already an archive, not a URL to keep.
    if (!keeper.kept && input && !isLocalInput(input)) await keeper.keepLink(input);
    if (!keeper.note || res.status === 499) return res;
    const refusal = await res.json().catch(() => null);
    if (!refusal || typeof refusal.error !== "string") return Response.json({ error: keeper.note }, { status: res.status });
    return Response.json({ ...refusal, error: `${refusal.error} ${keeper.note}` }, { status: res.status });
  };
  return respond(async () => {
  if ((!input && !jobDescription) || !requestedCliId) {
    return new Response(JSON.stringify({ error: "input and cliId required" }), { status: 400 });
  }
  let userData: string;
  try {
    userData = careerOpsRoot();
  } catch (err) {
    const unsafe = unsafeDataRootMessage(err);
    if (!unsafe) throw err;
    return new Response(JSON.stringify({ error: unsafe }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }
  if (!fs.existsSync(userData)) {
    return new Response(JSON.stringify({ error: dataFolderMissingMessage(userData) }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }
  userRootOk = true;
  const pastedCapture = kind === "evaluate" && jobDescription && !isLocalInput(input) && !reevaluate
    ? await keeper.keepText(input, jobDescription)
    : null;
  const resolved = resolveCliOrFallback(requestedCliId);
  if (!resolved) {
    return new Response(JSON.stringify(cliUnavailableError(requestedCliId)), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  }
  const { spec, binPath } = resolved;
  // The CLI actually running: fencing, capabilities and argv below are keyed on it.
  const cliId = spec.id;
  const substitution = cliSubstitutionNotice(resolved);
  const capabilities = capabilitiesFor(kind);
  if (!isCliAllowedForCapabilities(cliId, capabilities, kind)) {
    const error = capabilities.writes
      ? `CLI '${cliId}' cannot run write-capable worker '${kind}' without a verified permission adapter.`
      : `CLI '${cliId}' cannot run worker '${kind}': it cannot be kept from running shell commands.`;
    return new Response(
      JSON.stringify({ error }),
      { status: 400, headers: { "Content-Type": "application/json" } },
    );
  }

  // These run the REAL core (modes/scripts), not just data — fail clearly if the
  // root is incomplete instead of faking it.
  // The precondition must check the file the prompt will actually read. Pinning
  // it to modes/oferta.md meant a configured market passed a check on a file the
  // run never opens, and would have missed a market dir with no evaluation mode.
  const lang = readLanguageConfig();
  const needsScript: Record<string, string> = { evaluate: lang.evalModeFile, "fix-portal": "verify-portals.mjs", pdf: "generate-pdf.mjs", cover: "modes/cover.md" };
  const required = needsScript[kind];
  // Scripts and system modes live in the code checkout, which on a split-layout
  // install is not the data root (cv.md, reports/ and output stay under that).
  const codeRoot = resolveCodeRoot(process.cwd(), process.env);
  // CAREER_OPS_ROOT is runtime user data, not a build input. Tracing this
  // dynamic path would copy the whole web project into every server bundle.
  const requiredPath = required
    ? path.join(/* turbopackIgnore: true */ codeRoot, required)
    : "";
  if (required && !fs.existsSync(/* turbopackIgnore: true */ requiredPath)) {
    return new Response(
      JSON.stringify({
        error: `This needs a complete career-ops checkout (${required}). The career-ops code checkout is incomplete — point CAREER_OPS_CODE_ROOT at a full checkout.`,
      }),
      { status: 400, headers: { "Content-Type": "application/json" } },
    );
  }

  // Assemble selected canonical instructions before any extraction or model call.
  // Omitted work never becomes part of the worker's evaluation instructions.
  let evaluationInstructions: string | null = null;
  const cosEvaluation = kind === "evaluate" && cliId === "cos";
  if (evaluation?.ok && !evaluation.full) {
    try {
      // modes/ and batch/ are system files: they live in the code checkout.
      const root = codeRoot;
      evaluationInstructions = selectedEvaluationInstructions({
        mode: fs.readFileSync(/* turbopackIgnore: true */ requiredPath, "utf8"),
        canonicalMode: fs.readFileSync(/* turbopackIgnore: true */ path.join(root, "modes/oferta.md"), "utf8"),
        shared: fs.readFileSync(/* turbopackIgnore: true */ path.join(root, "modes/_shared.md"), "utf8"),
        batch: fs.readFileSync(/* turbopackIgnore: true */ path.join(root, "batch/batch-prompt.md"), "utf8"),
        sections: evaluation.sections,
        hasUrl: !jobDescription && !isLocalInput(input),
      });
    } catch (error) {
      console.error("[career-ops] Failed to load focused evaluation instructions:", error);
      return Response.json({ error: "Could not load the selected evaluation instructions. No AI run was started." }, { status: 422 });
    }
  }

  // fix-portal's prompt puts this straight into a shell command the agent runs, and
  // a company name can arrive from a public ATS listing rather than the user's own
  // typing. Refuse rather than sanitize: a silently rewritten name would repair the
  // wrong portal.
  if (kind === "fix-portal" && !isShellSafeCompanyName(input)) {
    return new Response(
      JSON.stringify({ error: "That company name has characters I can't safely pass to the portal checker — rename it in portals.yml first." }),
      { status: 400, headers: { "Content-Type": "application/json" } },
    );
  }

  // An A–F score is meaningless without a CV to score against — the CLI would
  // hallucinate a fit narrative and still emit a VERDICT. Require cv.md first.
  if ((kind === "evaluate" || kind === "pdf" || kind === "cover") && !fs.existsSync(path.join(careerOpsRoot(), "cv.md"))) {
    return new Response(
      JSON.stringify({ error: "Add your CV first so I can score this against you — drop it on the home page." }),
      { status: 400, headers: { "Content-Type": "application/json" } },
    );
  }

  // A pasted job description is evaluated from its archive under jds/ (#7854):
  // the text is read here, behind the reference and file checks in
  // jd-local.mjs, and handed to the worker inline, so nothing is fetched. A
  // plain PDF or HTML capture reference keeps its existing path: it is the run
  // input, and the worker reads that file itself, as before. Any other `local:`
  // input is refused before a worker or a tracker guard exists.
  const localJd = kind === "evaluate" && isLocalInput(input) && !isWorkerReadLocalCapture(input) ? readLocalJd(careerOpsRoot(), input) : null;
  if (localJd && !localJd.ok) {
    return Response.json({ error: localJd.error }, { status: 400 });
  }
  // The same guard a prefetched JD gets below: text that carries the cut-off
  // marker is not a whole posting, so it is not scored as one.
  if (localJd && isTruncatedJd(localJd.text)) {
    return Response.json({ error: "This job description says it was cut short (it contains \"[Job description truncated here:\"), so it was not scored. Paste the whole posting and try again. No AI run was started." }, { status: 422 });
  }
  // The archive already holds the posting. Mark it kept so a later refusal does
  // not try to save the local:jds/… reference as a URL and report a save failure.
  if (localJd) keeper.alreadyKept();

  const today = localISODate();

  // Precompute deterministic scratch + final paths so the agent never chooses
  // its own filenames — the backend owns naming, writing (#2185) and rendering
  // (#2172). Nothing is cleared first: writeCvHtml rewrites the HTML
  // from this run's freshly parsed envelope before any render, and the agent is
  // no longer told these paths, so a stale file cannot survive into a render.
  let pdfPaths: PdfPaths | undefined;
  if (kind === "pdf") {
    const pathsResult = resolvePdfPaths(input, today, careerOpsRoot(), findReportFile);
    if (!pathsResult.ok) {
      return new Response(JSON.stringify({ error: pathsResult.error }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }
    pdfPaths = pathsResult.paths;
  }

  const coverRequest = kind === "cover" ? parseCoverRequest({ input, brief, root: careerOpsRoot(), findReportFile }) : undefined;
  if (coverRequest && !coverRequest.ok) {
    return new Response(JSON.stringify({ error: coverRequest.error }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  // Resolve the posting date HERE rather than asking the agent for it. The
  // scanner already wrote it from the provider's own `offer.postedAt`, so this
  // copies a recorded value instead of inviting a guess — and modes/oferta.md is
  // explicit that a guessed date is worse than an absent one (the POSTED column
  // renders absent as `—`, a wrong date as a fresh req). Unknown URL → undefined
  // → report-persist writes no segment at all.
  const postedAt =
    kind === "evaluate"
      ? readInbox().find((j) => j.url === input)?.postedAt ?? readScanDates().get(input)
      : undefined;
  // Which CV template the worker fills. Resolved HERE, for the same reason `lang`
  // is: the worker has no Bash (#2172), so it cannot run cv-templates.mjs and the
  // prompt used to name the base template outright, silently ignoring cv.template
  // (#4034). Only pdf fills a template, so nothing else pays for the lookup.
  // The root is passed, not re-derived: a relative CAREER_OPS_PROFILE resolves
  // against it, and `process.cwd()` here is `<core>/web` (see cv-template.mjs).
  // The data root goes in too: a template from the core's user layer (#5777) lives
  // there, so it is named relative to the worker's cwd, not the checkout.
  const dataRoot = kind === "pdf" ? careerOpsRoot() : undefined;

  const cvTemplate = dataRoot
    ? await resolveCvTemplate(codeRoot, dataRoot)
    : undefined;

  const userTemplatesDir = dataRoot
    ? await resolveUserTemplatesDir(codeRoot, dataRoot)
    : undefined;
  // The profile's page_format, read once HERE: the prompt names the marker
  // before the run, and the render below reuses this stance instead of reading
  // the profile again.
  // The web used to let the agent pick, which overrode a4/letter and never
  // reached auto.
  const pageFormat: PageFormatSetting | undefined = dataRoot
    ? await readPageFormatSetting(codeRoot, getProfilePath(dataRoot))
    : undefined;

  // Retrieval for this application: the handful of documented roles that fit
  // the vacancy, ranked offline with BM25 over data/role-library (kept in sync
  // with the JOB ROLES folder by `role-library.mjs --import-dir`). The briefing
  // goes into the tailoring prompt, and the same text is written as a fact-gate
  // source so the documented tasks the CV adopts are checked against the entry
  // they came from rather than rejected as new claims. A failure here is a
  // degraded prompt, never a failed run: the CV still tailors from cv.md.
  let roleBriefing = "";
  let jobTitle = "";
  let roleBriefingSource: string | null = null;
  let confirmedTaskSource: string | null = null;
  if (dataRoot && pdfPaths) {
    // The confirmation file is prompt evidence in step 1a whether or not role
    // retrieval succeeds, so its fact-gate source must not depend on that try.
    const confirmed = confirmationPath(dataRoot, pdfPaths.reportNum);
    if (fs.existsSync(confirmed)) confirmedTaskSource = confirmed;
    try {
      const briefing = await retrieveRoleBriefing({
        reportFile: path.resolve(dataRoot, pdfPaths.reportFile),
        dataRoot,
        coreRoot: codeRoot,
      });
      roleBriefing = briefing.text;
      jobTitle = briefing.title;
      roleBriefingSource = writeRoleBriefing({ dataRoot, reportNum: pdfPaths.reportNum, text: briefing.text });
      if (briefing.errors.length) console.warn(`role retrieval: ${briefing.errors.slice(0, 3).join('; ')}`);
    } catch (error) {
      console.warn(`role retrieval skipped: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  // Hold the tracker guard through evaluation persistence / PDF marking. Build
  // the prompt inside the same try so preparation failures release it too. It is
  // taken before the JD prefetch, so a row delete cannot land in that window.
  if (kind === "evaluate") {
    const claimed = claimEvaluation({ root: careerOpsRoot(), url: input, jobDescription, runId });
    if (!claimed.ok) {
      const message = alreadyEvaluatingMessage(claimed.startedAt);
      return new Response(`${JSON.stringify({ type: "status", label: message })}\n${JSON.stringify({ type: "done", tokens: 0 })}\n`, {
        status: 200,
        headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" },
      });
    }
    claim = claimed;
  }
  const writeToken = kind === "evaluate" || kind === "pdf" ? acquireTrackerWrite() : null;
  let child;
  const instructionFiles: ReturnType<typeof writeEvaluationInstructions>[] = [];
  const cleanupInstructions = () => instructionFiles.forEach((file) => file.cleanup());
  // Long canonical sections stay verbatim in the worker's data root. Keep the
  // smaller sections inline so CoS never needs to read the entire mode file.
  const compactExcerpt = (text: string) => {
    if (text.length <= 8_000) return text;
    const file = writeEvaluationInstructions(userData, text);
    instructionFiles.push(file);
    return `Read ${JSON.stringify(file.file)} in small contiguous chunks through the end and follow the complete excerpt at this point in the instructions.`;
  };
  let spill: ReturnType<typeof spillOversizedPrompt> | undefined;
  try {
    // Read the JD here, not in the worker: WebFetch drops script content, so a
    // board that renders its JD from script data looks like an empty shell to the
    // worker and the run ends as "Needs review" on a live posting. null (plain
    // boards, any miss) leaves the worker on its WebFetch path.
    if (kind === "evaluate" && !jobDescription && !localJd && !isLocalInput(input)) {
      const capture = await runCoreCli("capture-jd", ["--find", input, "--browser-text"], { signal: req.signal });
      if (capture.code === 0 && capture.stdout.trim()) {
        const saved = parseEvaluationPosting(input, capture.stdout);
        if (saved.ok) {
          jobDescription = saved.description;
          keeper.alreadyKept();
        }
      }
    }
    // A CSJ link alone cannot be read (human check page), so ask for the paste now
    // instead of letting the worker fail on the check page.
    if (kind === "evaluate" && !jobDescription && !localJd && csj?.csj) {
      if (writeToken !== null) releaseTrackerWrite(writeToken);
      return Response.json({ error: CSJ_PASTE_MESSAGE }, { status: 422 });
    }
    const prefetch = kind === "evaluate" && !jobDescription && !localJd ? await prefetchJd(input, runCoreCli, req.signal) : null;
    // Read from the posting: keep it too. Nothing readable: keep the link.
    if (kind === "evaluate" && !jobDescription && !localJd && input) {
      if (prefetch?.text && !isTruncatedJd(prefetch.text)) await keeper.keepText(input, prefetch.text, { fetched: true });
      if (!keeper.kept) await keeper.keepLink(input);
    }
    const guarded = jobDescription ? await runCoreCli("posting-guard", ["--text"], { input: jobDescription, signal: req.signal }) : null;
    // The caller went away while the JD was being read: do not start a worker for nobody.
    if (req.signal.aborted) {
      if (writeToken !== null) releaseTrackerWrite(writeToken);
      return new Response(null, { status: 499 });
    }
    const textMarker = "\n--- text ---\n";
    const textStart = guarded?.stdout.indexOf(textMarker) ?? -1;
    const pastedJd = guarded?.code === 0 && textStart >= 0 ? guarded.stdout.slice(textStart + textMarker.length).trim() : null;
    if (jobDescription && !pastedJd) {
      if (writeToken !== null) releaseTrackerWrite(writeToken);
      return Response.json({ error: "Could not prepare the pasted job description. No AI run was started." }, { status: 422 });
    }
    // A partial JD must not reach a worker that could score and save it as the
    // whole posting, so refuse here instead of trusting the prompt to stop it.
    if (isTruncatedJd(prefetch?.text)) {
      if (writeToken !== null) releaseTrackerWrite(writeToken);
      return Response.json({ error: "This posting is longer than the platform can read in full. Paste the complete advert into the Job description box on Today and try again. No AI run was started." }, { status: 422 });
    }
    const prefetchedJd = prefetch?.text ?? null;
    const closedEvidence = prefetch?.closedEvidence ?? null;
    const pastedCaptureRef = cosEvaluation && pastedCapture && jobDescription && pastedJd
      ? matchingCaptureRef(userData, pastedCapture, jobDescription, pastedJd)
      : null;
    // Prepare the selected CoS excerpts once the posting source is known.
    if (cosEvaluation && evaluationInstructions) {
      const knownPosting = localJd?.ok || pastedJd || prefetchedJd || closedEvidence;
      try {
        evaluationInstructions = selectedEvaluationInstructions({
          mode: fs.readFileSync(/* turbopackIgnore: true */ requiredPath, "utf8"),
          canonicalMode: fs.readFileSync(/* turbopackIgnore: true */ path.join(codeRoot, "modes/oferta.md"), "utf8"),
          shared: fs.readFileSync(/* turbopackIgnore: true */ path.join(codeRoot, "modes/_shared.md"), "utf8"),
          batch: fs.readFileSync(/* turbopackIgnore: true */ path.join(codeRoot, "batch/batch-prompt.md"), "utf8"),
          sections: evaluation?.sections ?? [],
          ...(knownPosting ? { hasUrl: false } : {}),
        }, compactExcerpt);
      } catch (error) {
        throw new Error(`Could not prepare CoS evaluation instructions: ${error instanceof Error ? error.message : String(error)}`);
      }
    } else if (evaluationInstructions) {
      const file = writeEvaluationInstructions(userData, evaluationInstructions);
      instructionFiles.push(file);
      evaluationInstructions = file.reference;
    }
    let machineSummaryText = "";
    let evaluationScoringText = "";
    let evaluationReportText = "";
    let evalModeLines = 0;
    if (kind === "evaluate" && !evaluationInstructions) {
      const batchText = fs.readFileSync(/* turbopackIgnore: true */ path.join(codeRoot, "batch/batch-prompt.md"), "utf8");
      machineSummaryText = machineSummarySchema(batchText) ?? "";
      evaluationScoringText = evaluationScoringInstructions({
        shared: fs.readFileSync(/* turbopackIgnore: true */ path.join(codeRoot, "modes/_shared.md"), "utf8"),
        batch: batchText,
      }) ?? "";
      evaluationReportText = evaluationReportTemplate(fs.readFileSync(/* turbopackIgnore: true */ path.join(codeRoot, "modes/oferta.md"), "utf8"), cosEvaluation ? compactExcerpt : undefined) ?? "";
      const modeText = fs.readFileSync(/* turbopackIgnore: true */ requiredPath, "utf8");
      // Match wc -l: a trailing newline does not start another line. CoS gets
      // only the canonical excerpts because its connector truncates the full mode.
      evalModeLines = cosEvaluation ? 0 : modeText.split(/\r?\n/).length - (modeText.endsWith("\n") ? 1 : 0);
    }
    const reportBase = pdfPaths ? reportBaseDocument(careerOpsRoot(), pdfPaths.reportNum) : null;
    const prompt = buildPrompt({
      kind,
      input,
      memory: cosEvaluation ? null : readMemory(),
      today,
      postedAt,
      lang,
      cvTemplate,
      userTemplatesDir,
      pageFormat,
      // The worker's cwd is the data root; modes, templates and scripts live in the checkout.
      codeRoot,
      reportFile: pdfPaths?.reportFile ?? (coverRequest?.ok ? coverRequest.reportFile : undefined),
      // The report filename is canonical; the application selector can differ.
      reportNum: pdfPaths?.reportNum,
      // A report can use its own base history instead of campaign cv.md.
      reportBase: reportBase ? path.relative(careerOpsRoot(), reportBase) : null,
      coverBrief: coverRequest?.ok ? coverRequest.brief : undefined,
      profile: profileRef(careerOpsRoot()),
      machineSummarySchema: machineSummaryText,
      evalModeLines,
      evaluationScoringInstructions: evaluationScoringText,
      evaluationReportTemplate: evaluationReportText,
      evaluationInstructions,
      prefetchedJd,
      pastedJd: pastedCaptureRef ? null : pastedJd,
      pastedCaptureRef,
      closedEvidence,
      candidateContext,
      // CoS's full prompt is kept under 64,000 characters by having the worker
      // read the saved JD from disk instead of embedding it again. The route
      // still keeps localJd.text for the report's inbox URL and persistence.
      localJd: localJd?.ok ? { reference: localJd.reference, text: cosEvaluation ? "" : localJd.text } : null,
      roleBriefing,
      jobTitle,
    });

    // CoS rejects a message over its control API's cap before any model turn.
    // Fail here with a useful message rather than surfacing its HTTP 400. This
    // is checked for every action whose CLI declares a cap, not just Evaluate.
    const budgetError = promptBudgetError({
      prompt,
      maxPromptChars: spec.maxPromptChars,
      label: kind === "evaluate" ? "evaluation" : kind,
      name: spec.name,
      focused: Boolean(evaluationInstructions),
      hasJobDescription: Boolean(jobDescription),
    });
    if (budgetError) {
      cleanupInstructions();
      if (writeToken !== null) releaseTrackerWrite(writeToken);
      return Response.json({ error: budgetError }, { status: 422 });
    }

    const isClaude = cliId === "claude";
    // Which tools each kind gets, and the whole claude argv, live in
    // claude-invocation.mjs — see its header for the policy and for why it is asserted on
    // built values rather than on this file's source. NEVER auto-submits; that
    // remains a prompt-level guarantee.
    // Non-Claude CLIs get no tool flags from spec.args(), so permission for them is
    // applied at the spawn boundary instead: spawnHeadlessCli takes what this kind
    // needs (capabilitiesFor) and cli-fencing.mjs translates it for the chosen
    // runtime — an OS sandbox on Codex, nothing yet on the runtimes with no
    // verified mechanism. Those report level "none" and the run says so
    // below, rather than looking identical to a fenced one (#2507).
    // A CLI with its own structured stream gets the argv that turns it on, so its
    // stdout matches spec.parseEvent below; spec.args stays the plain-text argv the
    // envelope-parsing routes rely on.
    const buildArgs = (p: string) =>
      isClaude
        ? claudeCliArgs({ kind, prompt: p, codeRoot: path.resolve(codeRoot) === path.resolve(careerOpsRoot()) ? undefined : codeRoot })
        : (spec.streamArgs ?? spec.args)(p);
    // The prompt inlines the whole _profile.md (#4003), so it can outgrow the OS
    // command-line limit (ENAMETOOLONG on Windows). Every kind that reaches here
    // can Read (see TOOL_SCOPES), so an oversized prompt goes to a file under the
    // data root and argv carries a pointer to it. Prompts that fit are untouched.
    // CoS evaluation is the exception: its prompt travels on stdin, so writing a
    // sensitive spill file nothing will read would be pointless.
    if (!cosEvaluation) {
      spill = spillOversizedPrompt({
        prompt,
        buildArgs,
        binPath,
        fencing: { cliId, capabilities },
        root: careerOpsRoot(),
      });
    }
    // CoS reads its prompt from stdin when argv carries only `-p`. This keeps a
    // full evaluation prompt (canonical instructions + JD) off the kernel's
    // 128 KiB per-argument limit and avoids spilling it back to a large file
    // read, which is the failure this path exists to prevent.
    const cosStdinPrompt = cosEvaluation ? prompt : undefined;
    const spilledArgs = spill ? spill.args : ["-p"];
    child = spawnHeadlessCli(
      binPath,
      cosEvaluation ? ["-p"] : spilledArgs,
      { cwd: careerOpsRoot(), env: process.env },
      { cliId, capabilities },
      cosStdinPrompt,
    );
    runActivity = beginActiveRun({ root: careerOpsRoot(), runId, kind });
    workerStarted = true;
    if (instructionFiles.length) child.once("close", cleanupInstructions);
    if (spill?.cleanup) child.once("close", spill.cleanup);
  } catch (e) {
    cleanupInstructions();
    spill?.cleanup?.();
    // Fencing refuses an argv that contradicts the capability record, so nothing
    // spawned and the stream below — which owns finishRun — is never
    // constructed. Release the tracker guard HERE or it is held for the lifetime
    // of the process and acquireTrackerWrite blocks every later evaluate/pdf run:
    // a refused argv would take the tracker down with it.
    if (writeToken !== null) releaseTrackerWrite(writeToken);
    return new Response(
      JSON.stringify({ error: e instanceof Error ? e.message : "failed to start the CLI" }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }
  // Decode once on the stream, not per chunk. Buffer#toString() decodes each chunk
  // independently, so a chunk boundary falling inside a multi-byte UTF-8 sequence
  // yields a replacement character and mis-decodes the bytes after it. Those bytes
  // are the CV now (#2185) — the agent's HTML flows through cvFilter to
  // writeCvHtml and on to the renderer — and no structural check would catch it,
  // because the envelope markers and </html> are ASCII and still match. Setting
  // the encoding makes Node hold partial sequences across chunks.
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  const enc = new TextEncoder();

  // Stream-lifetime state lives outside start() so cancel() (client disconnect)
  // can stop every timer before the child's late handlers run. send() is also
  // try/catch'd so a late enqueue cannot throw uncaught (see #1155).
  let closed = false;
  let killer: ReturnType<typeof setTimeout> | undefined;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  // pdf render and evaluate persist keep running after the agent child closes.
  // cancel() must not release the tracker guard until that work settles.
  let pdfRenderPromise: Promise<void> | null = null;
  let evaluatePersistPromise: Promise<void> | null = null;
  // Cancellation only requests termination. Keep the guard until the child
  // actually closes and any render or persist work has finished.
  const finishRun = createRunFinalizer(child, () => {
    if (writeToken !== null) releaseTrackerWrite(writeToken);
    claim?.release();
    runActivity?.end();
  });
  // An evaluation outlives its page: disconnecting stops the stream, not the
  // worker. The log the page would have saved is kept here and written at the end.
  let disconnectedAt: string | null = null;
  let terminalSent = false;
  const detach = () => {
    disconnectedAt ??= new Date().toISOString();
    if (heartbeat) clearInterval(heartbeat);
  };
  const logSteps: { kind: string; label: string }[] = [];
  let logText = "";
  let logVerdict = "";
  type Terminal = { type: string; msg?: string; reason?: string; message?: string; confirmationRequired?: boolean };
  let terminal: Terminal | null = null;
  const recordEvent = (obj: unknown) => {
    const ev = obj as Terminal & { text?: string; name?: string; label?: string };
    if (ev.type === "tool") logSteps.push({ kind: "tool", label: ev.name ?? "" });
    else if (ev.type === "status") logSteps.push({ kind: "status", label: ev.label ?? "" });
    else if (ev.type === "text") {
      const full = logText + (ev.text ?? "");
      logVerdict = full.match(/VERDICT:[^\n]*/i)?.[0] ?? logVerdict;
      logText = full.slice(-8000);
    } else if (ev.type === "done" || ev.type === "gated" || ev.type === "error") {
      terminal ??= ev; // the page also keeps the first one
    }
  };
  const saveDetachedLog = () => {
    const end = terminal as Terminal | null;
    try {
      writeRunLog(careerOpsRoot(), {
        id: runId,
        title: typeof body.title === "string" ? body.title.slice(0, 300) : undefined,
        page: typeof body.page === "string" ? body.page.slice(0, 300) : undefined,
        input,
        status: end?.type ?? "error",
        disconnectedAt: disconnectedAt ?? undefined,
        gate: end?.type === "gated" ? { reason: end.reason ?? "", message: end.message ?? "", confirmationRequired: end.confirmationRequired === true } : undefined,
        error: end?.type === "error" ? end.msg : undefined,
        result: end?.type === "done" ? verdictOf(logVerdict || logText) : undefined,
        steps: logSteps,
        output: logText,
      });
    } catch (err) {
      console.error("[career-ops] Failed to write the run log:", err);
    }
  };
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let buf = "";
      let emittedText = false; // any assistant text delta → the CLI actually ran
      // Set ONLY by an authoritative structured-stream signal (the ev.error branch
      // in processParsedLine below) — never by flagStderrLine. A stderr keyword
      // match is a guess, not a verdict; see stderrErrorSnippet.
      let sawError = false;
      let stderrBuf = "";
      // Fallback for a CLI with no CliSpec.stderrIsFatal of its own. Moved into
      // run-cli-support.mjs beside the per-CLI classifiers so it has a reachable
      // test: as an inline regex in this closure nothing could assert it, which
      // is how a bare `auth` came to match "Authentication successful" and mark a
      // successful run as failed on six of the eight runtimes (#1974).
      const isFatalStderr = spec.stderrIsFatal ?? isFatalGenericStderr;
      // Snippet only, never fatality. isFatalStderr is a keyword guess over a
      // CLI's own stderr chatter, not a verdict — trusting it to fail the run
      // outright is exactly the bug #1974 reported: "Authentication successful"
      // matched a bare `auth` and marked a clean, successful run as an error, on
      // six of the eight runtimes. The close handler below is the sole place that
      // decides fatality, from cleanExit and the CLI's own structured error event
      // (authoritative — see the ev.error branch in processParsedLine); this only
      // captures human-readable detail for whichever message that decision needs.
      let stderrErrorSnippet: string | null = null;
      const flagStderrLine = (line: string) => {
        if (stderrErrorSnippet || !line.trim() || !isFatalStderr(line)) return;
        stderrErrorSnippet = line.trim().slice(0, 200);
      };
      let lastTokens = 0; // per-run token cost from the CLI's structured usage event (#6) — local only
      let lastCostUsd: number | null = null;
      // CoS has no structured usage event. Its wrapper names the control-API
      // session on stderr, so remember that and read the estimate on close.
      let cosSession: { sessionId: string | null; prefix: string | null } = { sessionId: null, prefix: null };
      const noteCosSession = (line: string) => {
        const signal = cosSessionSignal(line);
        if (signal) cosSession = { ...cosSession, ...signal };
      };
      // pdf-mode's agent only tailors content now (rendering moved to the
      // backend, #2172) — but its killMs still has to leave real headroom
      // inside the route's overall maxDuration (800s): the render+mark phase
      // (renderPdf, below) starts only after this timer's window and has no
      // timeout of its own, so an agent that runs close to its full budget
      // would otherwise leave the platform's hard maxDuration cutoff to kill
      // generate-pdf.mjs mid-render. 600s agent / ~200s render is ample —
      // a Chromium PDF render normally takes low tens of seconds even with a
      // cold Playwright launch.
      // pdf keeps 600s because its render+mark phase runs AFTER this timer; a
      // plain evaluate has no such phase, so it can use almost the whole 800s
      // budget. 285s was cutting real evaluations off mid-run — reading the mode
      // and profile, fetching the posting, ~25 Bash calls and a few web searches
      // routinely run past it — and the SIGTERM then surfaced as "didn't save a
      // report" (see the close handler), blaming the CLI for a limit we imposed
      // (#3124). 780s leaves ~20s under maxDuration for a graceful shutdown.
      const killMs = killMsForKind(kind, cliId);
      // Set by the killer so the close handler can tell "we timed it out" apart
      // from "the CLI exited on its own" — different failures, different message.
      let killedByTimeout = false;
      killer = setTimeout(() => {
        killedByTimeout = true;
        try { child.kill("SIGTERM"); } catch { /* ignore */ }
        // Nobody may be watching, so a worker that ignores SIGTERM must still end.
        if (kind === "evaluate") {
          const force = setTimeout(() => { try { child.kill("SIGKILL"); } catch { /* ignore */ } }, 15_000);
          force.unref?.();
          child.once("close", () => clearTimeout(force));
        }
      }, killMs);
      const send = (obj: unknown) => {
        if (closed) return;
        const noted = withKeptNote(obj, keeper.note);
        if (kind === "evaluate") recordEvent(noted);
        if (disconnectedAt) return;
        try {
          controller.enqueue(enc.encode(JSON.stringify(noted) + "\n"));
          if (terminal) terminalSent = true;
        } catch {
          if (kind === "evaluate") return detach();
          // The client is gone. Stop the heartbeat here rather than waiting for
          // close(): the child can still run for minutes (maxDuration 800s), and
          // a user retrying a failed run would otherwise accumulate one live
          // timer per abandoned request.
          closed = true;
          if (heartbeat) clearInterval(heartbeat);
        }
      };
      // Say so when the chosen runtime has no permission mechanism we can apply.
      // Claude gets tool allow/deny lists and Codex an OS sandbox; the rest run
      // with whatever they grant by default. Without this the two cases are
      // indistinguishable in the UI, and a run that is not fenced reads exactly
      // like one that is — which is the assumption #2507 was filed against.
      //
      // Sent as a status so it lands in job.steps, which the run detail page and
      // the saved run log both render in full. The worker card shows only the
      // latest step, so it also carries a sticky notice, matched via
      // isFencingNotice() rather than a literal spelled in two files.
      const fencing = fencingReport({ cliId, cliName: spec.name, capabilities: capabilitiesFor(kind) });
      if (fencing.notice) send({ type: "status", label: fencing.notice });
      if (substitution) send({ type: "status", label: substitution });
      if (keeper.note) send({ type: "status", label: keeper.note });
      if (kind === "evaluate") send({ type: "status", label: "Analysing the job description and your career evidence…" });
      // Time-based keepalive. The stream is silent whenever the agent is thinking
      // or inside a long tool call, and in pdf mode it is silent for the whole
      // 15-25 KB <<cv-html>> envelope (cvFilter swallows every byte). Measured
      // idle gaps on a real pdf run reached 149s — long enough for the browser or
      // a proxy to drop the connection, after which the client reports
      // "Connection error" even though the agent finished and the PDF rendered.
      // It must be a timer, not a hook on incoming text: piggy-backing on agent
      // output cannot fire during exactly the silences it needs to cover.
      // Unknown event types are ignored by the client's switch, so old tabs are safe.
      heartbeat = setInterval(() => {
        runActivity?.touch();
        send({ type: "keepalive" });
      }, 10_000);
      const close = () => {
        // Before finishRun: once the claim is gone the log must already be there.
        if (!closed && disconnectedAt) saveDetachedLog();
        // Resource cleanup is independent of whether the client can still read.
        finishRun();
        if (!closed) {
          closed = true;
          if (heartbeat) clearInterval(heartbeat);
          if (killer) clearTimeout(killer);
          try { controller.close(); } catch { /* */ }
        }
      };
      // pdf's CV arrives inline in a <<cv-html>> envelope (#2185); evaluate's
      // report arrives in a <<report-md>> envelope. The filter keeps every byte
      // for the backend while holding the body out of the run log.
      const cvFilter = kind === "pdf" ? createCvEnvelopeFilter() : null;
      const reportFilter = kind === "evaluate" ? createReportEnvelopeFilter() : null;
      // Assistant-authored text only, before report-body filtering. Tools/JDs
      // cannot directly declare a gated outcome. Process integrity is checked
      // first at close, before this text can be treated as a terminal stop.
      let evaluationText = "";
      // While the agent emits the 15-25 KB <<cv-html>> envelope, cvFilter swallows
      // every byte, so the response stream goes completely silent for as long as
      // the model takes to write the CV — a minute or more. Nothing downstream can
      // tell that from a hung request, and the browser/proxy drops the connection;
      // the client then reports "Connection error" even though the agent is fine
      // and the PDF renders correctly server-side. Emit a throttled keepalive so
      // the stream never idles during the filtered phase. Unknown event types are
      // ignored by the client's switch, so this is safe for older tabs too.
      const sendAgentText = (text: string) => {
        if (kind === "evaluate") evaluationText += text;
        const filter = cvFilter ?? reportFilter;
        const visible = filter ? filter.push(text) : text;
        if (visible) send({ type: "text", text: visible });
      };
      /** Surface non-fatal issues in the run log rather than only a server log. */
      const sendWarnings = (warnings: string[]) => {
        for (const w of warnings) send({ type: "text", text: `⚠️ ${w}\n` });
      };
      /** Persist the emitted CV; streams the reason and returns false on failure. */
      const saveCv = (paths: PdfPaths, cv: { html: string }) => {
        const written = writeCvHtml({ pdfPaths: paths, html: cv.html });
        if (!written.ok) send({ type: "error", msg: written.error.slice(0, 200) });
        return written.ok;
      };

      // One dispatch for every structured CLI: the per-CLI knowledge (which event
      // means text/tool/status/usage) lives in run-cli-support.mjs behind
      // spec.parseEvent, so adding the next such CLI needs no change here.
      // Shared with the close-time flush below, so a final JSONL line the CLI never
      // newline-terminates before exiting isn't dropped along with the usage event
      // it carries.
      const joinAgentText = createAgentTextJoiner();
      // Runs before any terminal event in the close handler. A run that already
      // reported structured tokens keeps them; this is only the CoS gap.
      const resolveCosTokens = async () => {
        lastTokens = await cosTokensForRun({
          cliId: spec.id,
          currentTokens: lastTokens,
          session: cosSession,
        });
      };
      const processParsedLine = (line: string) => {
        if (!spec.parseEvent) return;
        const ev = spec.parseEvent(line);
        const text = joinAgentText(ev);
        if (text) {
          emittedText = true;
          // sendAgentText, NEVER send: pdf's CV arrives inside the agent's text as a
          // <<cv-html>> envelope, so parsed text has to reach cvFilter too or the
          // backend has nothing to save and the 25 KB body floods the run log (#2185).
          sendAgentText(text);
        }
        if (ev?.tool) send({ type: "tool", name: ev.tool });
        if (ev?.status) send({ type: "status", label: ev.status });
        // Accumulated, not assigned: usage events are per-turn, so overwriting made a
        // multi-turn run report only its last turn. The authoritative "done" is sent
        // on close, so the honesty gate decides done-vs-error first.
        lastTokens = accumulateTokens(lastTokens, ev);
        if (typeof ev?.costUsd === "number") lastCostUsd = ev.costUsd;
        if (ev?.error) {
          sawError = true;
          send({ type: "error", msg: ev.error.slice(0, 200) });
        }
      };

      child.stdout.on("data", (chunk: string) => {
        if (closed) return;
        if (!spec.parseEvent) {
          emittedText = true;
          sendAgentText(chunk);
          return;
        }
        buf += chunk;
        let nl: number;
        while ((nl = buf.indexOf("\n")) !== -1) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (line) processParsedLine(line);
        }
      });
      child.stderr.on("data", (chunk: string) => {
        // Match on COMPLETE lines. A chunk boundary can fall mid-word, so testing a
        // raw chunk both misses an error split across two of them and can match a
        // fragment that is not the word it looks like. The captured snippet only
        // supplies message text for whichever failure the close handler already
        // decided on — it never sets sawError itself (see flagStderrLine above).
        stderrBuf += chunk;
        let nl;
        while ((nl = stderrBuf.indexOf("\n")) !== -1) {
          const line = stderrBuf.slice(0, nl);
          stderrBuf = stderrBuf.slice(nl + 1);
          flagStderrLine(line);
          noteCosSession(line);
        }
      });
      // Render + mark-tracker-ready live in pdf-render.mjs (plain, dependency-
      // injected, unit-tested) so the render-then-mark orchestration isn't
      // buried untested inside this transport-layer closure. Runs generate-
      // pdf.mjs and mark-pdf-ready.mjs as plain Node child processes — no agent
      // CLI or its sandbox involved — so a browser launch never depends on an
      // interactive approval nobody is present to grant in a headless/web-
      // triggered run (#2172). The tracker is marked ✅ only after a CONFIRMED
      // successful render, not optimistically — same honesty-gate discipline as
      // persistEval below.
      const persistEval = async (markdown: string) => {
        send({ type: "status", label: "Saving report…" });
        try {
          const result = await persistEvaluation({
            spawnFn: spawn,
            execPath: process.execPath,
            root: careerOpsRoot(),
            coreRoot: resolveCodeRoot(process.cwd(), process.env),
            markdown,
            url: input,
            jobDescription: jobDescription || undefined,
            // A local JD's text must NOT be passed as jobDescription: the
            // report writer treats that as a pasted posting and rewrites the
            // report. Its header URL is an inbox key only.
            inboxUrl: localJd?.ok ? postingUrlFromJdText(localJd.text) : undefined,
            today,
            postedAt,
            evaluationSections: evaluation?.ok ? evaluation.sections : undefined,
          });
          if (!result.ok) {
            send({ type: "error", msg: result.error.slice(0, 1500) });
            return;
          }
          sendWarnings(result.warnings);
          const reportN = Number(result.num);
          if (Number.isFinite(reportN)) {
            send({ type: "done", tokens: lastTokens, costUsd: lastCostUsd, reportN });
          } else {
            send({ type: "done", tokens: lastTokens, costUsd: lastCostUsd });
          }
        } catch (e) {
          send({ type: "error", msg: `Evaluation persist crashed unexpectedly: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200) });
        } finally {
          close();
        }
      };
      const renderPdf = async (paths: PdfPaths, format: "letter" | "a4", ats?: { html: string; finalPdf: string } | null, trim?: Parameters<typeof renderAndMarkPdf>[0]["trim"]) => {
        send({ type: "status", label: "Rendering PDF…" });
        try {
          const result = await renderAndMarkPdf({
            spawnFn: spawn,
            execPath: process.execPath,
            coreRoot: resolveCodeRoot(process.cwd(), process.env),
            dataRoot: careerOpsRoot(),
            pdfPaths: paths,
            format,
            reportNum: paths.reportNum,
            ats,
            trim,
            // The report's own base history is evidence for this CV, exactly
            // as it is in CV Studio: without it, a report tailored from a
            // different documented history (the 013 BA/PMO base) is checked
            // against campaign cv.md alone and true bullets false-fail.
            sources: [
              roleBriefingSource,
              confirmedTaskSource,
              reportBaseDocument(careerOpsRoot(), paths.reportNum),
            ].filter((source): source is string => Boolean(source)),
          });
          if (result.kind === "render-failed") {
            send({ type: "error", msg: result.error.slice(0, 1500) });
            return;
          }
          // Non-fatal issues (a defaulted page format, a tracker row not marked) still
          // surface here rather than only in a server log nobody sees.
          sendWarnings(result.warnings);
          send({ type: "done", tokens: lastTokens, costUsd: lastCostUsd });
        } catch (e) {
          send({ type: "error", msg: `PDF rendering crashed unexpectedly: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200) });
        } finally {
          close();
        }
      };

      child.on("error", (e) => { send({ type: "error", msg: e.message }); close(); });
      child.on("close", async (code) => {
        // A trailing line with no newline would otherwise never be tested.
        if (stderrBuf) {
          flagStderrLine(stderrBuf);
          noteCosSession(stderrBuf);
          stderrBuf = "";
        }
        // A disconnected client must not start a new PDF render. Still finish
        // the run here: an enqueue failure closes the transport without calling
        // cancel(), and must not leave the tracker guard held forever.
        if (closed) return close();
        // A timeout is the ROOT cause behind every "no report / not clean"
        // symptom the gates below test, so classify it FIRST, for any kind.
        // Otherwise a run we cut off at the time limit reads as "the CLI couldn't
        // save a report" and sends the user to re-check a CLI that was working
        // fine (#3124). code is null here (killed by signal), which the gates
        // would read as a generic non-clean exit.
        if (killedByTimeout) {
          send({
            type: "error",
            msg: timeoutMessage(killMs, kind),
          });
          return close();
        }
        // A final JSONL line with no trailing newline stays in `buf` forever
        // otherwise — flush it through the same parser so the usage/result event it
        // usually carries (the last one of a run) isn't lost. Ahead of the pdf branch,
        // not just the evaluate gate: the pdf path reports lastTokens too.
        const trailing = buf.trim();
        if (trailing) {
          buf = "";
          processParsedLine(trailing);
        }
        const cleanExit = code === 0; // non-zero OR null (killed/signal) = NOT clean
        // CoS prints its session id, never a usage event. Read the estimate
        // before the branches below send done/gated/error. This is best-effort:
        // a missing control API leaves lastTokens at 0 and changes nothing else.
        await resolveCosTokens();
        // cancel() can close the transport while that request is in flight.
        if (closed) return close();
        // Shared by both honesty gates below — the pdf gate receives it as
        // pdfRunOutcome's noOutputMessage — because a CLI that produced no output at
        // all is the same failure mode whether it was evaluating or tailoring
        // a PDF — one place for the condition/message pair instead of two.
        const noOutputMessage = (): string | null =>
          noOutputError({ emittedText, sawError, cleanExit, stderrSnippet: stderrErrorSnippet });

        if (kind === "pdf") {
          // Release any text the filter was still holding, so the log keeps the
          // agent's closing narration and its VERDICT line.
          const tail = cvFilter?.flush();
          if (tail) send({ type: "text", text: tail });
          // The artifact check moved from the filesystem to the stream (#2185):
          // whether pdfPaths.html exists says nothing now that the backend is its
          // only writer. pdfRunOutcome owns the decision and the message.
          const envelope = cvFilter?.result();
          const outcome = pdfRunOutcome({
            envelope,
            noOutputMessage: noOutputMessage(),
            sawError,
            cleanExit,
            hasPaths: pdfPaths !== undefined,
          });
          if (!outcome.ok) {
            send({ type: "error", msg: outcome.message });
          } else if (!pdfPaths || envelope?.ok !== true) {
            // Unreachable: pdfRunOutcome validated both via hasPaths/envelope.ok.
            // Kept for narrowing, but it must REPORT rather than fall through to a
            // bare close() — a stream that ends with neither error nor done is the
            // one outcome this handler exists to prevent.
            send({ type: "error", msg: "Internal error: the pdf run passed its gate with no CV to save — please report this." });
          } else {
            sendWarnings(envelope.warnings);
            // Tracked so cancel() can defer releasing writeToken until this
            // settles. close() happens once rendering finishes, not here.
            pdfRenderPromise = withSharedPdfPath(pdfPaths.html, async () => {
              const scratchDirs: string[] = [];
              try {
                // The profile outranks the agent's pick, and auto maps the
                // country it named, both through the core (core/page-format.mjs).
                // The builder copies this sheet onto the JSON payload so the
                // HTML width and the PDF page are the same size.
                const sheet = await resolveRenderPageFormat(codeRoot, {
                  setting: pageFormat?.setting ?? null,
                  declared: envelope.format,
                  country: envelope.country,
                });
                sendWarnings(sheet.warnings);
                const buildCv = async (payload?: Record<string, unknown>) => {
                    const built = await materializeTailoredCv({
                      envelope: { ...envelope, ...(payload ? { payload } : {}), format: sheet.format },
                      coreRoot: resolveCodeRoot(process.cwd(), process.env),
                      dataRoot: careerOpsRoot(),
                      cvTemplate,
                      userTemplatesDir,
                      reportFile: pdfPaths.reportFile,
                      htmlPath: pdfPaths.html,
                      finalPdf: pdfPaths.finalPdf,
                      ats: body.ats === true,
                    });
                    if (built.ok && built.scratchDir) scratchDirs.push(built.scratchDir);
                    return built;
                };
                const trim = async (attempt: number) => {
                  if (!("payload" in envelope) || !envelope.payload) return null;
                  const { readLockedSections } = await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ pathToFileURL(path.join(codeRoot, "theme-style.mjs")).href);
                  const locked: string[] = readLockedSections(getProfilePath(careerOpsRoot()));
                  const advert = fs.readFileSync(/* turbopackIgnore: true */ path.resolve(careerOpsRoot(), pdfPaths.reportFile), "utf8");
                  const { payload, removed } = trimCvPayload(envelope.payload as Record<string, unknown>, attempt, advert, locked);
                  if (!removed.length) return null;
                  send({ type: "status", label: `Over the page limit: trimming (attempt ${attempt})…` });
                  const built = await buildCv(payload);
                  if (!built.ok || !writeCvHtml({ pdfPaths, html: built.html }).ok) return null;
                  return { removed, warnings: built.warnings, ats: built.ats };
                };
                await saveBuiltCv({
                  build: () => buildCv(),
                  isClosed: () => closed,
                  onError: (error) => send({ type: "error", msg: error.slice(0, 200) }),
                  onWarnings: sendWarnings,
                  save: (built) => saveCv(pdfPaths, { html: built.html }),
                  render: (built) => renderPdf(pdfPaths, sheet.format, built.ats, trim),
                });
              } catch (e) {
                send({ type: "error", msg: `PDF rendering crashed unexpectedly: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200) });
              } finally {
                // force:true only skips a missing dir. EPERM and EBUSY still throw,
                // and a throw here used to skip close(), which holds the stream
                // and the tracker-write guard after the PDF is already done.
                try {
                  for (const scratchDir of scratchDirs) fs.rmSync(scratchDir, { recursive: true, force: true });
                } catch {
                  // The run already reported its outcome. A leftover scratch dir is the smaller failure.
                } finally {
                  close();
                }
              }
            });
            return;
          }
          return close();
        }

        if (kind === "evaluate") {
          const tail = reportFilter?.flush();
          if (tail) send({ type: "text", text: tail });
          const envelope = reportFilter?.result();
          const outcome = evaluateRunOutcome({
            envelope,
            noOutputMessage: noOutputMessage(),
            sawError,
            cleanExit,
            text: evaluationText,
          });
          if (!outcome.ok) {
            const event = evaluationOutcomeEvent(outcome, { tokens: lastTokens, costUsd: lastCostUsd });
            if (event) send(event);
          } else if (envelope?.ok !== true) {
            send({ type: "error", msg: "Internal error: the evaluate run passed its gate with no report to save — please report this." });
          } else {
            evaluatePersistPromise = persistEval(envelope.markdown);
            return;
          }
          return close();
        }

        // Honesty gate (#9): a green "done" with a parsed score requires a CLEAN exit
        // and real output. Anything else is surfaced. An errored run must never be
        // banked as a confident score.
        const baseErr = noOutputMessage();
        if (baseErr) {
          send({ type: "error", msg: baseErr });
        } else if (!cleanExit || sawError) {
          // Produced output (maybe even a report) but did NOT finish cleanly — flag it
          // instead of recording a confident score off a half-finished run. sawError
          // here means an authoritative structured error already sent its own
          // message above; a bare non-clean exit gets the stderr snippet instead,
          // when the heuristic classifier found one.
          const detail = !sawError && stderrErrorSnippet ? ` (${stderrErrorSnippet})` : "";
          send({ type: "error", msg: `This run hit an error before finishing, so it isn't recorded as a confident result — re-run it to verify.${detail}`.slice(0, 200) });
        } else {
          send({ type: "done", tokens: lastTokens, costUsd: lastCostUsd });
        }
        close();
      });
    },
    cancel() {
      // The page left mid-run: let the evaluation finish and save. After a done or
      // error event there is nothing left to save, so that falls through and stops.
      if (kind === "evaluate" && !closed && !terminalSent) return detach();
      closed = true;
      if (heartbeat) clearInterval(heartbeat);
      if (killer) clearTimeout(killer);
      try { child.kill("SIGTERM"); } catch { /* ignore */ }
      const followup = pdfRenderPromise ?? evaluatePersistPromise;
      if (followup) {
        // Render/mark or evaluate persist keeps running after this client
        // disconnects. Wait for it before releasing the guard, so a concurrent
        // tracker delete cannot race the still-in-flight write.
        followup.finally(finishRun);
      } else {
        finishRun();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
  });
}
