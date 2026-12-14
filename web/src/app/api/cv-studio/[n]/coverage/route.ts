import path from "node:path";
import { readJsonObject } from "@/lib/json-body";
import { loadStudio, missingDataFolderMessage } from "@/lib/cv-studio/server";
import { parseEdits, resolveStudio } from "@/lib/cv-studio/studio.mjs";
import { selectLibraryView } from "@/lib/cv-studio/library-view.mjs";
import { careerOpsRoot } from "@/lib/career-ops";
import { loadRoleLibraryModule } from "@/lib/role-library-module";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * Maximise reads the Role library instead of an AI engine.
 *
 * The action used to spawn a CLI and ask it to fill every missing phrase.
 * That blocked the button when no engine was set up, and it could take
 * minutes when one was. This route only reports the terms the tailored CV
 * does not cover and the library entries that illustrate them. It writes
 * nothing: the candidate confirms a sentence in the Role library panel, so
 * an imported example can never become a claim on its own.
 */
export async function POST(request: Request, { params }: { params: Promise<{ n: string }> }) {
  const body = await readJsonObject<{ edits?: unknown }>(request, { maxBytes: 250_000 });
  if (!body) return Response.json({ error: "bad json" }, { status: 400 });
  const folderError = missingDataFolderMessage();
  if (folderError) return Response.json({ error: folderError }, { status: 400 });

  const { n } = await params;
  const loaded = await loadStudio(n);
  if (!loaded.ok) return Response.json({ error: loaded.reason }, { status: 404 });

  const incoming = parseEdits(body.edits, loaded.doc.sourceHash);
  if (!incoming || incoming.stale) return Response.json({ error: "Reload CV Studio before checking coverage." }, { status: 409 });

  const { coverage } = resolveStudio(loaded.doc, incoming.edits);
  if (!coverage.missing.length) return Response.json({ missing: [], gaps: [], total: 0, noAi: true });

  let mod;
  try {
    mod = await loadRoleLibraryModule();
  } catch (error) {
    console.error(`cv-studio coverage: could not load lib/role-library.mjs: ${(error as Error).message}`);
    return Response.json({ error: "The Role library reader could not be loaded from the engine checkout." }, { status: 500 });
  }

  const dir = path.join(careerOpsRoot(), "data", "role-library");
  let library;
  try {
    library = mod.loadLibraryDirectory(dir);
  } catch (error) {
    console.error(`cv-studio coverage: could not read ${dir}: ${(error as Error).message}`);
    return Response.json({ error: `Could not read data/role-library: ${(error as Error).message}` }, { status: 500 });
  }
  if (library.errors.length) return Response.json({ error: library.errors.join(" ") }, { status: 500 });

  // coverageIdeas scores each missing phrase against the library. A
  // vacancy-wide ranking would add noise without a task, so this action asks
  // only for the gap list. selectLibraryView shapes the rows the panel renders.
  const ideas = mod.coverageIdeas(library.roles, coverage.missing, { limit: 3 });
  const view = selectLibraryView([], ideas, { missing: coverage.missing });

  return Response.json(
    { missing: coverage.missing, gaps: view.gaps, noAi: true },
    { headers: { "cache-control": "no-store" } },
  );
}
