import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { resolveCli } from "@/lib/clis";
import { careerOpsRoot, rootScript, findReportFile, readMemory } from "@/lib/career-ops";
import { resolveCodeRoot } from "@/lib/core/code-root.mjs";
import { readJsonObject } from "@/lib/json-body";
import { buildAnswerPrompt } from "@/lib/apply/answer-prompt.mjs";
import { runPlanner, type PlannerField } from "@/lib/apply/planner";
import { toAnswers } from "@/lib/apply/planner-answers.mjs";
import { buildSaveFromCurrent, buildSavePayload, mayReplaceSection } from "@/lib/apply/answers-snapshot.mjs";
import { mergeFormSnapshot, snapshotFromForm } from "@/lib/apply/apply-form-snapshot.mjs";
import { readAnswersSection } from "@/lib/apply/answers-read.mjs";
import { sanitizeQuestions, wordCapFrom, type Question } from "@/lib/apply/questions.mjs";
import { isSensitiveQuestion } from "@/lib/apply/sensitive-questions.mjs";
import { extractJsonObject } from "@/lib/extract-json-object.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 320;

// Application follow-up questions, against a REPORT rather than a live form.
//
// Applications routinely ask free-text questions ("Describe a workflow you've
// changed using AI, under 150 words"). Until now the only way to draft one was
// /api/apply/prefill, which requires an open Playwright session, so whenever the
// apply flow could not open the employer's form the drafting capability went
// with it, even though drafting needs no browser at all.
//
// GET  ?n=<report>                          → the questions stored on that report
// GET  ?n=<report>&full=1                   → all groups, for restoring the live form
// POST {n, questions[]}                     → save questions (no drafting)
// POST {n, questions[], draft:true, cliId}  → draft the unanswered ones, then save
// POST {n, apply:{fields,answers}}          → save what the live apply form holds
//
// Storage is the report's `## Application Answers` section, written through the
// core application-answers.mjs, so the CLI `apply` mode reads back exactly what
// the web UI wrote (modes/apply.md step 4 already says to reuse it).

type Stored = {
  /** A `## Application Answers` section exists on this report. */
  present: boolean;
  /**
   * We know what that section holds. False means the core reader was
   * unavailable or threw, so `rest` below is empty because nothing was read, not
   * because nothing is there. Saving over that would delete it.
   */
  readable: boolean;
  date: string;
  state: string;
  freeText: Question[];
  source?: "saved" | "block-h";
  /** The three groups this panel does not edit, carried so a save cannot drop them. */
  rest: { selections: unknown[]; fieldValues: unknown[]; files: unknown[] };
};

const EMPTY_REST = { selections: [], fieldValues: [], files: [] };

const UNREADABLE_SECTION =
  "this report already has an Application Answers section that could not be read, and saving replaces the whole section. Update application-answers.mjs in your career-ops checkout, then try again.";

const SECTION_CHANGED =
  "the Application Answers section on this report changed or became unreadable while you worked, and saving replaces the whole section. Reload the page, then try again.";

/**
 * Load application-answers.mjs out of the user's career-ops checkout.
 *
 * pathToFileURL, not a hand-built `file://` string: a Windows path or a space in
 * the project path does not survive naive concatenation, and CI runs Windows.
 * Mirrors the loader in lib/core/text-key.ts.
 */
async function loadCore(): Promise<Record<string, Function> | null> {
  const core = path.join(resolveCodeRoot(process.cwd(), process.env), "application-answers.mjs");
  return import(/* webpackIgnore: true */ pathToFileURL(core).href).catch(() => null);
}

/**
 * Read the stored section through the core parser, the module that owns the format.
 *
 * fs and the dynamic import live here; what the bytes mean lives in
 * answers-read.mjs, which is also where `readable` gets its strict meaning: a
 * section that only partially parsed still renders (the page is editable), but
 * no save replaces it.
 */
async function readStored(file: string): Promise<Stored> {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    // The report cannot be opened at all, so whether it holds a section is
    // unknowable. Assume it does: a refused save is recoverable, a replaced
    // section is not.
    return { present: true, readable: false, date: "", state: "", freeText: [], rest: EMPTY_REST };
  }

  const mod = await loadCore();
  return readAnswersSection(mod, text) as Stored;
}

/**
 * Persist through the core script so the CLI and the web UI produce a
 * byte-identical section. The payload, including the three groups this panel
 * does not edit, is built by answers-snapshot.mjs; see its tests for why.
 */
function writeStored(file: string, snapshot: ReturnType<typeof buildSavePayload>): Promise<{ ok: boolean; error?: string }> {
  const { state } = snapshot;
  const payload = JSON.stringify(snapshot);
  const tmp = path.join(os.tmpdir(), `co-answers-${process.pid}-${randomUUID()}.json`);
  fs.writeFileSync(tmp, payload);
  return new Promise((resolve) => {
    // process.execPath + windowsHide: see api/doctor/route.ts — a stale inherited
    // console kills every child with 0xC0000142 on Windows; never inherit one.
    execFile(
      process.execPath,
      [rootScript("application-answers"), "--report", file, "--input", tmp, "--state", state],
      { cwd: resolveCodeRoot(process.cwd(), process.env), timeout: 20_000, windowsHide: true },
      (err, _out, stderr) => {
        try {
          fs.unlinkSync(tmp);
        } catch {
          /* best effort */
        }
        if (err) resolve({ ok: false, error: (stderr || err.message).slice(0, 200) });
        else resolve({ ok: true });
      },
    );
  });
}

