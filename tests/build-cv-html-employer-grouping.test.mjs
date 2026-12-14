// tests/build-cv-html-employer-grouping.test.mjs — one employer, one job block.
//
// A promotion at the same company used to print the employer name once per
// role, which reads as two jobs (the 011 Cabinet Office CV was reported for
// exactly that). Adjacent roles must share one .job block: the company once,
// then each role's own title, dates and bullets.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT } from './helpers.mjs';

const dirs = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true, maxRetries: 10 }); });

const role = (company, title, dates, location = 'London, UK') => ({
  company,
  role: title,
  location,
  dates,
  bullets: [`${title} did a documented thing.`],
});

function payload(experience, extra = {}) {
  return {
    ...extra,
    lang: 'en',
    candidate: { name: 'Test Candidate', title: 'Senior Service Desk Analyst', email: 't@example.com', location: 'London, UK' },
    summary: 'Supports users of a recruitment platform.',
    skills: [{ category: 'Platform support', items: 'Role-based access, employer dashboards' }],
    experience,
    projects: [],
    education: [{ title: 'BSc, Computing', org: 'Example University, London' }],
    certifications: [],
    page_format: 'a4',
  };
}

/**
 * Render through the real service-desk template pack, with an optional edit to
 * its experience partial, so the assertions cover the same path the CV uses.
 */
function render(experience, { editPartial, extra } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'build-cv-grouping-'));
  dirs.push(dir);
  cpSync(join(ROOT, 'templates', 'service-desk'), join(dir, 'pack'), { recursive: true });
  if (editPartial) {
    const file = join(dir, 'pack', 'sections', 'experience.html');
    writeFileSync(file, editPartial(readFileSync(file, 'utf8')));
  }
  writeFileSync(join(dir, 'in.json'), JSON.stringify(payload(experience, extra)));
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.toUpperCase().startsWith('CAREER_OPS_')) delete env[key];
  env.CAREER_OPS_ROOT = dir;
  const run = spawnSync(
    process.execPath,
    [join(ROOT, 'build-cv-html.mjs'), 'in.json', 'out.html', join(dir, 'pack', 'cv-template.service-desk.html')],
    { cwd: dir, env, encoding: 'utf8', timeout: 30000 },
  );
  assert.equal(run.status, 0, run.stderr || run.stdout);
  return readFileSync(join(dir, 'out.html'), 'utf8');
}

/** The default template keeps the employer inside `.job-header`; a group must
 * not be half-hoisted (location above company) on that layout. */
function renderDefault(experience) {
  const dir = mkdtempSync(join(tmpdir(), 'build-cv-grouping-default-'));
  dirs.push(dir);
  writeFileSync(join(dir, 'in.json'), JSON.stringify(payload(experience)));
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.toUpperCase().startsWith('CAREER_OPS_')) delete env[key];
  env.CAREER_OPS_ROOT = dir;
  const run = spawnSync(
    process.execPath,
    [join(ROOT, 'build-cv-html.mjs'), 'in.json', 'out.html', join(ROOT, 'templates', 'cv-template.html')],
    { cwd: dir, env, encoding: 'utf8', timeout: 30000 },
  );
  assert.equal(run.status, 0, run.stderr || run.stdout);
  return readFileSync(join(dir, 'out.html'), 'utf8');
}

const count = (html, needle) => html.split(needle).length - 1;

test('adjacent roles at one employer share one block and name the company once', () => {
  const html = render([
    role('Acme Ltd', 'Senior Service Desk Analyst', 'Sept 2023 - Present'),
    role('acme ltd.', 'MSP Customer Support Lead', 'Sept 2019 - Aug 2023'),
    role('Beta Corp', 'Support Analyst', 'Jan 2017 - Aug 2019'),
  ]);
  assert.equal(count(html, 'class="job"'), 2, 'two employers, two blocks');
  assert.equal(count(html, 'Acme Ltd'), 1, 'the employer is printed once for the group');
  // The headline repeats the candidate's job title, so read order inside the
  // experience section only.
  const work = html.slice(html.indexOf('WORK EXPERIENCE'));
  const first = work.indexOf('Acme Ltd');
  const senior = work.indexOf('Senior Service Desk Analyst');
  const msp = work.indexOf('MSP Customer Support Lead');
  const next = work.indexOf('Beta Corp');
  // A grouped block leads with the one employer, then both role titles: the
  // second title must never read as a job with no company above it.
  assert.ok(first < senior && senior < msp && msp < next, 'the employer heads the block, then both roles in order');
  const blockStart = work.lastIndexOf('<div class="job">', first);
  const nextJob = work.indexOf('<div class="job">', first);
  const block = work.slice(blockStart, nextJob > 0 ? nextJob : undefined);
  assert.equal(count(block, 'class="job-company"'), 1, 'only one employer line inside the grouped block');
  assert.doesNotMatch(block.slice(block.indexOf('MSP Customer Support Lead')), /class="job-company"/, 'the second role has no company line of its own');
  assert.match(html, /Sept 2023 - Present/, 'the newer role keeps its own dates');
  assert.match(html, /Sept 2019 - Aug 2023/, 'the older role keeps its own dates');
});

