import fs from "node:fs";
import path from "node:path";
import * as yaml from "js-yaml";
import { careerOpsRoot, isRegularContainedFile, readApplications } from "@/lib/career-ops";
import { copilotData } from "@/lib/copilot-data.mjs";
import { copilotFileList } from "@/lib/copilot-files.mjs";
import { pdfIndexEntriesByReport } from "@/lib/apply/cv-selection.mjs";
import { getProfilePath } from "@/lib/core/profile-path.mjs";
import { resolvePdfIndexPath } from "@/lib/core/pdf-index";
import { discoverDocuments } from "@/lib/documents";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A missing file is empty; any other read failure is an error the user sees. */
function readOptional(file: string): string {
  try {
    return fs.readFileSync(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw err;
  }
}

// What the browser Copilot fills application forms with. Read-only.
export async function GET() {
  const root = careerOpsRoot();
  try {
    const cv = readOptional(path.join(root, "cv.md"));
    const data = copilotData(yaml.load(readOptional(getProfilePath(root))), cv);
    const applications = readApplications();
    const indexPath = await resolvePdfIndexPath();
    const documents = discoverDocuments({
      outputDir: path.join(root, "output"),
      manifestPath: indexPath,
      workspaceRoot: root,
      isRegularContainedFile,
    });
    // The manifest's current file per report and kind, read by the same helper
    // the View/Download routes use, so the panel offers exactly the file
    // `?n=<report>` opens. One rule for "this role's CV", not an mtime tiebreak.
    const indexText = indexPath ? readOptional(indexPath) : "";
    const currentFiles = new Map<string, string>();
    for (const kind of ["cv", "cover"] as const) {
      for (const [report, entry] of pdfIndexEntriesByReport(indexText, kind)) {
        const name = entry.path ? path.basename(entry.path) : "";
        if (name) currentFiles.set(`${kind}:${report}`, name);
      }
    }
    // One entry per role's current CV/cover, attributed through the same report
    // resolver the Documents page uses; see copilot-files.mjs for the rest.
    const files = copilotFileList(documents, applications, currentFiles);
    // The master CV text, so the Copilot can score the page's advert against it
    // and ask the local bridge to tailor it. It stays on this machine.
    return Response.json({ ...data, files, cv: cv.slice(0, 60000) }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("[copilot] could not read the profile data:", err);
    return Response.json({ error: "Career Ops could not read your profile or CV. Check config/profile.yml." }, { status: 500 });
  }
}