/**
 * The questions stored on a report, for the panel's first render.
 *
 * `rest` is stripped from the reply: the three groups the panel does not edit are
 * carried by the server across a save, and shipping them to a browser that has no
 * use for them only invites a client that starts round-tripping them.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const n = url.searchParams.get("n")?.trim() ?? "";
  if (!n) return Response.json({ error: "a report number is required" }, { status: 400 });
  // findReportFile enforces containment under the project root.
  const file = findReportFile(n);
  if (!file) return Response.json({ error: `no report found for #${n}` }, { status: 404 });
  const stored = await readStored(file);
  // The live apply form restores text inputs and selects as well as free text.
  // Keep the default reply narrow for the job-page panel, which edits only the
  // free-text group and has no use for the rest.
  if (url.searchParams.get("full") === "1") {
    return Response.json({
      present: stored.present,
      date: stored.date,
      state: stored.state,
      freeText: stored.freeText,
      selections: stored.rest.selections,
      fieldValues: stored.rest.fieldValues,
      ...(stored.source ? { source: stored.source } : {}),
    });
  }
  const { rest: _rest, readable: _readable, ...plain } = stored;
  return Response.json(plain);
}

/**
 * Save questions onto a report, optionally drafting the blank ones first.
 *
 * Drafting never touches an answer that already has text, and never touches a
 * sensitive question at all. Nothing here submits anything to an employer: the
 * report is the only thing written.
 */
