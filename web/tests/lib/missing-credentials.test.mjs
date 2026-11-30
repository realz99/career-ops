import test from "node:test";
import assert from "node:assert/strict";
import { missingCredentials } from "../../src/lib/missing-credentials.mjs";

const report = `# Evaluation: Example — Analyst

## Machine Summary
\`\`\`yaml
final_decision: Consider
soft_gaps:
  - A recognised project management certificate is not shown.
requirement_importance:
  - requirement: PRINCE2 Practitioner or equivalent
    importance: high
    match: missing
  - requirement: Stakeholder management
    importance: high
    match: strong
\`\`\``;

test("finds missing formal credentials without ordinary skill gaps", () => {
  assert.deepEqual(missingCredentials(report), [
    "PRINCE2 Practitioner or equivalent",
    "A recognised project management certificate is not shown.",
  ]);
});

