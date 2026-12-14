import test from "node:test";
import assert from "node:assert/strict";
import { promptBudgetError } from "../../src/lib/prompt-budget.mjs";

test("a prompt at the cap is allowed and one character over is refused", () => {
  assert.equal(promptBudgetError({ prompt: "x".repeat(64_000), maxPromptChars: 64_000 }), null);
  assert.equal(promptBudgetError({ prompt: "x".repeat(64_001), maxPromptChars: undefined }), null);
  const message = promptBudgetError({
    prompt: "x".repeat(64_001),
    maxPromptChars: 64_000,
    label: "evaluation",
    name: "Chat On Steroids",
    hasJobDescription: true,
  });
  assert.match(message, /This evaluation prompt is 64,001 characters/);
  assert.match(message, /Chat On Steroids's 64,000-character limit/);
  assert.match(message, /Paste a shorter job description/);
  assert.match(message, /No AI run was started/);
});

test("a focused selection is told to choose fewer sections, not to shorten the JD", () => {
  const message = promptBudgetError({
    prompt: "x".repeat(64_001),
    maxPromptChars: 64_000,
    label: "evaluation",
    name: "Chat On Steroids",
    focused: true,
    hasJobDescription: true,
  });
  assert.match(message, /Choose fewer evaluation sections/);
  assert.doesNotMatch(message, /shorter job description/);
});

test("an action without a job description gets a generic shortening hint", () => {
  const message = promptBudgetError({
    prompt: "x".repeat(64_001),
    maxPromptChars: 64_000,
    label: "scan",
    name: "Chat On Steroids",
  });
  assert.match(message, /This scan prompt/);
  assert.match(message, /Shorten the request/);
});
