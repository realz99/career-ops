import fs from "node:fs";
import path from "node:path";
import { careerOpsRoot } from "@/lib/career-ops";
import { atomicWriteWithBackup } from "@/lib/core/safe-write";
import { readJsonObject } from "@/lib/json-body";
import { appendCandidateTask, removeCandidateTask } from "@/lib/role-library-store.mjs";
import { loadRoleLibraryModule, type LoadedLibrary, type RoleLibraryModule } from "@/lib/role-library-module";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The candidate's own task library, written from Settings.
 *
 * `my-tasks.json` is a candidate-authored file: the tasks in it are their
 * words, which is what makes them different from an imported library. Imported
 * files are never written here — an import carries a `count`, a source path and
 * its own warning, and appending to it would invalidate all three.
 *
 * The file still holds no employer and no date, so the panel does not treat a
 * task as a CV claim on its own: the candidate has to write the sentence and
 * confirm it before it replaces a bullet.
 *
 * The filename comes from the engine (`CANDIDATE_TASKS_FILE`), which is also
 * what `role-library.mjs --import` refuses to overwrite. One name, two writers
 * that agree.
 */

const MAX_BODY = 20_000;
const MY_TASKS_NOTE =
  "Tasks you added yourself. They are your own account, not a verified record — keep figures you could evidence if asked.";

function libraryDir(): string {
  return path.join(careerOpsRoot(), "data", "role-library");
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function oneLine(value: unknown): string {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function skillList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(oneLine).filter(Boolean);
  return oneLine(value)
    .split(",")
    .map((skill) => skill.trim())
    .filter(Boolean);
}

/** Existing tasks, or an empty list when the candidate has not added any. A
 *  malformed file is an error, never a reason to start again: that would drop
 *  tasks the candidate wrote. */
function readExisting(mod: RoleLibraryModule): { roles: Array<Record<string, unknown>>; notes: string[] } {
  const file = path.join(libraryDir(), mod.CANDIDATE_TASKS_FILE);
  let raw: string;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { roles: [], notes: [] };
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`${mod.CANDIDATE_TASKS_FILE} is not valid JSON: ${(error as Error).message}. Fix or remove it before adding a task.`);
  }
  const { library, errors } = mod.normalizeLibrary(parsed, { source: file });
  if (!library || errors.length) {
    throw new Error(`${mod.CANDIDATE_TASKS_FILE} could not be read: ${errors.slice(0, 3).join(" ")}`);
  }
  return { roles: library.roles as Array<Record<string, unknown>>, notes: library.notes };
}

/** Every installed library, with a malformed one an error rather than an empty
 *  list. One reader for all three verbs, so GET and the read-back after a write
 *  cannot disagree. */
function readLibraries(mod: RoleLibraryModule): LoadedLibrary {
  const directory = mod.loadLibraryDirectory(libraryDir());
  if (directory.errors.length) throw new Error(directory.errors.join(" "));
  return directory;
}

function shape(directory: LoadedLibrary) {
  const tasks = directory.roles
    .filter((role) => role.authored === "candidate")
    .sort((a, b) => Number(a.id) - Number(b.id));
  return { libraries: directory.libraries, tasks };
}

async function moduleOrError(): Promise<
  { ok: true; mod: RoleLibraryModule } | { ok: false; response: Response }
> {
  try {
    return { ok: true, mod: await loadRoleLibraryModule() };
  } catch (error) {
    console.error(`role-library: could not load lib/role-library.mjs: ${(error as Error).message}`);
    return {
      ok: false,
      response: Response.json({ error: "The role-library reader could not be loaded from the engine checkout." }, { status: 500 }),
    };
  }
}

