import fs from "node:fs";
import path from "node:path";
import { careerOpsRoot, findApplication, readReport } from "@/lib/career-ops";
import { atomicWrite } from "@/lib/core/safe-write";
import { archivedPosting } from "@/lib/report-posting.mjs";

export const MAX_CONTEXT = 4_000;

type Saved = { company: string; role: string; text: string; updatedAt: string };

/**
 * Kept per tracker row, which survives a re-evaluation; the report number does not.
 * A row number can be reused after a delete, so the file also names its role.
 */
function locate(n: string) {
  const app = /^\d+$/.test(n) ? findApplication(n) : undefined;
  if (!app) return null;
  return { app, file: path.join(careerOpsRoot(), ".career-ops-web", "role-context", `${parseInt(app.n, 10)}.json`) };
}

/** null when there is no such tracker row. */
export function readRoleContext(n: string): string | null {
  const at = locate(n);
  if (!at) return null;
  let raw: string;
  try {
    raw = fs.readFileSync(at.file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw err;
  }
  const saved = JSON.parse(raw) as Saved;
  return saved.company === at.app.company && saved.role === at.app.role ? saved.text : "";
}

export function writeRoleContext(n: string, text: string): boolean {
  const at = locate(n);
  if (!at) return false;
  const saved: Saved = { company: at.app.company, role: at.app.role, text, updatedAt: new Date().toISOString() };
  atomicWrite(at.file, JSON.stringify(saved, null, 2));
  return true;
}

/** The posting a row was evaluated from, out of its report. */
export function savedPosting(n: string): { url: string; description: string } | null {
  return archivedPosting(readReport(n)?.content ?? "");
}
