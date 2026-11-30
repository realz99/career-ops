import fs from "node:fs";
import path from "node:path";
import * as yaml from "js-yaml";
import { careerOpsRoot, isRegularContainedFile, readApplications } from "@/lib/career-ops";
import { copilotData } from "@/lib/copilot-data.mjs";
import { getProfilePath } from "@/lib/core/profile-path.mjs";
import { resolvePdfIndexPath } from "@/lib/core/pdf-index";
import { discoverDocuments, encodeId } from "@/lib/documents";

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
    const documents = discoverDocuments({
      outputDir: path.join(root, "output"),
      manifestPath: await resolvePdfIndexPath(),
      workspaceRoot: root,
      isRegularContainedFile,
    });
    const files = documents.filter((d) => d.kind !== "unknown").map((d) => {
      const n = d.reportId ? Number(d.reportId) : NaN;
      const app = Number.isFinite(n)
        ? applications.find((a) => Number(/(\d+)-/.exec(a.report ?? "")?.[1]) === n)
        : undefined;
      return { id: encodeId(d.filename), name: d.filename, kind: d.kind, company: app?.company ?? "", role: app?.role ?? "", url: app?.url ?? "" };
    });
    // The master CV text, so the Copilot can score the page's advert against it
    // and ask the local bridge to tailor it. It stays on this machine.
    return Response.json({ ...data, files, cv: cv.slice(0, 60000) }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("[copilot] could not read the profile data:", err);
    return Response.json({ error: "Career Ops could not read your profile or CV. Check config/profile.yml." }, { status: 500 });
  }
}
