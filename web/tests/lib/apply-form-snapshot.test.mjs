// The live apply form's ids are regenerated on every extraction, so the only
// stable key is the question label. These tests pin that mapping and the merge
// rule that keeps questions the form does not show (the job page's panel, the
// CLI's other groups) while letting a cleared box actually clear.
//
// Run (from web/):  node --test tests/lib/apply-form-snapshot.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  answersFromSnapshot,
  mergeFormSnapshot,
  mergePrefillAnswers,
  snapshotFromForm,
} from "../../src/lib/apply/apply-form-snapshot.mjs";

const fields = [
  { id: "f-name", type: "text", label: "Full name" },
  { id: "f-email", type: "email", label: "Email" },
  { id: "f-why", type: "textarea", label: "Why do you want this role?" },
  { id: "f-auth", type: "select", label: "Are you authorized to work here?", options: ["Yes", "No"] },
  { id: "f-consent", type: "checkbox", label: "I agree to the privacy policy" },
  { id: "f-cv", type: "file", label: "Resume" },
  { id: "f-secret", type: "password", label: "Password" },
];

const answers = {
  "f-name": "Ada Lovelace",
  "f-email": "ada@example.com",
  "f-why": "I have shipped this exact platform before.",
  "f-auth": "Yes",
  "f-consent": "true",
  "f-cv": "private.pdf",
  "f-secret": "hunter2",
};

test("maps fields into free text, selections and other field values", () => {
  const snapshot = snapshotFromForm(fields, answers);
  assert.deepEqual(snapshot.freeText, [
    { question: "Why do you want this role?", answer: "I have shipped this exact platform before." },
  ]);
  assert.deepEqual(snapshot.selections, [
    { question: "Are you authorized to work here?", selection: "Yes" },
    { question: "I agree to the privacy policy", selection: "true" },
  ]);
  assert.deepEqual(snapshot.fieldValues, [
    { question: "Full name", answer: "Ada Lovelace" },
    { question: "Email", answer: "ada@example.com" },
  ]);
  assert.equal(snapshot.count, 5);
  assert.deepEqual(snapshot.files, []);
});

test("never persists a file path or a password value", () => {
  const snapshot = snapshotFromForm(fields, answers);
  assert.equal(JSON.stringify(snapshot).includes("private.pdf"), false);
  assert.equal(JSON.stringify(snapshot).includes("hunter2"), false);
});

test("keeps a cleared field as blank so a merge can remove it", () => {
  const snapshot = snapshotFromForm(fields, { ...answers, "f-email": "  " });
  assert.deepEqual(snapshot.fieldValues.find((e) => e.question === "Email"), {
    question: "Email",
    answer: "",
  });
  assert.equal(snapshot.count, 4);
});

test("restores each group by label, ignoring case and spacing", () => {
  const saved = {
    freeText: [{ question: "  why do you want   this role? ", answer: "Because of the platform." }],
    selections: [{ question: "ARE YOU AUTHORIZED TO WORK HERE?", selection: "Yes" }],
    fieldValues: [
      { question: "Full name", answer: "Ada Lovelace" },
      { question: "Email", answer: "ada@example.com" },
    ],
  };
  assert.deepEqual(answersFromSnapshot(fields, saved), {
    "f-name": "Ada Lovelace",
    "f-email": "ada@example.com",
    "f-why": "Because of the platform.",
    "f-auth": "Yes",
  });
});

test("restores a short text field from the free-text group the panel and Block H use", () => {
  assert.deepEqual(
    answersFromSnapshot(
      [{ id: "f-name", type: "text", label: "Full name" }],
      { freeText: [{ question: "Full name", answer: "Ada Lovelace" }] },
    ),
    { "f-name": "Ada Lovelace" },
  );
});

