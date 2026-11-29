import { readFile } from "node:fs/promises";
import path from "node:path";
import { runPlanner } from "@/lib/apply/planner";
import { isAiDirectedField } from "@/lib/apply/ai-directed-field.mjs";
import { applicationAdvert, applicationFormQuestions, MAX_EXPERIENCE_NOTES, MAX_WRITTEN_QUESTIONS, parseWrittenQuestions, reviewWrittenAnswers, validateApplicationForm, writtenAnswerPrompt } from "@/lib/apply/written-answers.mjs";
import { careerOpsRoot, findApplication, readReport } from "@/lib/career-ops";
import { cliSubstitutionNotice, cliUnavailableError, resolveCliOrFallback } from "@/lib/clis";
import { extractJsonObject } from "@/lib/extract-json-object.mjs";
import { readJsonObject } from "@/lib/json-body";
import { profilePath } from "@/lib/profile-memory.mjs";
import { parseReport } from "@/lib/format";

export const runtime = "nodejs";
export const maxDuration = 160;

function optionalEvidence(file: string) {
  return readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return "";
    throw error;
  });
}

export async function POST(req: Request, { params }: { params: Promise<{ n: string }> }) {
  const { n } = await params;
  if (!/^\d+$/.test(n)) return Response.json({ error: "Invalid application number." }, { status: 400 });
  const body = await readJsonObject(req, { maxBytes: 131_072 });
  if (!body || typeof body.star !== "boolean" || typeof body.cliId !== "string" || !body.cliId.trim()) {
    return Response.json({ error: "Invalid draft request." }, { status: 400 });
  }
  const form = body.formText === undefined ? null : validateApplicationForm(body.formText, body.wordLimit, body.profession);
  if (form?.error) return Response.json({ error: form.error }, { status: 400 });
  const parsed = form ? null : parseWrittenQuestions(body.questions, body.wordLimit);
  if (parsed && !parsed.questions) return Response.json({ error: parsed.error }, { status: 400 });
  const questions = parsed?.questions ?? [];
  if (body.notes !== undefined && (typeof body.notes !== "string" || body.notes.length > MAX_EXPERIENCE_NOTES)) {
    return Response.json({ error: `Experience notes must be at most ${MAX_EXPERIENCE_NOTES} characters.` }, { status: 400 });
  }
  const notes = body.notes?.trim() ?? "";

  const app = findApplication(n);
  const report = readReport(n);
  if (!app && !report) return Response.json({ error: "Application not found." }, { status: 404 });
  const draftable = questions.filter((question) => !isAiDirectedField(question));
  if (!form && !draftable.length) {
    return Response.json({ drafts: reviewWrittenAnswers(questions, {}, { cv: "", profile: "" }) });
  }
  const resolved = resolveCliOrFallback(body.cliId);
  if (!resolved) return Response.json(cliUnavailableError(body.cliId), { status: 404 });
  const cwd = careerOpsRoot();
  let cv: string;
  let profile: string;
  let projectEvidence: string;
  try {
    [cv, profile, projectEvidence] = await Promise.all([
      optionalEvidence(path.join(cwd, "cv.md")),
      optionalEvidence(profilePath(cwd)),
      optionalEvidence(path.join(cwd, "article-digest.md")),
    ]);
  } catch {
    return Response.json({ error: "Career Ops could not read your career evidence files." }, { status: 500 });
  }
  // A standard Career Ops CV starts with a personal/contact header. The
  // application answers only need the professional sections that follow it.
  cv = cv.replace(/^#\s+(?:CV|Résumé|Resume)\b[^\n]*\n(?:[ \t]*\r?\n|[ \t]*\*\*(?:Location|Email|Phone|LinkedIn|Address)\b[^\n]*\n)*/i, "");
  if (![cv, profile, projectEvidence, notes].some((source) => source.trim())) {
    return Response.json({ error: "Add an example in your experience notes, CV or career profile to start drafting." }, { status: 422 });
  }
  const sources = { cv, profile, projectEvidence, notes };

  const prompt = writtenAnswerPrompt({
    questions: draftable,
    star: body.star,
    role: [app?.role, app?.company].filter(Boolean).join(" at ") || parseReport(report?.content ?? "").title || "",
    jobDescription: applicationAdvert(report?.content ?? ""),
    ...(form && { formText: form.text, manualWordLimit: form.wordLimit, profession: form.profession }),
    ...sources,
  });
  const result = await runPlanner({
    cliId: resolved.spec.id,
    spec: resolved.spec,
    binPath: resolved.binPath,
    cwd,
    prompt,
    fieldCount: form ? MAX_WRITTEN_QUESTIONS : draftable.length,
    timeoutMs: 120_000,
    t0: Date.now(),
    log: () => {},
    allowed: "Read",
  });
  if (result.refused) return Response.json({ error: result.refused }, { status: 422 });
  const { obj, truncated } = extractJsonObject(result.buf);
  const fields = form?.text && obj ? applicationFormQuestions(form.text, obj, form.wordLimit) : questions;
  const drafts = obj ? reviewWrittenAnswers(fields, obj, sources) : null;
  const interrupted = result.code !== 0 || truncated;
  if (!drafts || (interrupted && !drafts.some(({ answer }) => answer))) {
    if (result.signal) return Response.json({ error: "Drafting stopped before an answer finished. Try fewer questions at once." }, { status: 504 });
    return Response.json({ error: "The AI CLI did not return draft answers. Check its connection in Config and try again." }, { status: 502 });
  }
  if (form && !drafts.length) {
    return Response.json({ error: "No answer fields found. Include the field headings and any descriptions, then try again." }, { status: 422 });
  }
  return Response.json({
    drafts,
    notice: [cliSubstitutionNotice(resolved), interrupted && "Drafting ended early. Completed answers are shown below."].filter(Boolean).join(" "),
  });
}
