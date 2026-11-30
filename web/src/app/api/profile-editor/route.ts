import { readJsonObject } from "@/lib/json-body";
import { approveProposal, readCvBase, type CvBase, type CvProposal } from "@/lib/cv-approve";
import { applyProposal, buildProposalPrompt, checkGrounding, lineDiff, MAX_ADDITION, parseProposal } from "@/lib/cv-proposal.mjs";
import { runRewrite } from "@/lib/cv-studio/rewrite-run";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 150;

const FAILED: Record<string, string> = {
  "no-cli": "No AI CLI is set up. Choose one in Config.",
  unfenced: "This AI CLI cannot be limited to read-only access, so it did not run. Choose Claude or Codex in Config.",
  refused: "The AI CLI could not be started with read-only access, so nothing ran.",
  failed: "The AI CLI did not finish. Check that it is signed in, then try again.",
};
const error = (message: string, status: number, extra = {}) => Response.json({ error: message, ...extra }, { status });

// Propose an edit of cv.md. Writes nothing.
export async function POST(req: Request) {
  const body = await readJsonObject<{ input?: unknown; cliId?: unknown }>(req, { maxBytes: 32_768 });
  const input = typeof body?.input === "string" ? body.input.trim() : "";
  if (!input || typeof body?.cliId !== "string") return error("Write what you want to add first.", 400);
  if (input.length > MAX_ADDITION) return error(`Keep it under ${MAX_ADDITION} characters, or add it in parts.`, 400);
  let cv;
  try {
    cv = readCvBase();
  } catch {
    return error("cv.md could not be read. Add your CV first.", 400);
  }
  const run = await runRewrite(body.cliId, buildProposalPrompt(cv.content, input));
  if (!run.ok) return error(FAILED[run.reason] ?? FAILED.failed, 502);
  const proposal = parseProposal(run.reply);
  if (!proposal) return error("The AI CLI replied without a usable proposal. Try again.", 422);
  const applied = applyProposal(cv.content, proposal);
  if (!applied.ok) return error(`${applied.error} Nothing was written. Try again.`, 422);
  const grounding = checkGrounding({ cv: cv.content, input, replace: proposal.replace, lines: proposal.lines });
  if (grounding.refused.length) {
    return error(`The proposal added something you did not write (${grounding.refused.slice(0, 8).join(", ")}), so it was rejected. Nothing was written. Try again, or give that detail yourself.`, 422, { refused: grounding.refused });
  }
  return Response.json({ proposal, flagged: grounding.flagged, base: cv.base, diff: lineDiff(cv.content, applied.content), warning: run.warning });
}

// Approve: write the proposal, with the candidate's own inline edits, to cv.md.
export async function PUT(req: Request) {
  const body = await readJsonObject<{ proposal?: Partial<CvProposal>; base?: Partial<CvBase> }>(req, { maxBytes: 65_536 });
  const p = body?.proposal;
  const base = body?.base;
  if (typeof p?.section !== "string" || typeof p.after !== "string" || typeof p.replace !== "string" || !Array.isArray(p.lines) || !p.lines.every((l) => typeof l === "string")
    || typeof base?.hash !== "string" || typeof base.mtimeMs !== "number") return error("proposal and base required", 400);
  try {
    const result = approveProposal({ section: p.section, after: p.after, replace: p.replace, lines: p.lines }, { hash: base.hash, mtimeMs: base.mtimeMs });
    return result.ok ? Response.json(result) : error(result.error, result.status);
  } catch {
    return error("cv.md could not be written. Check the file, then try again.", 500);
  }
}
