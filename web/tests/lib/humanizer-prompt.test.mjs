import test from "node:test";
import assert from "node:assert/strict";
import { buildSystemPreamble } from "../../src/lib/assistant-preamble.mjs";
import { buildRewritePrompt } from "../../src/lib/cv-studio/rewrite.mjs";
import { HUMANIZER_OUTPUT_DIRECTIVE } from "../../src/lib/humanizer-prompt.mjs";

test("the assistant and one-off CV rewrite share the Humanizer directive", () => {
  const assistant = buildSystemPreamble();
  const rewrite = buildRewritePrompt({
    instruction: "Make this more direct",
    base: "Designed a customer survey",
    tailored: "Designed a customer survey",
    keywords: ["survey design"],
  });
  assert.ok(assistant.includes(HUMANIZER_OUTPUT_DIRECTIVE));
  assert.ok(rewrite.includes(HUMANIZER_OUTPUT_DIRECTIVE));
  assert.match(assistant, /British English throughout/);
  assert.match(rewrite, /British English throughout/);
});
