// web/tests/lib/library-view.test.mjs — what the CV Studio's role-library
// panel receives. The matcher itself is tested in the engine
// (tests/role-library.test.mjs); this only covers the selection rules the
// panel relies on: a bounded list, no duplicate entries, and "would
// illustrate" limited to keywords the CV does not cover.
//
// Run:  node --test tests/lib/library-view.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { keywordsPresent, replacementKeywords, selectLibraryView } from "../../src/lib/cv-studio/library-view.mjs";

function role(id, overrides = {}) {
  return {
    key: `ba.json#${id}`,
    id,
    library: "ba.json",
    title: `Business Analyst ${id}`,
    seniority: "Mid",
    domain: "Banking",
    bullet: `Bullet ${id}`,
    action: `Action ${id}`,
    skills: ["BPMN", "SQL"],
    ...overrides,
  };
}

function match(id, matched, score = matched.length * 3) {
  return { role: role(id), score, matched };
}

test('passes the candidate-authored marker through, never inventing one', () => {
  const view = selectLibraryView(
    [
      { role: role(1, { authored: "candidate" }), score: 3, matched: ["BPMN"] },
      match(2, ["SQL"]),
    ],
    [],
  );
  assert.equal(view.roles[0].authored, "candidate");
  assert.equal(view.roles[1].authored, "");
});

test('keywordsPresent credits only terms the sentence actually says', () => {
  assert.deepEqual(
    keywordsPresent('Triaged SIEM alerts and logged them in the ITSM tool.', ['SIEM', 'ITSM', 'threat hunting']),
    ['SIEM', 'ITSM'],
  );
  assert.deepEqual(keywordsPresent('NoSQL databases', ['SQL']), [], 'a term inside another word is not a mention');
  assert.deepEqual(keywordsPresent('Service catalogue design', ['service catalogue']), ['service catalogue']);
  assert.deepEqual(keywordsPresent('', ['SIEM']), []);
});

test('replacementKeywords rebuilds the set from the sentence, not the old bullet', () => {
  const set = replacementKeywords(
    'Triaged SIEM alerts and logged them in the ITSM tool.',
    ['cyber security'],
    ['SIEM'],
    { skills: ['alert triage'], illustrates: ['ITSM'] },
  );
  assert.deepEqual(set, ['SIEM', 'ITSM'], 'the dropped tag goes, the written vacancy terms stay');
  assert.ok(!set.includes('cyber security'));
  assert.ok(!set.includes('alert triage'), 'a tag the sentence does not say is not credit');
});

test('keeps only the first `limit` matches and says how many were left', () => {
  // The route hands over the UNCAPPED ranking, so the remainder is real. An
  // earlier version capped at the route and counted from the trimmed list,
  // telling the candidate "18 further matches" when 86 remained.
  const view = selectLibraryView([match(1, ["BPMN"]), match(2, ["SQL"]), match(3, ["BPMN"])], [], { limit: 2 });
  assert.deepEqual(view.roles.map((entry) => entry.id), [1, 2]);
  assert.equal(view.truncated, 1);
});

test('counts the remainder from the whole ranking, not from a pre-trimmed list', () => {
  const many = Array.from({ length: 30 }, (_, index) => match(index + 1, ["BPMN"]));
  const view = selectLibraryView(many, [], { limit: 6 });
  assert.equal(view.roles.length, 6);
  assert.equal(view.truncated, 24);
});

test('drops a duplicate key instead of rendering the same entry twice', () => {
  const duplicate = match(1, ["BPMN"]);
  const view = selectLibraryView([duplicate, { ...duplicate }], [], { limit: 6 });
  assert.equal(view.roles.length, 1);
});

test('marks only the matched keywords the CV does not cover as illustrations', () => {
  const view = selectLibraryView([match(1, ["BPMN", "SQL"])], [], { missing: ["sql"], limit: 6 });
  assert.deepEqual(view.roles[0].illustrates, ["SQL"]);
});

test('caps skills and gap roles so one entry cannot dominate the panel', () => {
  const many = Array.from({ length: 20 }, (_, index) => `Skill ${index}`);
  const view = selectLibraryView([match(1, ["BPMN"], 3)], [], { limit: 6 });
  assert.equal(view.roles[0].skills.length, 2, 'the fixture has two');

  const wide = selectLibraryView(
    [{ role: role(2, { skills: many }), score: 3, matched: ["BPMN"] }],
    [],
    { limit: 6 },
  );
  assert.equal(wide.roles[0].skills.length, 10);

  const gaps = selectLibraryView([], [{
    keyword: "BPMN",
    matches: [1, 2, 3, 4, 5].map((id) => ({ role: role(id) })),
  }], { gapLimit: 12 });
  assert.equal(gaps.gaps[0].roles.length, 3);
});

test('a gap with no usable entry is dropped rather than rendered empty', () => {
  const view = selectLibraryView([], [
    { keyword: "BPMN", matches: [] },
    { keyword: "", matches: [{ role: role(1) }] },
  ]);
  assert.deepEqual(view.gaps, []);
});

test('an empty library is an empty view, not an error', () => {
  assert.deepEqual(selectLibraryView([], []), { roles: [], gaps: [], truncated: 0 });
});
