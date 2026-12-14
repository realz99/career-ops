// paste-draft.mjs: the Add job drafts that survive a page refresh.
//
// Run (from web/):  node --test tests/lib/paste-draft.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  PASTE_JOB_DRAFT_KEY,
  QUICK_EVALUATE_DRAFT_KEY,
  clearDraft,
  pasteJobDraft,
  pasteJobDraftFrom,
  quickEvaluateDraft,
  quickEvaluateDraftFrom,
  readDraft,
  writeDraft,
} from "../../src/lib/paste-draft.mjs";

const WEB = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      values.set(key, String(value));
    },
    removeItem(key) {
      values.delete(key);
    },
  };
}

test("Quick Evaluate keeps the URL, description, title and tab", () => {
  const draft = quickEvaluateDraftFrom({
    url: "https://example.com/jobs/1",
    description: "Full job description",
    captureTitle: "Advert from Copilot",
    tab: "paste",
    ignored: "not part of the draft",
  });
  assert.deepEqual(draft, {
    url: "https://example.com/jobs/1",
    description: "Full job description",
    captureTitle: "Advert from Copilot",
    tab: "paste",
  });
});

test("Quick Evaluate drops empty, malformed and unknown draft fields", () => {
  assert.equal(quickEvaluateDraftFrom({}), null);
  assert.equal(quickEvaluateDraftFrom(null), null);
  assert.equal(quickEvaluateDraftFrom("not an object"), null);
  assert.equal(quickEvaluateDraftFrom({ url: 42, description: ["no"] }), null);
  assert.deepEqual(quickEvaluateDraft({ tab: "unknown" }).tab, "link");
  assert.deepEqual(quickEvaluateDraft({ captureTitle: "" }), {
    url: "",
    description: "",
    captureTitle: "",
    tab: "link",
  });
});

test("Paste text keeps the text, company and role, and drops an empty draft", () => {
  assert.deepEqual(pasteJobDraftFrom({ text: " Full posting ", company: " Acme ", role: " Analyst " }), {
    text: " Full posting ",
    company: " Acme ",
    role: " Analyst ",
  });
  assert.equal(pasteJobDraftFrom({}), null);
  assert.equal(pasteJobDraftFrom(null), null);
  assert.deepEqual(pasteJobDraft({ text: 42, company: " Acme " }), { text: "", company: " Acme ", role: "" });
});

test("stored drafts round-trip and malformed or blocked storage is ignored", () => {
  const storage = memoryStorage();
  const draft = { url: "https://example.com", description: "Text", captureTitle: null, tab: "link", jobId: null };
  writeDraft(storage, QUICK_EVALUATE_DRAFT_KEY, draft);
  assert.deepEqual(readDraft(storage, QUICK_EVALUATE_DRAFT_KEY), draft);
  clearDraft(storage, QUICK_EVALUATE_DRAFT_KEY);
  assert.equal(readDraft(storage, QUICK_EVALUATE_DRAFT_KEY), null);

  const malformed = memoryStorage({ draft: "{not json", array: "[]" });
  assert.equal(readDraft(malformed, "draft"), null);
  assert.equal(readDraft(malformed, "array"), null);
  assert.equal(readDraft(null, "missing"), null);

  const blocked = {
    getItem() {
      throw new Error("blocked");
    },
    setItem() {
      throw new Error("blocked");
    },
    removeItem() {
      throw new Error("blocked");
    },
  };
  assert.equal(readDraft(blocked, "draft"), null);
  assert.doesNotThrow(() => writeDraft(blocked, "draft", { text: "kept" }));
  assert.doesNotThrow(() => clearDraft(blocked, "draft"));
});

test("both Add-job forms hydrate, save and clear their own draft", () => {
  const quick = readFileSync(join(WEB, "src", "components", "quick-evaluate.tsx"), "utf8");
  assert.match(quick, /readDraft\(sessionStorageOrNull\(\), QUICK_EVALUATE_DRAFT_KEY\)/);
  assert.match(quick, /writeDraft\(storage, QUICK_EVALUATE_DRAFT_KEY, draft\)/);
  assert.match(quick, /clearDraft\(storage, QUICK_EVALUATE_DRAFT_KEY\)/);
  assert.match(quick, /setDraftReady\(true\)/);

  const paste = readFileSync(join(WEB, "src", "components", "paste-job-form.tsx"), "utf8");
  assert.match(paste, /readDraft\(sessionStorageOrNull\(\), PASTE_JOB_DRAFT_KEY\)/);
  assert.match(paste, /writeDraft\(storage, PASTE_JOB_DRAFT_KEY, draft\)/);
  assert.match(paste, /clearDraft\(storage, PASTE_JOB_DRAFT_KEY\)/);
  assert.match(paste, /setText\(draft\.text\)/);
  assert.match(paste, /setDraftReady\(true\)/);
});
