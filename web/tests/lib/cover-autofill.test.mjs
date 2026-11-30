import test from "node:test";
import assert from "node:assert/strict";
import { buildCoverAutofill } from "../../src/lib/cover-autofill.mjs";

const report = `# Evaluation: Department for Science, Innovation & Technology — Digital Inclusion and Skills Analyst

## Keywords extracted

- digital inclusion
- digital skills
- survey findings
- evaluation frameworks
- theories of change
- research questions
- external evaluation partner
- briefing notes
- large datasets

## Machine Summary
\`\`\`yaml
final_decision: Apply
top_strengths:
  - Co-op Bank questionnaire design.
  - Rhics programme evaluation.
  - Capgemini senior briefings.
hard_stops: []
soft_gaps: []
confidence_gaps: []
requirement_importance: []
\`\`\`
`;

test("cover autofill produces role-specific hiring-manager answers", () => {
  const brief = buildCoverAutofill(report);
  assert.match(brief.why, /Digital Inclusion and Skills Analyst/);
  assert.match(brief.why, /digital inclusion/);
  assert.match(brief.problem, /survey findings/);
  assert.match(brief.approach, /external evaluation partner/);
  assert.match(brief.approach, /briefing notes/i);
  assert.match(brief.why, /Co-op Bank/);
  assert.doesNotMatch(brief.why, /co-op Bank/);
  assert.equal(brief.tone, "mirror");
  for (const value of [brief.why, brief.problem, brief.approach]) assert.ok(value.length > 80 && value.length < 1000);
});
