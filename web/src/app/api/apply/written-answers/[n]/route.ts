import { readFile } from "node:fs/promises";
import path from "node:path";
import { runPlanner } from "@/lib/apply/planner";
import { isAiDirectedField } from "@/lib/apply/ai-directed-field.mjs";
import { applicationAdvert, MAX_EXPERIENCE_NOTES, parseWrittenQuestions, reviewWrittenAnswers, writtenAnswerPrompt } from "@/lib/apply/written-answers.mjs";
import { careerOpsRoot, findApplication, readLanguageConfig, readReport } from "@/lib/career-ops";
import { cliSubstitutionNotice, cliUnavailableError, resolveCliOrFallback } from "@/lib/clis";
import { extractJsonObject } from "@/lib/extract-json-object.mjs";
import { readJsonObject } from "@/lib/json-body";
import { profilePath } from "@/lib/profile-memory.mjs";
import { parseReport } from "@/lib/format";

export const runtime = "nodejs";
export const maxDuration = 160;

export async function POST(req: Request, { params }: { params: Promise<{ n: string }> }) {
  const { n } = await params;
  if (!/^\d+$/.test(n)) return Response.json({ error: "Invalid application number." }, { status: 400 });
  const body = await readJsonObject(req, { maxBytes: 65_536 });
  if (!body || typeof body.star !== "boolean" || typeof body.cliId !== "string" || !body.cliId.trim()) {
    return Response.json({ error: "Invalid draft request." }, { status: 400 });
  }
  const parsed = parseWrittenQuestions(body.questions, body.wordLimit);
  if (!parsed.questions) return Response.json({ error: parsed.error }, { status: 400 });
  if (body.notes !== undefined && (typeof body.notes !== "string" || body.notes.length > MAX_EXPERIENCE_NOTES)) {
    return Response.json({ error: `Experience notes must be at most ${MAX_EXPERIENCE_NOTES} characters.` }, { status: 400 });
  }
  const notes = body.notes?.trim() ?? "";

  const app = findApplication(n);
  const report = readReport(n);
  if (!app && !report) return Response.json({ error: "Application not found." }, { status: 404 });
  const draftable = parsed.questions.filter((question) => !isAiDirectedField(question));
  if (!draftable.length) {
    return Response.json({ drafts: reviewWrittenAnswers(parsed.questions, {}, { cv: "", profile: "" }) });
  }
  const resolved = resolveCliOrFallback(body.cliId);
  if (!resolved) return Response.json(cliUnavailableError(body.cliId), { status: 404 });
  const cwd = careerOpsRoot();
  let cv: string;
  let profile: string;
  try {
    [cv, profile] = await Promise.all([
      readFile(path.join(cwd, "cv.md"), "utf8"),
      readFile(profilePath(cwd), "utf8").catch((error) => {
        if (error.code === "ENOENT") return "";
        throw error;
      }),
    ]);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return Response.json({ error: "Add your master CV before drafting answers." }, { status: 422 });
    }
    return Response.json({ error: "Career Ops could not read your CV or profile." }, { status: 500 });
  }
  // A standard Career Ops CV starts with a personal/contact header. The
  // application answers only need the professional sections that follow it.
  const firstSection = cv.search(/^##\s+\S/m);
  if (firstSection > 0) cv = cv.slice(firstSection);
  if (!cv.trim()) return Response.json({ error: "Add work evidence to your master CV first." }, { status: 422 });

  const prompt = writtenAnswerPrompt({
    questions: draftable,
    star: body.star,
    role: [app?.role, app?.company].filter(Boolean).join(" at ") || parseReport(report?.content ?? "").title || "",
    jobDescription: applicationAdvert(report?.content ?? ""),
    cv,
    profile,
    notes,
    language: readLanguageConfig().output,
  });
  const result = await runPlanner({
    cliId: resolved.spec.id,
    spec: resolved.spec,
    binPath: resolved.binPath,
    cwd,
    prompt,
    fieldCount: draftable.length,
    timeoutMs: 120_000,
    t0: Date.now(),
    log: () => {},
    allowed: "Read",
  });
  if (result.refused) return Response.json({ error: result.refused }, { status: 422 });
  if (result.signal) return Response.json({ error: "Drafting stopped before it finished. Try fewer questions at once." }, { status: 504 });
  const { obj } = extractJsonObject(result.buf);
  if (result.code !== 0 || !obj) {
    return Response.json({ error: "The AI CLI did not return draft answers. Check its connection in Config and try again." }, { status: 502 });
  }
  return Response.json({
    drafts: reviewWrittenAnswers(parsed.questions, obj, { cv, profile, notes }),
    notice: cliSubstitutionNotice(resolved),
  });
}
