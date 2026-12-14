// tests/role-library.test.mjs — the role library is reference material, and
// every reader has to keep it that way.
//
// Three things are asserted here because each one failed silently in an
// earlier generation of this workflow: an entry with no bullet was accepted
// and became an empty CV line; a keyword matched inside a longer word ("SQL" in
// "NoSQL"); and a malformed library reported itself as "no library installed",
// so the candidate saw an empty panel instead of an error.
//
// Run:  node --test tests/role-library.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ROLE_LIBRARY_PROVENANCE,
  coverageIdeas,
  loadLibraryDirectory,
  normalizeLibrary,
  rankRoles,
  scoreRole,
  skillsInText,
  termInText,
} from '../lib/role-library.mjs';
import { describeSpawn } from './helpers/describe-spawn.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

function entry(overrides = {}) {
  return {
    id: 1,
    title: 'Business Analyst',
    seniority: 'Mid',
    domain: 'Banking',
    situation: 'A bank tracked requests in spreadsheets.',
    task: 'Document the process.',
    action: 'Mapped the as-is process and wrote 24 requirements.',
    result: 'Duplicate entry fell 70%.',
    bullet: 'Mapped the as-is request workflow and defined 24 requirements, cutting duplicate entry 70%.',
    skills: ['Requirements elicitation', 'BPMN', 'Process mapping'],
    ...overrides,
  };
}

test('normalizeLibrary reads a task library, keeping its grouping and its own warning', () => {
  const { library, errors } = normalizeLibrary({
    name: 'SOC tasks',
    count: 1,
    notes: ['Metrics and incidents are illustrative examples.'],
    tasks: [
      {
        id: 1,
        title: 'SOC Analyst (Tier 1)',
        seniority: 'Entry',
        function: 'Security Operations',
        bullet: 'Triaged alerts and logged every disposition.',
        skills: ['Alert triage', 'SIEM queries'],
      },
    ],
  });
  assert.deepEqual(errors, []);
  assert.equal(library.roles[0].domain, 'Security Operations', 'function is the task file\'s domain');
  assert.deepEqual(library.roles[0].skills, ['Alert triage', 'SIEM queries']);
  assert.equal(library.roles[0].provenance, 'role-library');
  assert.equal(library.authored, '', 'an imported library is not the candidate\'s own');
  assert.deepEqual(library.notes, ['Metrics and incidents are illustrative examples.']);
});

test('normalizeLibrary accepts keywords when a task file has no skills list', () => {
  const { library, errors } = normalizeLibrary({
    tasks: [{ id: 1, title: 'Detection engineer', seniority: 'Senior', function: 'Security Engineering', bullet: 'Rewrote rules.', keywords: ['SIEM', 'Detection tuning'] }],
  });
  assert.deepEqual(errors, []);
  assert.deepEqual(library.roles[0].skills, ['SIEM', 'Detection tuning']);
});

test('normalizeLibrary keeps a candidate-authored library marked as theirs', () => {
  const { library } = normalizeLibrary({ authored: 'candidate', roles: [entry()] });
  assert.equal(library.authored, 'candidate');
  assert.equal(library.provenance, 'candidate-task');
  assert.equal(library.roles[0].provenance, 'candidate-task', 'one field a reader can key off');
});

test('normalizeLibrary reads the source shape and stamps provenance on every entry', () => {
  const { library, errors } = normalizeLibrary(
    { name: 'BA Library', version: '1.0', method: 'STAR', count: 2, roles: [entry(), entry({ id: 2, domain: 'Insurance' })] },
    { source: 'ba_roles_star.json', imported: '2026-12-04' },
  );
  assert.deepEqual(errors, []);
  assert.equal(library.count, 2);
  assert.equal(library.name, 'BA Library');
  assert.equal(library.provenance, ROLE_LIBRARY_PROVENANCE);
  for (const role of library.roles) assert.equal(role.provenance, ROLE_LIBRARY_PROVENANCE);
});

