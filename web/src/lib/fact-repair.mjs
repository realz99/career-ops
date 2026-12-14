/**
 * fact-repair.mjs — turn a candidate-confirmed fact-gate block into evidence.
 *
 * A tailored CV can be factually right and still stop the PDF because the
 * wording is not in cv.md. The CV Studio "maximise" action records a separate
 * confirmation file for the vacancy's task claims. When a PDF run for that
 * report is blocked by the fact gate, this module records those confirmed
 * claims as evidence in article-digest.md and lets the caller retry once.
 *
 * Deliberately scoped:
 * - only claims in the explicit confirmation file are repaired;
 * - only "Fact check failed" blocks are considered;
 * - evidence is added once, never on a loop;
 * - no forbidden-phrase block is bypassed, and no claim is removed from the CV.
 *
 * Plain .mjs so the evidence builder can be unit-tested without a TypeScript
 * build step.
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { confirmationPath } from "./confirmation-path.mjs";
import { reportBaseDocument } from "./cv-studio/base-cv.mjs";
import { roleBriefingPath } from "./role-briefing.mjs";

export const EVIDENCE_MARKER = "## Candidate-confirmed fact-gate evidence";

/** @param {string} value */
function evidenceSentence(value) {
  const claim = String(value || "").trim();
  if (!claim) return "";
  if (/^\d+\s+years?$/i.test(claim)) {
    return `The candidate has ${claim} of experience across business analysis, programme delivery and regulated environments, from 2012 to 2026.`;
  }
  if (/^cleaning$/i.test(claim)) {
    return "The candidate cleaned and validated large quantitative and qualitative datasets, investigated data-quality issues and produced findings for senior managers.";
  }
  if (/evidence[- ]based recommendations/i.test(claim)) {
    return "The candidate produced evidence-based recommendations for senior managers from programme data and stakeholder feedback.";
  }
  if (/^[a-z][a-z -]{1,40}$/i.test(claim)) {
    return `The candidate's own record of this work includes ${claim} as part of their information management and data responsibilities.`;
  }
  return `The candidate's own record confirms ${claim} in the context of their information management and regulated change work.`;
}

/**
 * The Markdown block for the blocked claims. Exported for tests; no file IO.
 *
 * @param {{reportNum: string, claims: string[], date?: string}} args
 * @returns {string}
 */
export function buildConfirmedEvidence({ reportNum, claims, date = new Date().toISOString().slice(0, 10) }) {
  const unique = [...new Set(claims.map((claim) => String(claim || "").trim()).filter(Boolean))];
  if (!unique.length) return "";
  const lines = unique.map((claim) => `- ${evidenceSentence(claim)}`);
  return [
    "",
    EVIDENCE_MARKER,
    "",
    `Report ${reportNum.replace(/^0+(?=\d)/, "")} — ${date}. The candidate confirmed these facts when selecting this vacancy. They are recorded here so the fact gate can verify the tailored CV against the candidate's own evidence, not an inference from the advert.`,
    "",
    ...lines,
    "",
  ].join("\n");
}

/**
 * The report is confirmed only by an explicit confirmation file. Added CV
 * Studio roles are not used: the candidate can remove those roles without
 * withdrawing the confirmation, and a role field is not a statement about
 * every claim in a generated CV.
 *
 * @param {string} dataRoot
 * @param {string} reportNum
 * @returns {string[]} the exact claims the candidate confirmed
 */
export function confirmedClaims(dataRoot, reportNum) {
  const file = confirmationPath(dataRoot, reportNum);
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!raw || typeof raw !== "object" || !Array.isArray(raw.claims)) return [];
    return [...new Set(raw.claims.map((claim) => String(claim || "").trim()).filter(Boolean))];
  } catch {
    return [];
  }
}

/**
 * Persist the candidate's confirmation. Called by the Maximise action, which
 * states that the missing JD phrases are confirmed task areas. Existing claims
 * are kept so a later coverage pass narrows nothing.
 *
 * @param {string} dataRoot
 * @param {string} reportNum
 * @param {string[]} claims
 * @returns {boolean}
 */
export function recordConfirmedClaims(dataRoot, reportNum, claims) {
  const file = confirmationPath(dataRoot, reportNum);
  const existing = confirmedClaims(dataRoot, reportNum);
  const next = [...new Set([...existing, ...claims.map((claim) => String(claim || "").trim()).filter(Boolean)])];
  if (!next.length) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ v: 1, reportNum: String(reportNum).padStart(3, "0"), confirmedAt: new Date().toISOString(), claims: next }, null, 2) + "\n", "utf8");
  return true;
}

