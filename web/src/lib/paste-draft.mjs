/**
 * paste-draft.mjs — keep Add job's pasted input across a page refresh.
 *
 * A job advert can be long, and the sites that need it pasted are often the
 * ones that make the user fetch it again. Drafts live in sessionStorage rather
 * than localStorage: this is unsaved input, not a saved posting, and it should
 * disappear when the tab is closed. The server remains the only place a
 * captured advert is stored.
 *
 * No node builtins: this module is bundled for the browser and imported by
 * node --test.
 */

export const QUICK_EVALUATE_DRAFT_KEY = "career-ops:quick-evaluate-draft";
export const PASTE_JOB_DRAFT_KEY = "career-ops:paste-job-draft";

const TABS = new Set(["link", "paste"]);
const asText = (value) => (typeof value === "string" ? value : "");

/**
 * Normalize the URL/description form's draft. sessionStorage is user-editable,
 * so unknown fields are dropped and a bad tab or non-string URL must not break
 * the form on mount.
 *
 * @param {{ url?: unknown, description?: unknown, captureTitle?: unknown, tab?: unknown }} value
 * @returns {{ url: string, description: string, captureTitle: string | null, tab: "link" | "paste" }}
 */
export function quickEvaluateDraft(value = {}) {
  const fields = value && typeof value === "object" ? value : {};
  return {
    url: asText(fields.url),
    description: asText(fields.description),
    captureTitle: typeof fields.captureTitle === "string" ? fields.captureTitle : null,
    tab: TABS.has(fields.tab) ? /** @type {"link" | "paste"} */ (fields.tab) : "link",
  };
}

/**
 * The draft as it should be stored, or null when there is nothing to restore.
 *
 * @param {unknown} value
 * @returns {ReturnType<typeof quickEvaluateDraft> | null}
 */
export function quickEvaluateDraftFrom(value) {
  if (!value || typeof value !== "object") return null;
  const draft = quickEvaluateDraft(value);
  if (!draft.url && !draft.description && !draft.captureTitle) return null;
  return draft;
}

/**
 * Normalize the Paste text form's draft.
 *
 * @param {{ text?: unknown, company?: unknown, role?: unknown }} value
 * @returns {{ text: string, company: string, role: string }}
 */
export function pasteJobDraft(value = {}) {
  const fields = value && typeof value === "object" ? value : {};
  return { text: asText(fields.text), company: asText(fields.company), role: asText(fields.role) };
}

/**
 * The draft as it should be stored, or null when there is nothing to restore.
 *
 * @param {unknown} value
 * @returns {{ text: string, company: string, role: string } | null}
 */
export function pasteJobDraftFrom(value) {
  if (!value || typeof value !== "object") return null;
  const draft = pasteJobDraft(value);
  if (!draft.text && !draft.company && !draft.role) return null;
  return draft;
}

/** The tab's sessionStorage, or null when storage is blocked/unavailable. */
export function sessionStorageOrNull() {
  try {
    return typeof globalThis !== "undefined" && globalThis.sessionStorage ? globalThis.sessionStorage : null;
  } catch {
    return null;
  }
}

/**
 * Read a stored object, treating malformed or blocked storage as "no draft".
 * A read failure must never stop the form mounting.
 *
 * @param {Storage | null} storage
 * @param {string} key
 * @returns {Record<string, unknown> | null}
 */
export function readDraft(storage, key) {
  try {
    const raw = storage?.getItem(key);
    if (!raw) return null;
    const value = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * @param {Storage | null} storage
 * @param {string} key
 * @param {unknown} value
 */
export function writeDraft(storage, key, value) {
  try {
    storage?.setItem(key, JSON.stringify(value));
  } catch {
    /* quota exceeded or storage blocked: the form still works for this visit */
  }
}

/**
 * @param {Storage | null} storage
 * @param {string} key
 */
export function clearDraft(storage, key) {
  try {
    storage?.removeItem(key);
  } catch {
    /* storage blocked: nothing was persisted */
  }
}
