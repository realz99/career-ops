/**
 * apply-form-snapshot.mjs - remember what the candidate typed into a live form.
 *
 * The apply view holds its answers in React state only; closing the tab (or
 * opening another job) lost every box the candidate had filled. The report's
 * `## Application Answers` section already has the right shape for this: free
 * text, selections, and other field values. This module maps the live form onto
 * those groups by LABEL, not by the session's generated field id, because ids
 * change on every extraction while the question text does not.
 *
 * `snapshotFromForm` deliberately includes blank fields. The merge uses a blank
 * as "the candidate cleared this one" and removes a saved entry with that
 * label; new blank fields are never appended. That is why the caller only saves
 * once at least one answer is non-empty (an opening form must not wipe a report
 * before restore has run).
 *
 * Plain .mjs, no imports: the web test runner only loads .mjs.
 */

const MAX_FIELDS = 120;
const MAX_LABEL_CHARS = 2000;
const MAX_VALUE_CHARS = 20000;
const IGNORED_TYPES = new Set(["file", "password"]);
const SELECTION_TYPES = new Set(["select", "checkbox", "radio"]);
const NOT_RECORDED = new Set(["not recorded", "none captured."]);

const asList = (value) => (Array.isArray(value) ? value : []);
const text = (value) => String(value ?? "").replace(/\r\n/g, "\n").trim();
const normalize = (value) => text(value).replace(/\s+/g, " ").toLowerCase();

function fieldType(field) {
  return text(field?.type).toLowerCase() || "text";
}

function questionFor(field, index) {
  return (text(field?.label) || text(field?.id) || `Field ${index + 1}`).slice(0, MAX_LABEL_CHARS);
}

function valueOf(entry, key) {
  if (!entry || typeof entry !== "object") return "";
  return text(entry[key] ?? entry.value ?? entry.answer ?? entry.selection).slice(0, MAX_VALUE_CHARS);
}

function isRecorded(value) {
  const v = text(value);
  return !!v && !NOT_RECORDED.has(v.toLowerCase());
}

/**
 * @param {unknown} fields
 * @param {unknown} answers
 * @returns {{freeText: Array<{question: string, answer: string}>,
 *            selections: Array<{question: string, selection: string}>,
 *            fieldValues: Array<{question: string, answer: string}>,
 *            files: unknown[], count: number}}
 */
export function snapshotFromForm(fields, answers) {
  const list = asList(fields).slice(0, MAX_FIELDS);
  const values = answers && typeof answers === "object" ? answers : {};
  const out = { freeText: [], selections: [], fieldValues: [], files: [], count: 0 };

  list.forEach((field, index) => {
    if (!field || typeof field !== "object") return;
    const type = fieldType(field);
    if (IGNORED_TYPES.has(type)) return;
    const id = text(field.id);
    if (!id) return;
    const question = questionFor(field, index);
    const value = text(values[id]).slice(0, MAX_VALUE_CHARS);
    if (value) out.count += 1;

    if (type === "textarea") out.freeText.push({ question, answer: value });
    else if (SELECTION_TYPES.has(type)) out.selections.push({ question, selection: value });
    else out.fieldValues.push({ question, answer: value });
  });

  return out;
}

/**
 * Find the saved value for a form field. Exact normalized label first; then a
 * containment fallback, because a saved question often carries the employer's
 * full sentence ("What is your full name?") while the field label was trimmed
 * to "Full name".
 */
function savedValue(entries, label, key) {
  const target = normalize(label);
  if (!target) return "";
  let partial = "";
  for (const entry of asList(entries)) {
    if (!entry || typeof entry !== "object") continue;
    const question = normalize(entry.question ?? entry.label ?? entry.field);
    if (!question) continue;
    const value = valueOf(entry, key);
    if (!isRecorded(value)) continue;
    if (question === target) return value;
    if (!partial && Math.min(question.length, target.length) > 2 && (question.includes(target) || target.includes(question))) {
      partial = value;
    }
  }
  return partial;
}

/**
 * @param {unknown} fields
 * @param {{freeText?: unknown[], selections?: unknown[], fieldValues?: unknown[]}|null} snapshot
 * @returns {Record<string, string>} field id -> saved value
 */