test("restores a saved full-sentence question into a shorter field label", () => {
  assert.deepEqual(
    answersFromSnapshot(
      [{ id: "f-company", type: "text", label: "Company" }],
      { fieldValues: [{ question: "Which company are you applying to?", answer: "Fixture Labs" }] },
    ),
    { "f-company": "Fixture Labs" },
  );
});

test("does not restore the formatter's 'Not recorded' placeholder", () => {
  assert.deepEqual(
    answersFromSnapshot(
      [{ id: "f-phone", type: "tel", label: "Phone" }],
      { fieldValues: [{ question: "Phone", answer: "Not recorded" }] },
    ),
    {},
  );
});

test("merges without dropping questions the live form does not show", () => {
  const incoming = snapshotFromForm(fields, { ...answers, "f-email": "" });
  const merged = mergeFormSnapshot({
    stored: {
      state: "submitted",
      freeText: [
        { question: "Why do you want this role?", answer: "Old draft." },
        { question: "A panel-only question", answer: "Keep me." },
      ],
      selections: [{ question: "Are you authorized to work here?", selection: "No" }],
      fieldValues: [
        { question: "Full name", answer: "Old Name" },
        { question: "Pronouns", answer: "she/her" },
        { question: "Email", answer: "old@example.com" },
      ],
      files: [{ field: "Resume", path: "cv/fixture-labs.pdf" }],
    },
    incoming,
  });

  assert.equal(merged.state, "submitted", "editing answers must not reopen a submitted section");
  assert.deepEqual(merged.freeText, [
    { question: "Why do you want this role?", answer: "I have shipped this exact platform before." },
    { question: "A panel-only question", answer: "Keep me." },
  ]);
  assert.deepEqual(merged.selections, [
    { question: "Are you authorized to work here?", selection: "Yes" },
    { question: "I agree to the privacy policy", selection: "true" },
  ]);
  assert.deepEqual(merged.fieldValues, [
    { question: "Full name", answer: "Ada Lovelace" },
    { question: "Pronouns", answer: "she/her" },
    // Email was cleared on the form, so the old saved answer is gone.
  ]);
  assert.deepEqual(merged.files, [{ field: "Resume", path: "cv/fixture-labs.pdf" }]);
});

test("removes a saved answer when its field is cleared and no replacement is written", () => {
  const merged = mergeFormSnapshot({
    stored: { fieldValues: [{ question: "Phone", answer: "555-0100" }] },
    incoming: { freeText: [], selections: [], fieldValues: [{ question: "Phone", answer: "" }], files: [] },
  });
  assert.deepEqual(merged.fieldValues, []);
});

test("prefill keeps a keystroke, lets saved values win, and fills untouched fields", () => {
  const out = mergePrefillAnswers({
    current: { name: "typed by hand", email: "old@example.com" },
    incoming: { name: "drafted name", email: "draft@example.com", phone: "555" },
    saved: { email: "saved@example.com" },
    edited: new Set(["name"]),
  });
  assert.deepEqual(out, {
    name: "typed by hand",
    email: "saved@example.com",
    phone: "555",
  });
});

test("migrates a short saved freeText answer into its form group instead of duplicating it", () => {
  const merged = mergeFormSnapshot({
    stored: {
      freeText: [
        { question: "Full name", answer: "Ada Lovelace" },
        { question: "A panel-only question", answer: "Keep me." },
      ],
    },
    incoming: {
      freeText: [],
      selections: [],
      fieldValues: [{ question: "Full name", answer: "Ada Lovelace" }],
      files: [],
    },
  });
  assert.deepEqual(merged.freeText, [{ question: "A panel-only question", answer: "Keep me." }]);
  assert.deepEqual(merged.fieldValues, [{ question: "Full name", answer: "Ada Lovelace" }]);
});

test("does not append a blank new field to the report", () => {
  const merged = mergeFormSnapshot({
    stored: { fieldValues: [] },
    incoming: { freeText: [], selections: [], fieldValues: [{ question: "Phone", answer: "" }], files: [] },
  });
  assert.deepEqual(merged.fieldValues, []);
});
