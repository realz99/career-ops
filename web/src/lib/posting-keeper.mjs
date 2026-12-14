/**
 * posting-keeper.mjs — keep the link and JD of an evaluate run, whatever
 * happens to the run.
 *
 * A JD that is in hand goes to a jds/ capture before the AI worker starts, with
 * NO pipeline row: nothing ticks a row when a web evaluation succeeds, so one
 * would stay Pending and the CLI pipeline would evaluate the posting again. A
 * link with no readable JD has nowhere else to live, so it becomes the usual
 * "note: url only" Pending row. The core's capture-jd.mjs does every write.
 *
 * Saving is best effort for the run (a failed save never blocks an evaluation)
 * but never silent: `note` says what was and was not kept.
 */

export const LINK_ONLY_NOTE = "Only the link was saved (Pipeline, Pending): no job description could be read. Paste it into the Job description box to save it too.";
export const SAVE_FAILED_NOTE = "The posting could not be saved for later. Keep your own copy of the link and text.";
const textNote = (file) => `Link and job description saved to jds/${file}.`;
const pastedNote = (file) => `Job description saved to jds/${file}.`;

/**
 * @param {(script: string, args: string[], opts?: {input?: string}) => Promise<{code: number, stdout: string, timedOut?: boolean, spawnFailed?: boolean}>} run
 */
export function createPostingKeeper(run) {
  let note = "";
  /** @type {"text" | "link" | ""} */
  let kept = "";

  /** No abort signal is passed on purpose: closing the tab must not lose the posting. */
  async function capture(args, input) {
    try {
      const result = await run("capture-jd", [...args, "--json"], { input });
      if (result.code !== 0 || result.timedOut || result.spawnFailed) return null;
      const saved = JSON.parse(result.stdout);
      return saved && saved.ok === true ? saved : null;
    } catch {
      return null;
    }
  }

  return {
    /** What the user should be told, or "". */
    get note() { return note; },
    get kept() { return kept; },
    /** The run reads a JD that an earlier capture already holds. */
    alreadyKept() { kept = "text"; },

    /**
     * @param {string} url may be empty when the JD was pasted without a link
     * @param {string} text
     * @param {{ fetched?: boolean }} [opts]
     */
    async keepText(url, text, { fetched = false } = {}) {
      const args = ["--text-file", "-", "--no-pipeline-row", ...(fetched ? ["--fetched"] : []), ...(url ? ["--url", url] : [])];
      const saved = await capture(args, text);
      if (saved && typeof saved.capture === "string") {
        kept = "text";
        const file = saved.capture.split(/[\\/]/).pop() ?? "";
        note = url ? textNote(file) : pastedNote(file);
        return saved.capture;
      } else {
        note = SAVE_FAILED_NOTE;
        return null;
      }
    },

    /** @param {string} url */
    async keepLink(url) {
      if (kept) return;
      // An empty stdin: without it the script would wait for text.
      const saved = await capture(["--url", url, "--text-file", "-"], "");
      if (saved) {
        kept = "link";
        note = LINK_ONLY_NOTE;
      } else {
        note = SAVE_FAILED_NOTE;
      }
    },
  };
}
