import { postingUrlFrom, isTruncatedJd } from "./jd-prefetch.mjs";

/**
 * @param {unknown} input
 * @param {unknown} description
 * @returns {{ok: true, url: string, description: string} | {ok: false, error: string}}
 */
export function parseEvaluationPosting(input, description) {
  if (input !== undefined && typeof input !== "string") return { ok: false, error: "The posting URL must be text." };
  if (description !== undefined && typeof description !== "string") return { ok: false, error: "The job description must be text." };
  const url = typeof input === "string" ? input.trim() : "";
  const text = typeof description === "string" ? description.trim() : "";
  if (url && (!postingUrlFrom(url) || /\s/.test(url))) {
    return { ok: false, error: "Enter a full job-posting URL (https://…) or leave the URL blank." };
  }
  if (!url && !text) return { ok: false, error: "Enter a job URL or paste the full job description." };
  if (text.length > 60_000) return { ok: false, error: "The pasted job description exceeds 60,000 characters. Remove page navigation and other text outside the advert." };
  if (isTruncatedJd(text)) return { ok: false, error: "The pasted description is marked as truncated. Paste the complete advert." };
  return { ok: true, url, description: text };
}
