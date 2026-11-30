import { test } from "node:test";
import assert from "node:assert/strict";
import { copilotData, parseEducation, parseExperience, parseMonth, parsePeriod } from "../../src/lib/copilot-data.mjs";

const CV = `# CV — Alex Morgan

## Work Experience

### Example Trust — London

**Project Manager**
March 2021 - Present

- Led **three** rollouts
- Wrote [guides](https://example.test)

### Sample Ltd - Leeds

**Analyst / Planner**
2018 – June 2020

### No Title Ltd

Free text

## Education

- **BSc Example Studies**, Example University

## Skills
`;

test("months and periods are read, and anything unclear is null", () => {
  assert.deepEqual(parseMonth("Sept 2020"), { year: 2020, month: 9 });
  assert.deepEqual(parseMonth("03/2021"), { year: 2021, month: 3 });
  assert.deepEqual(parseMonth("2019"), { year: 2019 });
  for (const bad of ["13/2021", "Foo 2020", "", "soon", null]) assert.equal(parseMonth(bad), null, String(bad));
  assert.deepEqual(parsePeriod("March 2021 to Present"), { start: { year: 2021, month: 3 }, end: null, current: true });
  assert.equal(parsePeriod("since 2021"), null);
});

test("jobs keep their order, dates and bullets; an unclear one is left out", () => {
  const jobs = parseExperience(CV);
  assert.deepEqual(jobs.map((j) => [j.company, j.location, j.title, j.current]), [
    ["Example Trust", "London", "Project Manager", true],
    ["Sample Ltd", "Leeds", "Analyst / Planner", false],
  ]);
  assert.equal(jobs[0].description, "• Led three rollouts\n• Wrote guides");
  assert.deepEqual(jobs[1].end, { year: 2020, month: 6 });
  assert.deepEqual(parseEducation(CV), [{ text: "BSc Example Studies, Example University", degree: "", major: "", school: "", start: null, end: null }]);
  assert.deepEqual(parseEducation("## Education\n\n- BSc, Example Studies | Example University, Leeds | 2010-2013\n"), [{
    text: "BSc, Example Studies | Example University, Leeds | 2010-2013",
    degree: "BSc", major: "Example Studies", school: "Example University, Leeds", start: { year: 2010 }, end: { year: 2013 },
  }]);
});

test("profile values come through, missing ones stay empty", () => {
  const d = copilotData({ candidate: { full_name: "Alex Morgan", email: "a@example.test" }, location: { city: "Leeds", authorized_in: ["United Kingdom"], needs_sponsorship: false }, cover_letter: { notice_period_days: 30 } }, CV);
  assert.equal(d.answers.first_name, "Alex");
  assert.equal(d.answers.last_name, "Morgan");
  assert.equal(d.answers.phone, "");
  assert.equal(d.answers.notice_period, "30 days");
  assert.equal(d.answers.current_company, "Example Trust");
  assert.deepEqual(d.eligibility, { authorizedIn: ["United Kingdom"], needsSponsorship: false });
});

test("a three-word name is not split, and an empty or odd profile yields blanks", () => {
  assert.equal(copilotData({ candidate: { full_name: "Ana Maria Silva" } }, "").answers.last_name, "");
  for (const doc of [null, [], "x", {}]) {
    const d = copilotData(doc, "");
    assert.ok(Object.values(d.answers).every((v) => v === ""));
    assert.equal(d.eligibility.needsSponsorship, null);
    assert.deepEqual(d.experience, []);
  }
});
