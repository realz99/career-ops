import { runCoreCli } from "@/lib/core-cli";

/**
 * Civil Service Jobs postings, prepared by the core's csj-advert.mjs.
 *
 * CSJ puts a human check in front of every advert, so a link alone cannot be
 * read by fetch-jd or the worker's WebFetch. The user pastes the advert with
 * the link; the core turns the search-result link into the advert's stable
 * `jobs.cgi?jcode=` link and lifts the key fields (closing date, salary, grade,
 * location, reference) into a header. This only orchestrates that script, so
 * the web and CLI paths cannot disagree on what a CSJ posting is.
 */

export const CSJ_PASTE_MESSAGE =
  "Civil Service Jobs shows a 'confirm you're a real person' check before each advert, so the app cannot open the link itself. Open the link in your browser, press Ctrl+A then Ctrl+C, and paste the page into the Job description box with the link. No AI run was started.";

/** Cheap test before spawning the core script: a CSJ link, or text with CSJ's "Apply before" line. */
export function mightBeCsj(url: string, description: string | undefined): boolean {
  return /civilservicejobs\.service\.gov\.uk/i.test(url) || /^\s*apply before\b/im.test(description ?? "");
}

export type CsjPosting = { csj: boolean; url: string; description: string | undefined };

/**
 * Stable link and structured advert for a CSJ posting. Anything else, or any
 * failure of the core script, comes back unchanged.
 */
export async function prepareCsjPosting(url: string, description: string | undefined, signal?: AbortSignal): Promise<CsjPosting> {
  const unchanged: CsjPosting = { csj: false, url, description };
  if (!mightBeCsj(url, description)) return unchanged;
  const args = ["--text-file", "-", "--json"];
  if (url) args.unshift("--url", url);
  const result = await runCoreCli("csj-advert", args, { input: description ?? "", signal });
  if (result.code !== 0 || result.timedOut || result.spawnFailed) return unchanged;
  try {
    const parsed = JSON.parse(result.stdout) as { csj?: unknown; url?: unknown; text?: unknown };
    if (parsed.csj !== true) return unchanged;
    const nextUrl = typeof parsed.url === "string" && parsed.url ? parsed.url : url;
    const text = typeof parsed.text === "string" && parsed.text.trim() ? parsed.text : description;
    return { csj: true, url: nextUrl, description: text };
  } catch {
    return unchanged;
  }
}
