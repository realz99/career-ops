/**
 * run-log.mjs — the markdown log of a finished worker, under the data root.
 * The page saves it through /api/runs/save; a run whose page went away has
 * /api/run write the same file.
 */
import fs from "node:fs";
import path from "node:path";

/** @param {unknown} id */
export function safeRunId(id) {
  return String(id ?? "").replace(/[^a-z0-9_-]/gi, "");
}

/**
 * @typedef {{ id?: string, title?: string, page?: string, input?: string, status?: string,
 *   gate?: { reason: string, message: string, confirmationRequired: boolean },
 *   result?: { score: number | null, summary?: string }, steps?: { kind: string, label: string }[],
 *   output?: string, disconnectedAt?: string, error?: string }} RunLog
 */

/** @param {RunLog} b */
export function runLogMarkdown(b) {
  const steps = (Array.isArray(b.steps) ? b.steps : []).map((s) => `- ${s.kind === "tool" ? `🔧 ${s.label}` : s.label}`).join("\n");
  const verdict = b.result?.score != null ? `${b.result.score}/5 — ${b.result.summary || ""}` : "—";
  return `# Web run · ${b.title || b.id}

- id: ${b.id}
- page: ${b.page || "-"}
- input: ${b.input || "-"}
${b.status ? `- status: ${b.status}\n` : ""}${b.disconnectedAt ? `- client disconnected at ${b.disconnectedAt}\n` : ""}- verdict: ${verdict}
${b.gate ? `
## Evaluation stop
- reason: ${b.gate.reason}
- confirmation required: ${b.gate.confirmationRequired ? "yes" : "no"}

${b.gate.message.trim()}
` : ""}${b.error ? `
## Error
${b.error}
` : ""}

## Steps
${steps}

## Output
${b.output || ""}
`;
}

/**
 * @param {string} root
 * @param {RunLog} log
 */
export function writeRunLog(root, log) {
  const id = safeRunId(log.id);
  if (!id) throw new Error("run log id required");
  const dir = path.join(root, ".career-ops-web", "runs");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${id}.md`), runLogMarkdown(log));
}

/**
 * The score line of a worker's text.
 * @param {string} text
 */
export function verdictOf(text) {
  const m = text.match(/VERDICT:\s*(\d+(?:\.\d+)?)\s*\/\s*5\s*[—:|-]+\s*(.+)/i);
  return m ? { score: Number(m[1]), summary: m[2].trim().replace(/\s+/g, " ").slice(0, 90) } : undefined;
}
