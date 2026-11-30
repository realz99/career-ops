import test from "node:test";
import assert from "node:assert/strict";
import { refreshReportForCompleteCoverage, updateTrackerScore } from "../../src/lib/cv-studio/report-refresh.mjs";

const report = `# Evaluation: Example — Analyst

**Score:** 3.5/5  
**Decision:** Consider  
**Work Auth:** ⚠️ Unstated  

**Consider.** Relevant work, with gaps.

## Verdict (lead)

**Consider.** Relevant work, with gaps.

## Score Evidence

| Dimension | Status | Concrete evidence | Unresolved question |
|---|---|---|---|
| CV match | partial | Old evidence. | Old question. |

## Machine Summary
\`\`\`yaml
score: 3.5
final_decision: Consider
soft_gaps:
  - R or Python for large datasets is not evidenced.
  - UK work authorisation and sponsorship are unconfirmed.
confidence_gaps:
  - Confirm attendance arrangements.
score_evidence:
  cv_match: partial
  red_flags: partial
requirement_importance:
  - requirement: Analyse large datasets
    importance: high
    match: partial
\`\`\`
`;

test("complete coverage refreshes the saved verdict and moves checks out of CV gaps", () => {
  const result = refreshReportForCompleteCoverage(report, { present: 19, total: 19, workAuthorized: true, professionEligible: true });
  assert.equal(result.score, "5.0/5");
  assert.match(result.markdown, /\*\*Score:\*\* 5\.0\/5/);
  assert.match(result.markdown, /\*\*Decision:\*\* Apply/);
  assert.match(result.markdown, /soft_gaps: \[\]/);
  assert.match(result.markdown, /match: strong/);
  assert.doesNotMatch(result.markdown, /UK work authorisation and sponsorship are unconfirmed/);
});

test("partial coverage leaves the report unchanged", () => {
  const result = refreshReportForCompleteCoverage(report, { present: 18, total: 19 });
  assert.equal(result.changed, false);
  assert.equal(result.markdown, report);
});

test("tracker score is updated by linked report number", () => {
  const tracker = `| # | Company | Score | Report |\n|---|---|---|---|\n| 1 | Example | 3.5/5 | [001](../reports/001-example.md) |\n`;
  assert.match(updateTrackerScore(tracker, "001", "5.0/5"), /\| 5\.0\/5 \| \[001\]/);
});
