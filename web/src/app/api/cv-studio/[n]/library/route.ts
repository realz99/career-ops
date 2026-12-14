import path from "node:path";
import { careerOpsRoot } from "@/lib/career-ops";
import { loadStudio, missingDataFolderMessage } from "@/lib/cv-studio/server";
import { bulletShown, resolveStudio } from "@/lib/cv-studio/studio.mjs";
import { selectLibraryView } from "@/lib/cv-studio/library-view.mjs";
import { loadRoleLibraryModule } from "@/lib/role-library-module";

export const runtime = "nodejs";

/**
 * The library entries that fit this report, plus the ones that would illustrate
 * each keyword the tailored CV does not cover.
 *
 * Read-only and never cached: the panel opens after the candidate has edited
 * bullets, so a cached list would describe a CV that no longer exists. Missing
 * library files are an empty result (the candidate has not imported one);
 * malformed ones are a 500, so one broken export is visible rather than
 * silently reported as "no library".
 *
 * `bullets` is the list a confirmed task may replace. Its `keywords` are the
 * ones the bullet already counts toward coverage: applying a custom sentence
 * replaces that set, so passing them back keeps terms the task does not mention
 * from silently dropping out of the ATS count.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ n: string }> }) {
  const folderError = missingDataFolderMessage();
  if (folderError) return Response.json({ error: folderError }, { status: 400 });

  const { n } = await params;
  const loaded = await loadStudio(n);
  if (!loaded.ok) return Response.json({ error: loaded.reason }, { status: 404 });

  const { doc, edits } = loaded;
  const resolved = resolveStudio(doc, edits);

  let mod;
  try {
    mod = await loadRoleLibraryModule();
  } catch (error) {
    console.error(`cv-studio library: could not load lib/role-library.mjs: ${(error as Error).message}`);
    return Response.json({ error: "The role library reader could not be loaded from the engine checkout." }, { status: 500 });
  }

  const dir = path.join(careerOpsRoot(), "data", "role-library");
  let library;
  try {
    library = mod.loadLibraryDirectory(dir);
  } catch (error) {
    console.error(`cv-studio library: could not read ${dir}: ${(error as Error).message}`);
    return Response.json({ error: `Could not read data/role-library: ${(error as Error).message}` }, { status: 500 });
  }
  if (library.errors.length) {
    return Response.json({ error: library.errors.join(" ") }, { status: 500 });
  }

  // No keywords is not "every entry matches". `rankRoles` returns the whole
  // filtered library when it has nothing to score, which would let a report
  // without a keyword section present six arbitrary entries as matches. The
  // view is also given the uncapped ranking, so its "further matches" count is
  // the real remainder rather than the remainder of a pre-trimmed list.
  const matches = doc.keywords.length ? mod.rankRoles(library.roles, { keywords: doc.keywords }) : [];
  const view = selectLibraryView(
    matches,
    doc.keywords.length ? mod.coverageIdeas(library.roles, resolved.coverage.missing, { limit: 3 }) : [],
    { missing: resolved.coverage.missing, limit: 6 },
  );

  const bullets = doc.sections
    // A bullet in a hidden section is not in the CV: offering it would let a
    // replacement be saved while the preview and coverage ignore it.
    .filter((section) => section.kind === "experience" && !resolved.view.hidden.has(section.id))
    .flatMap((section) =>
      section.items
        .filter((item) => !resolved.view.hidden.has(item.id))
        .flatMap((item) =>
          item.bullets
            .filter((bullet) => !resolved.view.hidden.has(bullet.id))
            .map((bullet) => {
              const shown = bulletShown(bullet, edits);
              return {
                id: bullet.id,
                role: [item.role, item.label].filter(Boolean).join(" · "),
                text: shown.text,
                keywords: shown.keywords,
              };
            }),
        ),
    )
    .filter((bullet) => bullet.text.trim())
    .slice(0, 60);

  return Response.json(
    {
      libraries: library.libraries,
      total: library.roles.length,
      keywords: doc.keywords.length,
      missing: resolved.coverage.missing,
      ...view,
      bullets,
    },
    { headers: { "cache-control": "no-store" } },
  );
}
