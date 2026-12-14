import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { applyDocumentedTasks, buildServiceDeskEvidence, buildServiceDeskPayload } from '../scripts/service-desk-payload.mjs';

const CV = `# CV — Alex Doe

**Location** London, UK
**Email** alex@example.com
**Phone** (+44) 7000 000000

## Professional Summary

I support users of a recruitment platform and keep them informed while technical teams investigate.

## Work Experience

### Acme Services — London

**Senior Service Desk Analyst**
Jan 2020 - Present

- Support hiring teams on the employer dashboard. Check permissions and explain the next step.
- Manage the second-line queue and review ageing cases against the SLA.

## Selected Service Improvements

- At Acme, investigated a disputed report ahead of a senior review. Separated usage guidance from a product defect.

## Education

- BSc, Computing | Example University, London

## Certifications

- ITIL Foundation | 2020
- PRINCE2 Practitioner

## Skills

- **Platform support** | Employer dashboards, role-based access
- **Service reporting** | Excel, Power BI
`;

test('service-desk payload reads the master CV into the template schema', () => {
  const payload = buildServiceDeskPayload(CV, { title: 'Senior Service Desk Analyst' });
  assert.equal(payload.candidate.name, 'Alex Doe');
  assert.equal(payload.candidate.title, 'Senior Service Desk Analyst');
  assert.equal(payload.candidate.location, 'London, UK');
  assert.equal(payload.summary, 'I support users of a recruitment platform and keep them informed while technical teams investigate.');
  assert.deepEqual(payload.skills, [
    { category: 'Platform support', items: 'Employer dashboards, role-based access' },
    { category: 'Service reporting', items: 'Excel, Power BI' },
  ]);
  assert.deepEqual(payload.experience, [{
    company: 'Acme Services',
    role: 'Senior Service Desk Analyst',
    location: 'London, UK',
    dates: 'Jan 2020 - Present',
    bullets: [
      'Support hiring teams on the employer dashboard. Check permissions and explain the next step.',
      'Manage the second-line queue and review ageing cases against the SLA.',
    ],
  }]);
  assert.deepEqual(payload.projects, [{
    name: 'Disputed report review',
    description: 'At Acme, investigated a disputed report ahead of a senior review. Separated usage guidance from a product defect.',
  }]);
  assert.deepEqual(payload.education, [{ title: 'BSc, Computing', org: 'Example University, London' }]);
  assert.deepEqual(payload.certifications, [
    { title: 'ITIL Foundation', year: '2020' },
    { title: 'PRINCE2 Practitioner' },
  ]);
  assert.equal(payload.page_format, 'a4');
});

test('service-desk payload refuses to guess the job title', () => {
  assert.throws(() => buildServiceDeskPayload(CV, { title: '  ' }), /--title is required/);
});

const LIBRARY = {
  name: 'Service Desk Role Library (test)',
  roles: [
    { id: 1, title: 'Senior Service Desk Analyst', bullet: 'Raised first-line resolution from 61% to 88%.' },
    { id: 2, title: 'Senior Service Desk Analyst (Problem Management)', bullet: 'Converted 9 recurring fault patterns into evidenced problem records.' },
  ],
};

test('documented tasks replace the planned job bullets and keep the planned cv.md lines', () => {
  const payload = buildServiceDeskPayload(CV, { title: 'Senior Service Desk Analyst' });
  applyDocumentedTasks(payload, LIBRARY, {
    plan: [{
      company: 'Acme Services',
      role: 'Senior Service Desk Analyst',
      entryIds: [1, 2],
      cvBullets: ['Manage the second-line queue and review ageing cases against the SLA.'],
    }],
  });
  assert.deepEqual(payload.experience[0].bullets, [
    'Raised first-line resolution from 61% to 88%.',
    'Converted 9 recurring fault patterns into evidenced problem records.',
    'Manage the second-line queue and review ageing cases against the SLA.',
  ]);
});

test('a plan that no longer matches cv.md fails instead of rendering a silent hole', () => {
  const payload = buildServiceDeskPayload(CV, { title: 'Senior Service Desk Analyst' });
  assert.throws(() => applyDocumentedTasks(payload, LIBRARY, {
    plan: [{ company: 'Acme Services', role: 'Senior Service Desk Analyst', entryIds: [99], cvBullets: [] }],
  }), /no entry #99/);
  assert.throws(() => applyDocumentedTasks(payload, LIBRARY, {
    plan: [{ company: 'Acme Services', role: 'Senior Service Desk Analyst', entryIds: [1], cvBullets: ['A line that is not in cv.md'] }],
  }), /no longer has the planned task/);
});

test('the evidence file names each real job, title and period around its tasks', () => {
  const payload = buildServiceDeskPayload(CV, { title: 'Senior Service Desk Analyst' });
  applyDocumentedTasks(payload, LIBRARY, {
    plan: [{ company: 'Acme Services', role: 'Senior Service Desk Analyst', entryIds: [1], cvBullets: [] }],
  });
  const evidence = buildServiceDeskEvidence(payload, { library: 'test-library.json' });
  assert.match(evidence, /Source library: test-library\.json/);
  assert.match(evidence, /### Acme Services — London, UK/);
  assert.match(evidence, /\*\*Senior Service Desk Analyst\*\*/);
  assert.match(evidence, /Jan 2020 - Present/);
  assert.match(evidence, /- Raised first-line resolution from 61% to 88%\./);
});

test('the real 011 plan keeps Capgemini and both Rhics roles from cv.md', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const markdown = readFileSync(join(root, 'cv.md'), 'utf8');
  const library = JSON.parse(readFileSync(join(root, 'data/role-library/service_desk_roles_star.json'), 'utf8'));
  const payload = buildServiceDeskPayload(markdown, { title: 'Senior Service Desk Analyst', library });
  assert.equal(payload.experience.length, 6);
  const rhics = payload.experience.filter((entry) => entry.company === 'RHICS Consulting');
  assert.deepEqual(rhics.map((entry) => entry.role), [
    'Senior Service Desk Analyst',
    'MSP Customer Support Lead / Technical Support Analyst',
  ]);
  assert.deepEqual(rhics.map((entry) => entry.dates), ['Sept 2023 - Present', 'Sept 2019 - Aug 2023']);
  const capgemini = payload.experience.find((entry) => entry.company === 'Capgemini');
  assert.equal(capgemini.role, 'Business Analyst');
  assert.equal(capgemini.dates, 'January 2017 - January 2020');
  assert.equal(capgemini.bullets.length, 5);
  assert.match(capgemini.bullets[0], /^Analysed system logs/);
  assert.match(capgemini.bullets[1], /^Produced regular project reporting/);
  assert.match(capgemini.bullets[2], /^Designed user acceptance testing/);
  assert.match(capgemini.bullets[3], /^Gathered business and data requirements/);
  assert.match(capgemini.bullets[4], /^Defined business processes/);
  assert.equal(payload.experience.find((entry) => entry.company === 'BenevolentAI').bullets.length, 7);
  assert.equal(payload.experience.find((entry) => entry.company.startsWith('Central Manchester')).bullets.length, 7);
  assert.equal(payload.experience.reduce((total, entry) => total + entry.bullets.length, 0), 36);
});