test('normalizeLibrary reports a missing bullet instead of installing a blank line', () => {
  const { library, errors } = normalizeLibrary({ count: 1, roles: [entry({ bullet: '   ' })] });
  assert.equal(library.count, 0, 'the invalid entry is dropped');
  assert.match(errors.join('\n'), /bullet is required/);
});

test('normalizeLibrary refuses an unknown seniority rather than guessing one', () => {
  const { errors } = normalizeLibrary({ count: 1, roles: [entry({ seniority: 'Expert' })] });
  assert.match(errors.join('\n'), /seniority "Expert"/);
});

test('normalizeLibrary reports a count that no longer describes the file', () => {
  const { errors } = normalizeLibrary({ count: 200, roles: [entry()] });
  assert.match(errors.join('\n'), /count says 200, file has 1 entries/);
});

test('normalizeLibrary refuses a duplicate id, the identity a UI round-trips', () => {
  const { errors } = normalizeLibrary({ count: 2, roles: [entry(), entry()] });
  assert.match(errors.join('\n'), /duplicate id/);
});

test('termInText matches whole words and one plural form only', () => {
  assert.equal(termInText('SQL', 'Used SQL daily'), true);
  assert.equal(termInText('SQL', 'Migrated a NoSQL store'), false, 'SQL must not match inside NoSQL');
  assert.equal(termInText('analysis', 'Process analysis and mapping'), true);
  assert.equal(termInText('analysis', 'Worked as an analyst'), false, 'analysis must not match analyst');
  assert.equal(termInText('requirement', 'Wrote 24 requirements'), true);
});

test('scoreRole weights a tagged skill above the same word in prose', () => {
  const tagged = scoreRole(entry({ skills: ['BPMN'] }), ['BPMN']);
  const prose = scoreRole(entry({ skills: ['Excel'], action: 'Used BPMN to map the process.' }), ['BPMN']);
  assert.equal(tagged.score, 3);
  assert.equal(prose.score, 1);
  assert.deepEqual(tagged.matched, ['BPMN']);
});

test('rankRoles filters by domain and level, then orders by score', () => {
  const roles = [
    entry({ id: 1, domain: 'Banking', skills: ['Excel'] }),
    entry({ id: 2, domain: 'Banking', skills: ['BPMN'] }),
    entry({ id: 3, domain: 'Insurance', skills: ['BPMN'] }),
    entry({ id: 4, domain: 'Banking', seniority: 'Senior', skills: ['BPMN'] }),
  ];
  const matches = rankRoles(roles, { keywords: ['BPMN'], domain: 'Banking', level: 'Mid' });
  assert.deepEqual(matches.map((match) => match.role.id), [2], 'only Mid Banking BPMN survives');
  const unfiltered = rankRoles(roles, { keywords: ['BPMN'] });
  assert.deepEqual(unfiltered.map((match) => match.role.id), [2, 3, 4]);
  assert.deepEqual(rankRoles(roles, { keywords: ['gRPC'] }), [], 'no match is no match');
});

test('skillsInText recovers BA terms a tech-vocabulary extractor misses', () => {
  const roles = [entry({ skills: ['BPMN', 'Process mapping', 'Stakeholder interviews'] })];
  assert.deepEqual(
    skillsInText(roles, 'You will use BPMN and process mapping with stakeholder interviews.').sort(),
    ['BPMN', 'Process mapping', 'Stakeholder interviews'],
  );
  assert.deepEqual(skillsInText(roles, 'Nothing relevant here.'), []);
});

test('skillsInText credits an advert phrase whose tag carries a generic qualifier', () => {
  const roles = [entry({ skills: ['Service catalogue design', 'ITIL'] })];
  assert.deepEqual(
    skillsInText(roles, 'You will own the service catalogue and its ITIL process.').sort(),
    ['ITIL', 'Service catalogue'],
    'the advert says "service catalogue"; the tag adds "design"',
  );
  assert.deepEqual(
    skillsInText(roles, 'You will own the service catalogue design.'),
    ['Service catalogue design'],
    'the full tag wins when the advert repeats it',
  );
});

