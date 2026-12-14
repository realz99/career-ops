// tests/role-retrieval.test.mjs — retrieval has to put the job the candidate is
// applying for above entries that merely share the report's vocabulary, and the
// report title has to become the CV headline unchanged.
//
// Run:  node --test tests/role-retrieval.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRoleIndex,
  formatRoleBriefing,
  jobTitleFromReport,
  retrieveRoles,
  roleQuery,
  tokenize,
} from '../lib/role-retrieval.mjs';

function role(overrides = {}) {
  return {
    id: 1,
    title: 'Senior Service Desk Analyst',
    seniority: 'Senior',
    domain: 'Cross-industry',
    situation: 'A 4,000-user desk missed its first-line resolution target.',
    task: 'Raise first-line resolution.',
    action: 'Analysed escalated tickets, wrote knowledge articles and coached analysts.',
    result: 'First-line resolution rose from 61% to 88%.',
    bullet: 'Raised first-line resolution from 61% to 88% by targeting the top escalation causes.',
    skills: ['First-line resolution', 'ITIL incident management', 'Knowledge management'],
    library: 'service_desk_roles_star.json',
    ...overrides,
  };
}

const ROLES = [
  role(),
  role({
    id: 2,
    title: 'IT Service Catalogue Manager',
    domain: 'Public Sector',
    situation: 'A government department had 240 overlapping services.',
    task: 'Bring the catalogue to a central standard.',
    action: 'Retired 9 services meeting no user need and published performance measures.',
    result: 'The catalogue passed central assessment with published performance.',
    bullet: 'Brought a government IT catalogue to central standard, retiring 9 unused services.',
    skills: ['Service catalogue', 'Service design', 'Performance reporting'],
    library: 'it_service_catalogue_manager_roles_star.json',
  }),
  role({
    id: 3,
    title: 'Business Analyst',
    domain: 'Banking',
    situation: 'A bank tracked requests in spreadsheets.',
    task: 'Document the process.',
    action: 'Mapped the as-is workflow and wrote 24 requirements.',
    result: 'Duplicate entry fell 70%.',
    bullet: 'Mapped the request workflow and defined 24 requirements, cutting duplicate entry 70%.',
    skills: ['Requirements elicitation', 'BPMN', 'Process mapping'],
    library: 'ba_roles_star.json',
  }),
];

test('jobTitleFromReport reads the role from the evaluation header', () => {
  assert.equal(
    jobTitleFromReport('# Evaluation: Cabinet Office — Senior Service Desk Analyst\n\n## Verdict'),
    'Senior Service Desk Analyst',
  );
});

test('jobTitleFromReport accepts an en dash and the Role field fallback', () => {
  assert.equal(jobTitleFromReport('# Evaluation: Defra – SOC Analyst'), 'SOC Analyst');
  assert.equal(jobTitleFromReport('## Summary\n\n**Role:** IT Service Catalogue Manager\n'), 'IT Service Catalogue Manager');
});

test('jobTitleFromReport returns nothing rather than guessing', () => {
  assert.equal(jobTitleFromReport('# Evaluation\n'), '');
  assert.equal(jobTitleFromReport(''), '');
});

test('retrieval puts the entry for the same job first, without a focus hint', () => {
  const index = buildRoleIndex(ROLES);
  const matches = retrieveRoles(index, roleQuery({ title: 'Senior Service Desk Analyst', text: '' }), { limit: 3 });
  assert.equal(matches[0].role.title, 'Senior Service Desk Analyst');
  assert.ok(matches[0].score > 0);
});

test('focus breaks a tie towards the entry whose title is the job applied for', () => {
  // Both entries carry the same documented wording, so plain BM25 scores them
  // equally on the query. Only the titles differ, and that is exactly what the
  // focus must decide: the CV is for one job, not for the shared vocabulary of
  // two.
  const twin = (id, title) => role({ id, title, bullet: 'Handled incidents and requests.', skills: ['Incident management'] });
  const index = buildRoleIndex([twin(1, 'Alpha Beta'), twin(2, 'Gamma Delta')]);
  const query = 'incident management alpha beta gamma delta';
  const plain = retrieveRoles(index, query, { limit: 2 });
  const focused = retrieveRoles(index, query, { limit: 2, focus: 'Alpha Beta' });
  assert.equal(plain[0].score, plain[1].score, 'the twin wording scores identically');
  assert.equal(focused[0].role.id, 1, 'the vacancy title decides the tie');
});

test('an empty index or query returns no entries instead of a guess', () => {
  assert.deepEqual(retrieveRoles(buildRoleIndex([]), 'service desk', {}), []);
  assert.deepEqual(retrieveRoles(buildRoleIndex(ROLES), '   ', {}), []);
});

test('tokenize keeps the tags a service desk advert actually uses', () => {
  assert.deepEqual(tokenize('ITIL4, M365, 24x7 support, C++ and c#'), [
    'itil4', 'm365', '24x7', 'support', 'c++', 'and', 'c#',
  ]);
});

test('the briefing carries the STAR fields, the library id and the skills', () => {
  const matches = retrieveRoles(buildRoleIndex(ROLES), 'senior service desk analyst', { limit: 1 });
  const { text, included, omitted } = formatRoleBriefing(matches);
  assert.equal(included, 1);
  assert.equal(omitted, 0);
  assert.match(text, /DOCUMENTED ROLES RETRIEVED FOR THIS VACANCY/);
  assert.match(text, /service_desk_roles_star\.json#1/);
  assert.match(text, /Situation: A 4,000-user desk/);
  assert.match(text, /Result: First-line resolution rose from 61% to 88%\./);
  assert.match(text, /Skills: First-line resolution, ITIL incident management/);
  assert.match(text, /Never take an employer, date or job title from an entry/);
});

test('the briefing stays inside its character budget and reports what it dropped', () => {
  const matches = retrieveRoles(buildRoleIndex(ROLES), 'service desk analyst', { limit: 3 });
  const bounded = formatRoleBriefing(matches, { maxChars: 1800 });
  assert.ok(bounded.included >= 1, 'at least the first entry fits');
  assert.ok(bounded.included < 3, 'the budget actually drops entries');
  assert.equal(bounded.omitted, 3 - bounded.included);
  assert.match(bounded.text, /omitted to keep this briefing short/);
});