test('a different employer between two stints starts a new block', () => {
  const html = render([
    role('Acme Ltd', 'Senior Service Desk Analyst', 'Sept 2023 - Present'),
    role('Beta Corp', 'Support Analyst', 'Jan 2020 - Aug 2023'),
    role('Acme Ltd', 'Service Desk Analyst', 'Feb 2017 - Dec 2019'),
  ]);
  assert.equal(count(html, 'class="job"'), 3, 'the return to Acme is a third job, not part of the first');
  assert.equal(count(html, 'Acme Ltd'), 2, 'each stint names the employer');
});

test('a partial with no .job wrapper falls back to one block per role, without empty employer text', () => {
  const html = render([
    role('Acme Ltd', 'Senior Service Desk Analyst', 'Sept 2023 - Present'),
    role('Acme Ltd', 'MSP Customer Support Lead', 'Sept 2019 - Aug 2023'),
  ], {
    editPartial: (partial) => partial
      .replace('<div class="job">\n', '')
      .replace('  </ul>\n</div>', '  </ul>'),
  });
  assert.equal(count(html, 'class="job"'), 0, 'the template declares no job block, so none is invented');
  assert.match(html, /Senior Service Desk Analyst/, 'the first role still renders');
  assert.match(html, /MSP Customer Support Lead/, 'the second role still renders');
  assert.doesNotMatch(html, /class="job-company">\s*</, 'no phantom empty employer is left behind');
});

test('a group keeps the template\'s own wrapper classes and attributes', () => {
  const html = render([
    role('Acme Ltd', 'Senior Service Desk Analyst', 'Sept 2023 - Present'),
    role('Acme Ltd', 'MSP Customer Support Lead', 'Sept 2019 - Aug 2023'),
  ], {
    editPartial: (partial) => partial.replace('<div class="job">', '<div class="job wide" data-x="1">'),
  });
  assert.equal(count(html, '<div class="job wide" data-x="1">'), 1, 'the block uses the template\'s own tag');
  assert.equal(count(html, 'Acme Ltd'), 1, 'the employer is still printed once');
  assert.match(html, /Senior Service Desk Analyst/);
  assert.match(html, /MSP Customer Support Lead/);
});

test('a header-first template is not half-hoisted: employer stays above location', () => {
  const html = renderDefault([
    role('Acme Ltd', 'Senior Service Desk Analyst', 'Sept 2023 - Present'),
    role('Acme Ltd', 'MSP Customer Support Lead', 'Sept 2019 - Aug 2023'),
  ]);
  assert.equal(count(html, 'class="job"'), 1, 'still one employer block');
  const start = html.indexOf('<div class="job"');
  const block = html.slice(start, html.indexOf('<div class="job"', start + 10));
  assert.equal(count(block, 'class="job-company"'), 1);
  assert.ok(block.indexOf('Acme Ltd') < block.indexOf('London, UK'), 'the employer leads, not the city');
  assert.match(block, /Senior Service Desk Analyst/);
  assert.match(block, /MSP Customer Support Lead/);
  assert.match(block, /Sept 2019 - Aug 2023/, 'the older role keeps its dates');
});

test('the grouped block opens with the employer, not an unnamed role', () => {
  const html = render([
    role('Acme Ltd', 'Senior Service Desk Analyst', 'Sept 2023 - Present'),
    role('Acme Ltd', 'MSP Customer Support Lead', 'Sept 2019 - Aug 2023'),
  ]);
  const job = html.slice(html.indexOf('<div class="job">'), html.indexOf('<!-- PROJECTS'));
  const company = job.indexOf('class="job-company"');
  const senior = job.indexOf('Senior Service Desk Analyst');
  const msp = job.indexOf('MSP Customer Support Lead');
  assert.ok(company >= 0 && company < senior && senior < msp, 'employer first, then both titles');
  assert.doesNotMatch(job.slice(msp), /class="job-(?:company|location)"/, 'the later role does not start a second header');
});

test('repeat_employer prints the employer on every role instead of grouping', () => {
  const html = render([
    role('Acme Ltd', 'Senior Service Desk Analyst', 'Sept 2023 - Present'),
    role('Acme Ltd', 'MSP Customer Support Lead', 'Sept 2019 - Aug 2023'),
  ], { extra: { repeat_employer: true } });
  assert.equal(count(html, 'class="job"'), 2, 'each role gets its own block');
  const work = html.slice(html.indexOf('WORK EXPERIENCE'));
  assert.equal(count(work, 'Acme Ltd'), 2, 'the employer is printed for both roles');
  const jobs = work.split('<div class="job">');
  assert.equal(jobs.length - 1, 2, 'two job blocks');
  assert.match(jobs[2], /class="job-company">Acme Ltd/, 'the second role has its own employer line');
  assert.match(jobs[2], /MSP Customer Support Lead/);
  assert.match(jobs[2], /Sept 2019 - Aug 2023/);
});

test('a location that differs from the first role is kept', () => {
  const html = render([
    role('Acme Ltd', 'Senior Service Desk Analyst', 'Sept 2023 - Present', 'London, UK'),
    role('Acme Ltd', 'MSP Customer Support Lead', 'Sept 2019 - Aug 2023', 'Leeds, UK'),
  ]);
  assert.equal(count(html, 'class="job"'), 1);
  assert.match(html, /London, UK/);
  assert.match(html, /Leeds, UK/, 'a role in another city keeps its own location');
});