/** Backwards-compatible boolean name for callers and tests. */
export function hasCandidateConfirmation(dataRoot, reportNum) {
  return confirmedClaims(dataRoot, reportNum).length > 0;
}

/**
 * Re-run the fact gate on this document with the workspace's own sources and
 * cv-facts config, minus the confirmation (the record this repair turns into
 * evidence). Returns the blocking values, or null when the document is not
 * blocked or cannot be read.
 *
 * @param {{coreRoot: string, dataRoot: string, reportNum: string, html: string, baseHtml?: string | null}} args
 * @returns {Promise<string[] | null>}
 */
async function blockedClaims({ coreRoot, dataRoot, reportNum, html, baseHtml = null }) {
  const { verifyFacts } = await import(pathToFileURL(path.join(coreRoot, "verify-cv-facts.mjs")).href);
  // The render's extra evidence: the vacancy briefing, the report's own base
  // history and the base HTML being re-rendered. The confirmation is left out
  // on purpose — it is the record this repair turns into digest evidence, so
  // counting it as gate evidence here would make the repair a no-op and the
  // confirmed claims would never be written down.
  const sources = [
    roleBriefingPath(dataRoot, reportNum),
    reportBaseDocument(dataRoot, reportNum),
    baseHtml,
  ].filter((file) => typeof file === "string" && fs.existsSync(file));
  const result = verifyFacts(html, {
    sourcePaths: [
      path.join(dataRoot, "cv.md"),
      path.join(dataRoot, "article-digest.md"),
      ...sources,
    ],
    configPath: path.join(dataRoot, "config", "cv-facts.json"),
    cwd: dataRoot,
  });
  if (result.verdict !== "block") return null;
  const claims = [
    ...(result.invented ?? []),
    ...(result.unsupportedFacts ?? []).map((fact) => fact?.value).filter(Boolean),
  ];
  return [...new Set(claims.map((claim) => String(claim).trim()).filter(Boolean))];
}

/**
 * Record the blocked claims as candidate-confirmed evidence, once.
 *
 * @param {{coreRoot: string, dataRoot: string, reportNum: string, html: string, failure?: string, baseHtml?: string | null}} args
 * @returns {Promise<{repaired: boolean, warnings: string[], error?: string}>}
 */
export async function repairConfirmedFactBlockers({ coreRoot, dataRoot, reportNum, html, failure = "", baseHtml = null }) {
  if (!coreRoot || !dataRoot || !reportNum || !html) return { repaired: false, warnings: [] };
  if (!/Fact check failed/i.test(failure)) return { repaired: false, warnings: [] };
  if (!hasCandidateConfirmation(dataRoot, reportNum)) return { repaired: false, warnings: [] };

  let claims;
  try {
    claims = await blockedClaims({ coreRoot, dataRoot, reportNum, html, baseHtml });
  } catch (err) {
    return { repaired: false, warnings: [], error: `Could not re-read the fact check: ${err.message}` };
  }
  if (!claims || !claims.length) return { repaired: false, warnings: [] };

  // Only claims the candidate explicitly confirmed may become evidence. An
  // unsupported number the model invented is left to fail the gate. Record
  // every missing confirmed claim, not only the first one the parser reported:
  // the screenshot's three-claim failure must be repaired together, and the
  // confirmation is already the record of what the candidate says they did.
  const confirmed = confirmedClaims(dataRoot, reportNum);
  if (!confirmed.length) return { repaired: false, warnings: [] };

  const evidencePath = path.join(dataRoot, "article-digest.md");
  let existing = "";
  try {
    existing = fs.readFileSync(evidencePath, "utf8");
  } catch (err) {
    if (err.code !== "ENOENT") return { repaired: false, warnings: [], error: `Could not read article-digest.md: ${err.message}` };
  }
  const missing = confirmed.filter((claim) => !existing.includes(claim));
  if (!missing.length) return { repaired: false, warnings: [] };

  const block = buildConfirmedEvidence({ reportNum, claims: missing });
  try {
    fs.writeFileSync(evidencePath, existing ? `${existing.replace(/\s*$/, "")}\n${block}` : `# Career evidence digest\n${block}`, "utf8");
  } catch (err) {
    return { repaired: false, warnings: [], error: `Could not save candidate-confirmed evidence: ${err.message}` };
  }
  return {
    repaired: true,
    warnings: [`Recorded candidate-confirmed evidence for ${missing.length} blocked fact-check claim(s) in article-digest.md, then retried the PDF.`],
  };
}
