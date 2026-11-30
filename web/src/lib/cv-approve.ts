import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { careerOpsRoot } from "@/lib/career-ops";
import { atomicWrite, resolveUserFileWriteTarget } from "@/lib/core/safe-write";
import { applyProposal } from "@/lib/cv-proposal.mjs";

export type CvBase = { hash: string; mtimeMs: number };
export type CvProposal = { section: string; after: string; replace: string; lines: string[] };

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const cvTarget = () => resolveUserFileWriteTarget(path.join(careerOpsRoot(), "cv.md"));

export function readCvBase(): { content: string; base: CvBase } {
  const file = cvTarget();
  const mtimeMs = fs.statSync(file).mtimeMs;
  const content = fs.readFileSync(file, "utf8");
  return { content, base: { hash: sha(content), mtimeMs } };
}

/** The one writer behind Approve: refuse a changed file, back up, write atomically, read back. */
export function approveProposal(proposal: CvProposal, base: CvBase): { ok: true; backup: string } | { ok: false; status: number; error: string } {
  const now = readCvBase();
  if (now.base.hash !== base.hash || now.base.mtimeMs !== base.mtimeMs) {
    return { ok: false, status: 409, error: "Your CV changed after this proposal was made, so nothing was written. Propose it again." };
  }
  const applied = applyProposal(now.content, proposal);
  if (!applied.ok) return { ok: false, status: 422, error: applied.error };
  const file = cvTarget();
  const mode = fs.statSync(file).mode & 0o777;
  const dir = path.join(careerOpsRoot(), ".career-ops-web", "backups", "cv");
  fs.mkdirSync(dir, { recursive: true });
  const bak = path.join(dir, `cv-${new Date().toISOString().replace(/[:.]/g, "-")}.md`);
  fs.writeFileSync(bak, now.content, { flag: "wx", mode });
  atomicWrite(file, applied.content);
  fs.chmodSync(file, mode); // the rename replaced a possibly private file
  if (fs.readFileSync(file, "utf8") !== applied.content) {
    return { ok: false, status: 500, error: `The CV did not read back as written. The previous version is in ${path.basename(bak)} in .career-ops-web/backups/cv.` };
  }
  return { ok: true, backup: path.basename(bak) };
}