test('coverageIdeas maps an uncovered keyword to the entries that illustrate it', () => {
  const roles = [entry({ id: 1, skills: ['BPMN'] }), entry({ id: 2, skills: ['SQL'] })];
  const ideas = coverageIdeas(roles, ['BPMN', 'gRPC'], { limit: 1 });
  assert.equal(ideas.length, 1, 'a keyword no entry covers is left out, not padded');
  assert.equal(ideas[0].keyword, 'BPMN');
  assert.equal(ideas[0].matches[0].role.id, 1);
});

test('coverageIdeas applies the same domain and level filters as ranking', () => {
  const roles = [
    entry({ id: 1, domain: 'Banking', skills: ['BPMN'] }),
    entry({ id: 2, domain: 'Insurance', skills: ['BPMN'] }),
  ];
  const ideas = coverageIdeas(roles, ['BPMN'], { domain: 'Insurance' });
  assert.deepEqual(ideas[0].matches.map((match) => match.role.id), [2], 'a Banking run must not be illustrated with an Insurance entry');
  assert.deepEqual(coverageIdeas(roles, ['BPMN'], { level: 'Senior' }), []);
});

test('loadLibraryDirectory treats a missing directory as empty and a broken file as an error', () => {
  const dir = mkdtempSync(join(tmpdir(), 'career-ops-role-lib-'));
  try {
    assert.deepEqual(loadLibraryDirectory(join(dir, 'nope')), { libraries: [], roles: [], errors: [] });

    writeFileSync(join(dir, 'bad.json'), '{ not json');
    writeFileSync(join(dir, 'good.json'), JSON.stringify({ name: 'Good', count: 1, roles: [entry()] }));
    const loaded = loadLibraryDirectory(dir);
    assert.equal(loaded.errors.length, 1);
    assert.match(loaded.errors[0], /^bad\.json:/);
    assert.equal(loaded.libraries.length, 1);
    assert.equal(loaded.roles.length, 1);
    assert.equal(loaded.roles[0].key, 'good.json#1');
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

/** Run the CLI in a fresh data root holding one installed library. */
function run(args, setup = true) {
  const dir = mkdtempSync(join(tmpdir(), 'career-ops-role-cli-'));
  try {
    mkdirSync(join(dir, 'data', 'role-library'), { recursive: true });
    mkdirSync(join(dir, 'reports'), { recursive: true });
    writeFileSync(join(dir, 'cv.md'), '# CV\n\nBusiness analysis. SQL. Stakeholder interviews.\n');
    writeFileSync(join(dir, 'reports', '001-test.md'), [
      '# Report: Test -- Bank -- BA',
      '',
      '## Keywords extracted',
      'BPMN, requirements elicitation, stakeholder interviews, SQL, gRPC',
      '',
      '## Job Description (archived verbatim)',
      'Test body.',
      '',
    ].join('\n'));
    if (setup) {
      writeFileSync(join(dir, 'data', 'role-library', 'ba.json'), JSON.stringify({ name: 'BA Library', count: 2, roles: [entry(), entry({ id: 2, skills: ['SQL'] })] }));
    }
    const r = spawnSync(process.execPath, [join(ROOT, 'role-library.mjs'), ...args], {
      cwd: dir,
      encoding: 'utf-8',
      timeout: 60_000,
      env: { ...process.env, CAREER_OPS_ROOT: dir, CAREER_OPS_DATA_DIR: '' },
    });
    assert.equal(r.error, undefined, `spawn failed: ${r.error?.message}`);
    return { ...r, dir };
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

test('--check fails on an empty library rather than reporting a clean run', () => {
  const r = run(['--check'], false);
  assert.equal(r.status, 1, describeSpawn(r));
  assert.match(r.stderr, /No role libraries installed/);
});

test('--check prints each library\'s own warning and marks imported files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'career-ops-role-notes-'));
  try {
    mkdirSync(join(dir, 'data', 'role-library'), { recursive: true });
    writeFileSync(join(dir, 'data', 'role-library', 'soc.json'), JSON.stringify({
      name: 'SOC tasks',
      count: 1,
      notes: ['Illustrative examples, not records of real events.'],
      tasks: [{ id: 1, title: 'SOC Analyst', seniority: 'Entry', function: 'Security Operations', bullet: 'Triaged alerts.', skills: ['SIEM'] }],
    }));
    const r = spawnSync(process.execPath, [join(ROOT, 'role-library.mjs'), '--check'], {
      cwd: dir,
      encoding: 'utf-8',
      timeout: 60_000,
      env: { ...process.env, CAREER_OPS_ROOT: dir, CAREER_OPS_DATA_DIR: '' },
    });
    assert.equal(r.status, 0, describeSpawn(r));
    assert.match(r.stdout, /SOC tasks[^\n]*· reference/);
    assert.match(r.stdout, /⚠ Illustrative examples, not records of real events\./);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('--check reports the shape of a valid library', () => {
  const r = run(['--check']);
  assert.equal(r.status, 0, describeSpawn(r));
  assert.match(r.stdout, /BA Library/);
  assert.match(r.stdout, /2 entries/);
});

test('--missing says the CV was not read instead of printing a coverage figure', () => {
  const r = run(['--match', 'reports/001-test.md', '--missing', 'BPMN,gRPC']);
  assert.equal(r.status, 0, describeSpawn(r));
  assert.match(r.stdout, /2 treated as missing \(cv\.md not read\)/);
  assert.doesNotMatch(r.stdout, /covered by cv\.md/);
});

test('--match on a JD reads its BA terms through the library vocabulary too', () => {
  const dir = mkdtempSync(join(tmpdir(), 'career-ops-role-jd-'));
  try {
    mkdirSync(join(dir, 'data', 'role-library'), { recursive: true });
    writeFileSync(join(dir, 'jd.md'), 'You will use BPMN, process mapping and SQL with stakeholders.\n');
    writeFileSync(join(dir, 'data', 'role-library', 'ba.json'), JSON.stringify({ name: 'BA Library', count: 1, roles: [entry()] }));
    const r = spawnSync(process.execPath, [join(ROOT, 'role-library.mjs'), '--match', './jd.md'], {
      cwd: dir,
      encoding: 'utf-8',
      timeout: 60_000,
      env: { ...process.env, CAREER_OPS_ROOT: dir, CAREER_OPS_DATA_DIR: '' },
    });
    assert.equal(r.status, 0, describeSpawn(r));
    assert.match(r.stdout, /Keywords: 3/, 'SQL plus the two library tags in the JD');
    assert.match(r.stdout, /BPMN/);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('a filtered run says the filter is why no entry illustrates a gap', () => {
  const r = run(['--match', 'reports/001-test.md', '--domain', 'Insurance']);
  assert.equal(r.status, 0, describeSpawn(r));
  assert.match(r.stdout, /No entry in this domain Insurance illustrates them/);
});

test('--match ranks entries and names the gaps, with the reference banner', () => {
  const r = run(['--match', 'reports/001-test.md', '--top', '2']);
  assert.equal(r.status, 0, describeSpawn(r));
  assert.match(r.stdout, /Reference wording only/);
  assert.match(r.stdout, /Keywords: 5 · 2\/5 covered by cv\.md · 3 missing/);
  assert.match(r.stdout, /BPMN/);
  assert.match(r.stdout, /Gaps the library can illustrate/);
});

test('--import refuses to write over the settings-owned my-tasks.json', () => {
  const dir = mkdtempSync(join(tmpdir(), 'career-ops-role-reserved-'));
  try {
    writeFileSync(join(dir, 'lib.json'), JSON.stringify({ name: 'Lib', count: 1, roles: [entry()] }));
    const r = spawnSync(process.execPath, [join(ROOT, 'role-library.mjs'), '--import', './lib.json', '--as', 'my-tasks'], {
      cwd: dir,
      encoding: 'utf-8',
      timeout: 60_000,
      env: { ...process.env, CAREER_OPS_ROOT: dir, CAREER_OPS_DATA_DIR: '' },
    });
    assert.notEqual(r.status, 0, 'the import must fail rather than replace the candidate\'s tasks');
    assert.match(r.stderr, /Config → Role library/);
    assert.equal(existsSync(join(dir, 'data', 'role-library', 'my-tasks.json')), false);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('--import refuses a broken library and writes nothing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'career-ops-role-import-'));
  try {
    const source = join(dir, 'broken.json');
    writeFileSync(source, JSON.stringify({ count: 1, roles: [entry({ bullet: '' })] }));
    const r = spawnSync(process.execPath, [join(ROOT, 'role-library.mjs'), '--import', source], {
      cwd: dir,
      encoding: 'utf-8',
      timeout: 60_000,
      env: { ...process.env, CAREER_OPS_ROOT: dir, CAREER_OPS_DATA_DIR: '' },
    });
    assert.equal(r.status, 1, describeSpawn(r));
    assert.match(r.stderr, /Refusing to install/);
    assert.equal(existsSync(join(dir, 'data', 'role-library', 'broken.json')), false, 'nothing was installed');
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('--as strips a .json suffix instead of installing name.json.json', () => {
  const dir = mkdtempSync(join(tmpdir(), 'career-ops-role-import-'));
  try {
    const source = join(dir, 'source.json');
    writeFileSync(source, JSON.stringify({ name: 'Source', count: 1, roles: [entry()] }));
    const r = spawnSync(process.execPath, [join(ROOT, 'role-library.mjs'), '--import', source, '--as', 'custom.json'], {
      cwd: dir,
      encoding: 'utf-8',
      timeout: 60_000,
      env: { ...process.env, CAREER_OPS_ROOT: dir, CAREER_OPS_DATA_DIR: '' },
    });
    assert.equal(r.status, 0, describeSpawn(r));
    assert.equal(existsSync(join(dir, 'data', 'role-library', 'custom.json')), true);
    assert.equal(existsSync(join(dir, 'data', 'role-library', 'custom.json.json')), false);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('--import installs a valid library with provenance and metadata', () => {
  const dir = mkdtempSync(join(tmpdir(), 'career-ops-role-import-'));
  try {
    const source = join(dir, 'source.json');
    writeFileSync(source, JSON.stringify({ name: 'Source Library', version: '1.0', method: 'STAR', count: 1, notes: ['Source note: examples, not records.'], roles: [entry()] }));
    const r = spawnSync(process.execPath, [join(ROOT, 'role-library.mjs'), '--import', source], {
      cwd: dir,
      encoding: 'utf-8',
      timeout: 60_000,
      env: { ...process.env, CAREER_OPS_ROOT: dir, CAREER_OPS_DATA_DIR: '' },
    });
    assert.equal(r.status, 0, describeSpawn(r));
    const installed = JSON.parse(readFileSync(join(dir, 'data', 'role-library', 'source.json'), 'utf8'));
    assert.equal(installed.count, 1);
    assert.equal(installed.provenance, ROLE_LIBRARY_PROVENANCE);
    assert.equal(installed.method, 'STAR');
    assert.deepEqual(installed.notes, ['Source note: examples, not records.'], 'the source warning travels with the entries');
    assert.equal(installed.roles[0].provenance, ROLE_LIBRARY_PROVENANCE);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('an unknown flag is refused instead of falling through to a default action', () => {
  const r = run(['--matchh', 'reports/001-test.md']);
  assert.equal(r.status, 1, describeSpawn(r));
  assert.match(r.stderr, /unrecognized flag\(s\): --matchh/);
});