export async function POST(req: Request) {
  const body = await readJsonObject<{
    n?: string;
    questions?: unknown;
    draft?: boolean;
    cliId?: string;
    state?: string;
    apply?: { fields?: unknown; answers?: unknown; clear?: boolean };
  }>(req);
  if (!body) return Response.json({ error: "bad json" }, { status: 400 });

  const n = String(body.n ?? "").trim();
  if (!n) return Response.json({ error: "a report number is required" }, { status: 400 });
  const file = findReportFile(n);
  if (!file) return Response.json({ error: `no report found for #${n}` }, { status: 404 });

  // The live apply form's autosave. It carries every visible field, including
  // blanks: a blank is how a cleared box removes the old saved answer. The
  // merge keeps questions this form does not show (the job-page panel, the
  // CLI's other groups), and never reopens a submitted section.
  if (body.apply) {
    const fields = Array.isArray(body.apply.fields) ? body.apply.fields : [];
    if (fields.length === 0) return Response.json({ error: "no form fields to save" }, { status: 400 });
    const incoming = snapshotFromForm(fields, body.apply.answers);
    // An extraction that found only empty boxes must not wipe what is stored —
    // unless the person actually edited the form (clear:true), in which case an
    // all-blank snapshot is an intentional removal of the matching answers.
    if (incoming.count === 0 && body.apply.clear !== true) return Response.json({ ok: true, saved: 0 });
    const current = await readStored(file);
    if (!mayReplaceSection(current)) {
      return Response.json({ error: UNREADABLE_SECTION }, { status: 409 });
    }
    const payload = mergeFormSnapshot({
      stored: {
        state: current.state,
        freeText: current.freeText,
        selections: current.rest.selections,
        fieldValues: current.rest.fieldValues,
        files: current.rest.files,
      },
      incoming,
    });
    const written = await writeStored(file, payload);
    if (!written.ok) return Response.json({ error: `could not save: ${written.error}` }, { status: 500 });
    return Response.json({ ok: true, saved: incoming.count, snapshot: payload });
  }

  const questions = sanitizeQuestions(body.questions);
  if (questions.length === 0) return Response.json({ error: "add at least one question" }, { status: 400 });

  // Read once up front only to refuse early, before planner minutes are spent.
  // The save itself re-reads: drafting takes minutes, and the CLI `apply` mode
  // can write the other answer groups or flip the section's state against the
  // same report in that window (see buildSaveFromCurrent).
  const stored = await readStored(file);
  if (!mayReplaceSection(stored)) {
    return Response.json({ error: UNREADABLE_SECTION }, { status: 409 });
  }
  const save = async (qs: Question[]) => {
    const planned = await buildSaveFromCurrent({
      readCurrent: () => readStored(file),
      questions: qs,
      state: body.state,
    });
    if (planned.conflict || !planned.payload) {
      return { ok: false as const, conflict: true as const };
    }
    const written = await writeStored(file, planned.payload);
    return { ...written, conflict: false as const };
  };

  if (!body.draft) {
    const saved = await save(questions);
    if (saved.conflict) return Response.json({ error: SECTION_CHANGED }, { status: 409 });
    if (!saved.ok) return Response.json({ error: `could not save: ${saved.error}` }, { status: 500 });
    return Response.json({ ok: true, questions, drafted: 0 });
  }

  const cliId = String(body.cliId ?? "").trim();
  if (!cliId) return Response.json({ error: "no CLI selected to draft with" }, { status: 400 });
  const resolved = resolveCli(cliId);
  if (!resolved) return Response.json({ error: `CLI '${cliId}' not found on this machine` }, { status: 400 });

  // Only draft what is still blank, so an answer the user wrote or edited is
  // never silently overwritten by a regenerated one.
  const blank = questions.filter((q) => !q.answer.trim());
  // Sensitive questions are held back BEFORE the planner runs, not filtered out
  // of its reply. The planner is told to refuse them, but a refusal it declines
  // to make comes back as a confident invented answer about the candidate's visa
  // status or pay, so the safest generated value is the one never generated.
  // Each question carries the planner field id it was given, rather than the id
  // being rebuilt from a list position forty lines further down. The old form,
  // `todo.indexOf(q)`, worked only while `filter` kept the same object
  // references: insert one `.map()` between here and the merge and it returns -1
  // for every question, every draft is silently discarded, and nothing errors.
  const todo = blank.filter((q) => !isSensitiveQuestion(q.question)).map((q, i) => ({ q, id: `q${i}` }));
  if (todo.length === 0) {
    const saved = await save(questions);
    if (saved.conflict) return Response.json({ error: SECTION_CHANGED }, { status: 409 });
    if (!saved.ok) return Response.json({ error: `could not save: ${saved.error}` }, { status: 500 });
    return Response.json({
      ok: true,
      questions,
      drafted: 0,
      note:
        blank.length > todo.length
          ? "left blank on purpose: legal, visa, work authorization, salary and demographic questions are yours to answer"
          : "every question already had an answer",
    });
  }

  const title = path.basename(file).replace(/^\d+-/, "").replace(/-\d{4}-\d{2}-\d{2}\.md$/, "").replace(/-/g, " ");
  // The cap is stated inside the question text, but stating it again as its own
  // field is what the planner acts on: buildAnswerPrompt renders it as
  // `[max N words]` and tells the planner to respect it. Parsing the cap for the
  // panel's counter and then not passing it here is how a question saying "in 50
  // words or fewer" came back at the flat ~120-word default, over the employer's
  // limit, with nothing but a red counter to show for it.
  const fields: PlannerField[] = todo.map(({ q, id }) => ({
    id,
    type: "textarea",
    label: q.question,
    required: false,
    maxWords: wordCapFrom(q.question),
  }));

  const t0 = Date.now();
  const logPath = path.join(careerOpsRoot(), ".career-ops-web", "answers.log");
  const log = (m: string) => {
    try {
      fs.mkdirSync(path.dirname(logPath), { recursive: true });
      fs.appendFileSync(logPath, `${new Date().toISOString()} [+${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}\n`);
    } catch {
      /* diagnostics are best effort; never fail a draft over a log write */
    }
  };

  const run = await runPlanner({
    cliId,
    spec: resolved.spec,
    binPath: resolved.binPath,
    prompt: buildAnswerPrompt({ title, fields, memory: readMemory().trim() }),
    fieldCount: fields.length,
    cwd: careerOpsRoot(),
    t0,
    log,
  });

  if (!run.buf.trim()) {
    return Response.json(
      { error: run.signal ? "the planner was killed before answering" : "the planner produced no output" },
      { status: 500 },
    );
  }

  const { obj, truncated } = extractJsonObject(run.buf);
  if (!obj) return Response.json({ error: "could not read the planner's answer" }, { status: 500 });
  const answers = toAnswers(obj);

  // Collect first, merge second. A `.map()` that also increments an outer counter
  // reads as a transformation while being a loop with a side effect, and the two
  // halves drift the moment either is edited.
  const drafts = new Map<Question, string>();
  for (const { q, id } of todo) {
    // Said twice on purpose. `todo` already excluded these, so no value for one
    // can exist; this line is what keeps that true after a later edit changes how
    // `todo` is built. A guarantee stated only as a side effect of a filter three
    // screens up is one edit away from being gone.
    if (isSensitiveQuestion(q.question)) continue;
    const answer = answers[id];
    // needs_confirmation is the planner's own refusal flag. It is a second signal
    // rather than the guarantee: the guarantee is the predicate above.
    if (!answer || answer.needs_confirmation || !answer.value.trim()) continue;
    drafts.set(q, answer.value);
  }

  const merged = questions.map((q) => {
    const draft = drafts.get(q);
    return draft === undefined ? q : { ...q, answer: draft };
  });
  const drafted = drafts.size;

  const saved = await save(merged);
  if (saved.conflict) return Response.json({ error: SECTION_CHANGED }, { status: 409 });
  if (!saved.ok) return Response.json({ error: `drafted, but could not save: ${saved.error}` }, { status: 500 });
  return Response.json({
    ok: true,
    questions: merged.map((q) => ({ ...q, maxWords: wordCapFrom(q.question) })),
    drafted,
    truncated,
  });
}