export function answersFromSnapshot(fields, snapshot) {
  const freeText = asList(snapshot?.freeText);
  const selections = asList(snapshot?.selections);
  const fieldValues = asList(snapshot?.fieldValues);
  const out = {};

  asList(fields).forEach((field, index) => {
    if (!field || typeof field !== "object") return;
    const type = fieldType(field);
    if (IGNORED_TYPES.has(type)) return;
    const id = text(field.id);
    if (!id) return;
    const question = questionFor(field, index);
    // The job-page panel and Block H store SHORT answers in freeText too, not
    // only textareas. Try the field's own group first, then the free-text
    // group, so an answer saved before this form existed is still restored.
    const candidates =
      type === "textarea"
        ? [[freeText, "answer"], [fieldValues, "answer"]]
        : SELECTION_TYPES.has(type)
          ? [[selections, "selection"], [freeText, "answer"], [fieldValues, "answer"]]
          : [[fieldValues, "answer"], [freeText, "answer"]];
    let value = "";
    for (const [group, key] of candidates) {
      value = savedValue(group, question, key);
      if (isRecorded(value)) break;
    }
    if (isRecorded(value)) out[id] = value;
  });

  return out;
}

/**
 * Fold a planner's answers in without overwriting a keystroke. The candidate
 * can edit fields while a pre-fill runs; those fields are in `edited`, and both
 * the new draft and the previously saved value must leave them alone. A saved
 * value outranks a fresh draft for fields the candidate has not touched.
 *
 * @param {{current?: Record<string, string>, incoming?: Record<string, string>,
 *          saved?: Record<string, string>, edited?: Set<string>}} args
 * @returns {Record<string, string>}
 */
export function mergePrefillAnswers({ current = {}, incoming = {}, saved = {}, edited = new Set() } = {}) {
  const out = { ...current };
  for (const [id, value] of Object.entries(incoming)) {
    if (!edited.has(id)) out[id] = value;
  }
  for (const [id, value] of Object.entries(saved)) {
    if (!edited.has(id)) out[id] = value;
  }
  return out;
}

function labelsOf(entries) {
  const out = new Set();
  for (const entry of asList(entries)) {
    if (!entry || typeof entry !== "object") continue;
    const label = normalize(entry.question);
    if (label) out.add(label);
  }
  return out;
}

function mergeGroup(existing, incoming, key, ownedByAnotherGroup = () => false) {
  const byLabel = new Map();
  for (const entry of asList(incoming)) {
    if (!entry || typeof entry !== "object") continue;
    const label = normalize(entry.question);
    if (label) byLabel.set(label, entry);
  }

  const out = [];
  for (const entry of asList(existing)) {
    if (!entry || typeof entry !== "object") {
      out.push(entry);
      continue;
    }
    const label = normalize(entry.question);
    // The form's own group takes ownership of a label: a short answer that was
    // stored in freeText by the panel/Block H is migrated, not duplicated.
    if (label && ownedByAnotherGroup(label)) continue;
    if (label && byLabel.has(label)) {
      const replacement = byLabel.get(label);
      byLabel.delete(label);
      const value = valueOf(replacement, key);
      // A blank replacement is the candidate clearing the box: drop the old
      // answer rather than resurrecting it on the next open.
      if (isRecorded(value)) out.push({ question: replacement.question, [key]: value });
    } else {
      out.push(entry);
    }
  }

  for (const entry of byLabel.values()) {
    const value = valueOf(entry, key);
    if (isRecorded(value)) out.push({ question: entry.question, [key]: value });
  }
  return out;
}

/**
 * Merge a form snapshot into what the report already holds. Existing entries
 * that the form does not show (a panel-only question, a CLI-written field) are
 * preserved; matching labels are replaced; cleared boxes are removed.
 *
 * @param {{stored?: {state?: string, freeText?: unknown[], selections?: unknown[], fieldValues?: unknown[], files?: unknown[]},
 *          incoming: ReturnType<typeof snapshotFromForm>}} args
 */
export function mergeFormSnapshot({ stored = {}, incoming }) {
  const incomingFree = labelsOf(incoming?.freeText);
  const incomingSelections = labelsOf(incoming?.selections);
  const incomingFields = labelsOf(incoming?.fieldValues);
  return {
    state: stored.state === "submitted" ? "submitted" : "filled",
    // A label owned by the form's own group is removed from the other groups;
    // otherwise a short text restored from freeText would appear twice.
    freeText: mergeGroup(
      stored.freeText,
      incoming?.freeText,
      "answer",
      (label) => incomingSelections.has(label) || incomingFields.has(label),
    ),
    selections: mergeGroup(
      stored.selections,
      incoming?.selections,
      "selection",
      (label) => incomingFree.has(label) || incomingFields.has(label),
    ),
    fieldValues: mergeGroup(
      stored.fieldValues,
      incoming?.fieldValues,
      "answer",
      (label) => incomingFree.has(label) || incomingSelections.has(label),
    ),
    files: asList(stored.files),
  };
}
