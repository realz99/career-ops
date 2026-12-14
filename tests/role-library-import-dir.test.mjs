// tests/role-library-import-dir.test.mjs — a documented JOB ROLES folder is
// imported as one unit: every file validates, or nothing is installed.
//
// Run:  node --test tests/role-library-import-dir.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeSpawn } from './helpers/describe-spawn.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

function entry(id, title = 'Service Desk Analyst', seniority = 'Senior') {
  return {
    id,
    title,
    seniority,
    domain: 'Cross-industry',
    situation: 'A desk missed its resolution target.',
    task: 'Raise first-line resolution.',
    action: 'Wrote knowledge articles and coached the team.',
    result: 'Resolution rose from 61% to 88%.',
    bullet: 'Raised first-line resolution from 61% to 88% with knowledge and coaching.',
    skills: ['First-line resolution', 'ITIL incident management'],
  };
}

function runCli(dir, args) {
  const result = spawnSync(process.execPath, [join(ROOT, 'role-library.mjs'), ...args], {
    cwd: dir,
    encoding: 'utf-8',
    timeout: 60_000,
    env: { ...process.env, CAREER_OPS_ROOT: dir, CAREER_OPS_DATA_DIR: '' },
  });
  assert.equal(result.error, undefined, `spawn failed: ${result.error?.message}`);
  return result;
}

test('--import-dir installs every library under its own file name', () => {
  const dir = mkdtempSync(join(tmpdir(), 'career-ops-role-dir-'));
  const source = join(dir, 'JOB ROLES');
  try {
    mkdirSync(source, { recursive: true });
    writeFileSync(join(source, 'service_desk_roles_star.json'), JSON.stringify({
      name: 'Service Desk Role Library (STAR)', count: 1, roles: [entry(1)],
    }));
    writeFileSync(join(source, 'pmo_roles_star.json'), JSON.stringify({
      name: 'PMO Role Library (STAR)', count: 1, roles: [entry(1, 'PMO Analyst', 'Director')],
    }));

    const result = runCli(dir, ['--import-dir', source]);
    assert.equal(result.status, 0, describeSpawn(result));
    assert.match(result.stdout, /Installed 2 libraries \(2 entries\)/);

    for (const file of ['service_desk_roles_star.json', 'pmo_roles_star.json']) {
      assert.equal(existsSync(join(dir, 'data', 'role-library', file)), true, `${file} installed`);
    }
    const stored = JSON.parse(readFileSync(join(dir, 'data', 'role-library', 'pmo_roles_star.json'), 'utf8'));
    assert.equal(stored.provenance, 'role-library');
    assert.equal(stored.roles[0].seniority, 'Director', 'the documented level is kept, not dropped');
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('--import-dir refuses the whole folder when one file is malformed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'career-ops-role-dir-bad-'));
  const source = join(dir, 'JOB ROLES');
  try {
    mkdirSync(source, { recursive: true });
    writeFileSync(join(source, 'good.json'), JSON.stringify({ name: 'Good', count: 1, roles: [entry(1)] }));
    writeFileSync(join(source, 'broken.json'), JSON.stringify({ name: 'Broken', count: 1, roles: [entry(1, 'Analyst', 'Expert')] }));

    const result = runCli(dir, ['--import-dir', source]);
    assert.equal(result.status, 1, 'a partial import would hide a whole role family');
    assert.match(result.stderr, /Nothing was written/);
    assert.equal(existsSync(join(dir, 'data', 'role-library', 'good.json')), false);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('--import-dir --dry-run reports without writing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'career-ops-role-dir-dry-'));
  const source = join(dir, 'JOB ROLES');
  try {
    mkdirSync(source, { recursive: true });
    writeFileSync(join(source, 'service_desk_roles_star.json'), JSON.stringify({ name: 'Desk', count: 1, roles: [entry(1)] }));

    const result = runCli(dir, ['--import-dir', source, '--dry-run']);
    assert.equal(result.status, 0, describeSpawn(result));
    assert.match(result.stdout, /Would install 1 entry/);
    assert.equal(existsSync(join(dir, 'data', 'role-library', 'service_desk_roles_star.json')), false);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
