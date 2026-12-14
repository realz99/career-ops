import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildServiceCatalogueEvidence, buildServiceCataloguePayload } from '../scripts/service-catalogue-payload.mjs';

const CV = `# CV — Alex Doe

**Location** London, UK
**Email** alex@example.com
**Phone** (+44) 7000 000000

## Professional Summary

Placeholder summary that the catalogue builder replaces.

## Work Experience

### RHICS Consulting — London

**Senior Service Desk Analyst**
Sept 2023 - Present

- Placeholder bullet.
- Manage the 2nd line queue across NHS, government and enterprise accounts. Prioritise incidents by user impact and urgency, assign an analyst and review ageing cases against the applicable SLA.
- Coordinate communications during outages. Establish which teams are affected, confirm any workaround with engineering and issue plain-English updates as the investigation progresses.
- Coach analysts through difficult cases. Review their notes and replies, work through the diagnostic steps together and help new starters judge when they can resolve a case at first contact or need to escalate.

### RHICS Consulting — London

**MSP Customer Support Lead / Technical Support Analyst**
Sept 2019 - Aug 2023

- Placeholder bullet.
- Wrote quick-reference guides and reply templates for common system changes. Used repeat questions to identify instructions that needed a clearer example or a different troubleshooting step.
- Handed over open incidents between shifts with the user’s contact history, outstanding actions, named owner and next update. Recorded the final fix so colleagues could use it on a similar case.

### BenevolentAI — London

**Advanced Platform Support & Customer Operations Specialist**
Aug 2016 - Aug 2019

- Placeholder bullet.
- Wrote release notes, FAQs and known-issue guidance explaining what had changed, which workflows were affected and how users could get help after release.

### Central Manchester University Hospitals NHS Foundation Trust — Manchester

**NHS Systems Floor Support / Trainer**
Oct 2014 - Jul 2016

- Placeholder bullet.

### Bupa Health — London

**Customer Support & Systems Analyst**
Feb 2011 - Sept 2014

- Placeholder bullet.

## Selected Service Improvements

- At RHICS, a placeholder improvement.

## Education

- MBA, Strategic Management | University of Wales, Cardiff
- BSc, Business Information Systems | University of Greenwich, London

## Certifications

- ITIL Foundation | 2016
- PRINCE2 Practitioner

## Skills

- **Unused** | Placeholder
`;

const SUPPORT_BULLETS = [
  'Manage the 2nd line queue across NHS, government and enterprise accounts. Prioritise incidents by user impact and urgency, assign an analyst and review ageing cases against the applicable SLA.',
  'Coordinate communications during outages. Establish which teams are affected, confirm any workaround with engineering and issue plain-English updates as the investigation progresses.',
  'Coach analysts through difficult cases. Review their notes and replies, work through the diagnostic steps together and help new starters judge when they can resolve a case at first contact or need to escalate.',
  'Wrote quick-reference guides and reply templates for common system changes. Used repeat questions to identify instructions that needed a clearer example or a different troubleshooting step.',
  'Handed over open incidents between shifts with the user’s contact history, outstanding actions, named owner and next update. Recorded the final fix so colleagues could use it on a similar case.',
  'Wrote release notes, FAQs and known-issue guidance explaining what had changed, which workflows were affected and how users could get help after release.',
];

const ENTRY_IDS = [
  1, 50, 45, 97, 49,
  42, 48, 93, 95, 47,
  7, 43, 87, 86,
  2, 51, 90,
  10, 61, 46, 44,
  99, 94, 13, 96,
];

/** @param {number[]} ids */
function library(ids = ENTRY_IDS) {
  return {
    name: 'IT Service Catalogue Manager Role Library (Fixture)',
    version: '1.0',
    count: 100,
    roles: ids.map((id) => ({
      id,
      title: id === 1 ? 'IT Service Catalogue Manager' : `Documented role ${id}`,
      seniority: 'Senior',
      domain: 'Technology',
      bullet: `Documented task ${id}.`,
      skills: ['Service catalogue management'],
    })),
  };
}