// One writer at a time. Two settings tabs adding a task at the same moment
// would otherwise both read count N and one would overwrite the other's task.
let queue: Promise<unknown> = Promise.resolve();
function serialized<T>(work: () => Promise<T> | T): Promise<T> {
  const run = queue.then(work, work);
  queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function readFailure(error: unknown): Response {
  return Response.json({ error: `Could not read data/role-library: ${(error as Error).message}` }, { status: 500 });
}

export async function GET() {
  const loaded = await moduleOrError();
  if (!loaded.ok) return loaded.response;
  try {
    return Response.json(shape(readLibraries(loaded.mod)), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return readFailure(error);
  }
}

export async function POST(req: Request) {
  const loaded = await moduleOrError();
  if (!loaded.ok) return loaded.response;
  const { mod } = loaded;
  const body = await readJsonObject<Record<string, unknown>>(req, { maxBytes: MAX_BODY });
  if (!body) return Response.json({ error: "Could not read that task." }, { status: 400 });

  return serialized(async () => {
    let existing;
    try {
      existing = readExisting(mod);
    } catch (error) {
      return Response.json({ error: (error as Error).message }, { status: 409 });
    }
    const candidate = {
      title: body.title,
      seniority: body.seniority,
      domain: body.domain,
      bullet: body.bullet,
      skills: skillList(body.skills),
      situation: body.situation,
      task: body.task,
      action: body.action,
      result: body.result,
    };
    // The engine decides what a valid entry is; this route does not keep a
    // second set of rules. `count: 1` describes THE LIST BEING VALIDATED (one
    // candidate), not the file being written — passing the file's final count
    // here made the second task fail with "count says 2, file has 1 entries".
    const { library, errors } = mod.normalizeLibrary(
      { name: "My tasks", count: 1, authored: "candidate", roles: [candidate] },
      { source: path.join(libraryDir(), mod.CANDIDATE_TASKS_FILE), imported: today() },
    );
    if (!library || errors.length) {
      // The engine reports "role 1: bullet is required"; in a one-task form
      // that prefix is noise, so drop it.
      const problems = errors.map((problem) => problem.replace(/^role \d+: /, ""));
      return Response.json({ error: problems.join(" ") || "That task is not valid." }, { status: 400 });
    }
    const merged = appendCandidateTask(existing.roles, library.roles[0]);
    const stored = {
      name: "My tasks",
      version: "1.0",
      authored: "candidate",
      count: merged.count,
      updated: today(),
      notes: existing.notes.length ? existing.notes : [MY_TASKS_NOTE],
      roles: merged.roles,
    };
    try {
      atomicWriteWithBackup(path.join(libraryDir(), mod.CANDIDATE_TASKS_FILE), `${JSON.stringify(stored, null, 2)}\n`);
    } catch (error) {
      return Response.json({ error: `Could not save the task: ${(error as Error).message}` }, { status: 500 });
    }

    try {
      return Response.json({ ...shape(readLibraries(mod)), task: merged.task }, { headers: { "cache-control": "no-store" } });
    } catch (error) {
      return readFailure(error);
    }
  });
}

export async function DELETE(req: Request) {
  const loaded = await moduleOrError();
  if (!loaded.ok) return loaded.response;
  const { mod } = loaded;
  const url = new URL(req.url);
  const requested = url.searchParams.get("file");
  const id = Number(url.searchParams.get("id"));
  if (requested !== mod.CANDIDATE_TASKS_FILE) {
    return Response.json({ error: "Only tasks you added in Settings can be removed here." }, { status: 400 });
  }
  if (!Number.isInteger(id) || id < 1) return Response.json({ error: "Choose a task to remove." }, { status: 400 });

  return serialized(async () => {
    let existing;
    try {
      existing = readExisting(mod);
    } catch (error) {
      return Response.json({ error: (error as Error).message }, { status: 409 });
    }
    const merged = removeCandidateTask(existing.roles, id);
    if (!merged.removed) {
      return Response.json({ error: "That task is no longer in My tasks." }, { status: 404 });
    }
    const stored = {
      name: "My tasks",
      version: "1.0",
      authored: "candidate",
      count: merged.count,
      updated: today(),
      notes: existing.notes.length ? existing.notes : [MY_TASKS_NOTE],
      roles: merged.roles,
    };
    const file = path.join(libraryDir(), mod.CANDIDATE_TASKS_FILE);
    try {
      // No tasks left: remove the file instead of leaving an empty library in
      // every count. The previous write's .bak still holds the removed task for
      // anyone who needs to recover it.
      if (merged.roles.length) atomicWriteWithBackup(file, `${JSON.stringify(stored, null, 2)}\n`);
      else fs.rmSync(file, { force: true });
    } catch (error) {
      return Response.json({ error: `Could not remove the task: ${(error as Error).message}` }, { status: 500 });
    }
    try {
      return Response.json(shape(readLibraries(mod)), { headers: { "cache-control": "no-store" } });
    } catch (error) {
      return readFailure(error);
    }
  });
}
