/**
 * Some runtimes reject a prompt over a hard character cap before any model turn
 * (CoS's control API uses 64,000). Return the user-facing refusal, or null when
 * the prompt fits, so every route shares one prompt-size boundary.
 */
/**
 * @param {{
 *   prompt: string,
 *   maxPromptChars?: number,
 *   label?: string,
 *   name?: string,
 *   focused?: boolean,
 *   hasJobDescription?: boolean,
 * }} options
 * @returns {string | null}
 */
export function promptBudgetError({
  prompt,
  maxPromptChars,
  label = "run",
  name = "the selected CLI",
  focused = false,
  hasJobDescription = false,
} = {}) {
  if (!maxPromptChars || prompt.length <= maxPromptChars) return null;
  const guidance = focused
    ? "Choose fewer evaluation sections"
    : hasJobDescription
      ? "Paste a shorter job description"
      : "Shorten the request";
  return `This ${label} prompt is ${prompt.length.toLocaleString()} characters, over ${name}'s ${maxPromptChars.toLocaleString()}-character limit. ${guidance}. No AI run was started.`;
}