test('catalogue payload maps documented tasks and cv.md support evidence onto the five real jobs', () => {
  const payload = buildServiceCataloguePayload(CV, library(), { title: 'IT Service Catalogue Manager' });

  assert.equal(payload.candidate.name, 'Alex Doe');
  assert.equal(payload.candidate.title, 'IT Service Catalogue Manager');
  assert.equal(payload.candidate.location, 'London, UK');
  assert.equal(payload.candidate.email, 'alex@example.com');
  assert.equal(payload.skills.length, 6);
  assert.match(payload.summary, /IT service management \(ITSM\)/);
  assert.match(payload.summary, /operational level agreements \(OLAs\)/);
  assert.match(payload.summary, /knowledge library/);
  assert.match(payload.summary, /government/);
  assert.match(payload.summary, /customer-focused service catalogues/);
  assert.match(payload.summary, /supplier boundaries/);
  assert.match(payload.summary, /ITIL principles/);

  assert.equal(payload.experience.length, 5);
  assert.deepEqual(payload.experience.map((entry) => entry.bullets.length), [8, 7, 5, 3, 4]);
  assert.equal(payload.experience[0].company, 'RHICS Consulting');
  assert.equal(payload.experience[0].role, 'Senior Service Desk Analyst');
  assert.equal(payload.experience[0].dates, 'Sept 2023 - Present');
  assert.equal(payload.experience[0].location, 'London, UK');
  assert.equal(payload.experience[0].context, 'Internal catalogue and service-level ownership alongside 2nd-line support.');
  assert.equal(payload.experience[1].context, 'Client-facing catalogue programme across NHS, government and multi-supplier accounts, working with UK and Caribbean service teams.');
  assert.match(payload.skills[0].items, /customer-focused service information/);
  assert.match(payload.skills[5].items, /multi-sourced service integration/);
  assert.equal(payload.experience[0].bullets[0], 'Documented task 1.');
  assert.deepEqual(payload.experience[0].bullets.slice(0, 5), [1, 50, 45, 97, 49].map((id) => `Documented task ${id}.`));
  assert.deepEqual(payload.experience[0].bullets.slice(5), SUPPORT_BULLETS.slice(0, 3));
  assert.deepEqual(payload.experience[1].bullets.slice(0, 5), [42, 48, 93, 95, 47].map((id) => `Documented task ${id}.`));
  assert.deepEqual(payload.experience[1].bullets.slice(5), SUPPORT_BULLETS.slice(3, 5));
  assert.deepEqual(payload.experience[2].bullets.slice(4), SUPPORT_BULLETS.slice(5));
  assert.equal(payload.experience[3].company, 'Central Manchester University Hospitals NHS Foundation Trust');
  assert.equal(payload.experience[3].context, 'Catalogue and clinical-safety work delivered alongside floor support and training.');
  assert.equal(payload.experience[4].context, 'Catalogue and service-definition work within a regulated health insurer.');

  assert.deepEqual(payload.projects, [
    { name: 'Catalogue maturity', description: 'At RHICS I documented task 99.' },
    { name: 'Service portfolio', description: 'At RHICS I documented task 94.' },
    { name: 'Catalogue accuracy audit', description: 'At RHICS I documented task 13.' },
    { name: 'Service owner community', description: 'At RHICS I documented task 96.' },
  ]);
  assert.deepEqual(payload.education, [
    { title: 'MBA, Strategic Management', org: 'University of Wales, Cardiff' },
    { title: 'BSc, Business Information Systems', org: 'University of Greenwich, London' },
  ]);
  assert.deepEqual(payload.certifications, [
    { title: 'ITIL Foundation', year: '2016' },
    { title: 'PRINCE2 Practitioner' },
  ]);
  assert.equal(payload.page_format, 'a4');
});

test('catalogue evidence groups tasks under the real jobs and supplies the target vocabulary', () => {
  const payload = buildServiceCataloguePayload(CV, library(), { title: 'IT Service Catalogue Manager' });
  const evidence = buildServiceCatalogueEvidence(payload, { library: 'fixture.json' });

  assert.match(evidence, /^# Documented role evidence/m);
  assert.match(evidence, /Source library: fixture\.json/);
  assert.match(evidence, /Role vocabulary: IT service management \(ITSM\), operational level agreements \(OLAs\)/);
  assert.match(evidence, /customer-focused, multi-sourced/);
  assert.match(evidence, /### RHICS Consulting — London, UK/);
  assert.match(evidence, /\*\*Senior Service Desk Analyst\*\*\nSept 2023 - Present/);
  assert.match(evidence, /- Documented task 1\./);
  assert.match(evidence, /Selected improvements delivered in this role:/);
  assert.ok(evidence.indexOf('Selected improvements delivered in this role:') < evidence.indexOf('**MSP Customer Support Lead'));
  assert.match(evidence, /- At RHICS I documented task 99\./);
  assert.match(evidence, /## Selected Service Improvements/);
});

test('catalogue payload refuses to guess the job title', () => {
  assert.throws(
    () => buildServiceCataloguePayload(CV, library(), { title: '  ' }),
    /--title is required/,
  );
});

test('catalogue payload refuses a plan whose library entry is missing', () => {
  const missing = ENTRY_IDS.filter((id) => id !== 42);
  assert.throws(
    () => buildServiceCataloguePayload(CV, library(missing), { title: 'IT Service Catalogue Manager' }),
    /no entry #42/,
  );
});

test('catalogue payload refuses a different role library', () => {
  const wrong = { ...library(), name: 'Business Analyst Role Library (STAR)' };
  assert.throws(
    () => buildServiceCataloguePayload(CV, wrong, { title: 'IT Service Catalogue Manager' }),
    /wrong role library/,
  );
  const relabelled = {
    ...library(),
    roles: library().roles.map((role) => (role.id === 1 ? { ...role, title: 'Business Analyst' } : role)),
  };
  assert.throws(
    () => buildServiceCataloguePayload(CV, relabelled, { title: 'IT Service Catalogue Manager' }),
    /wrong role library/,
  );
});

test('catalogue payload refuses a cv.md whose jobs no longer match the plan', () => {
  const drifted = CV.replace('**Senior Service Desk Analyst**', '**Service Desk Manager**');
  assert.throws(
    () => buildServiceCataloguePayload(drifted, library(), { title: 'IT Service Catalogue Manager' }),
    /not "RHICS Consulting — Senior Service Desk Analyst"/,
  );
});

test('catalogue payload refuses a cv.md that lost a planned support bullet', () => {
  const drifted = CV.replace(
    'Coordinate communications during outages. Establish which teams are affected, confirm any workaround with engineering and issue plain-English updates as the investigation progresses.',
    'Coordinate communications during outages.',
  );
  assert.throws(
    () => buildServiceCataloguePayload(drifted, library(), { title: 'IT Service Catalogue Manager' }),
    /planned support bullet/,
  );
});
