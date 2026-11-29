import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { captureJd } from '../capture-jd.mjs';

test('browser capture adds text to an existing posting without duplicating or replacing it', async t => {
  const root = mkdtempSync(join(tmpdir(), 'career-ops-browser-capture-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const url = 'https://jobs.example.invalid/role/1';
  const text = 'Responsibilities\n\nDesign a public survey and evaluate the findings.';
  assert.equal((await captureJd({ url, dataRoot: root })).appended, true);
  const upgraded = await captureJd({ url: `${url}?utm_source=fixture`, dataRoot: root, text, addMissingText: true });
  assert.ok(upgraded.duplicate && upgraded.capture);
  const repeated = await captureJd({ url, dataRoot: root, text: 'Different text', addMissingText: true });
  assert.equal(repeated.capture, null);
  const lookup = spawnSync(process.execPath, [fileURLToPath(new URL('../capture-jd.mjs', import.meta.url)), '--find', url, '--browser-text'], {
    env: { ...process.env, CAREER_OPS_ROOT: root }, encoding: 'utf8',
  });
  assert.equal(lookup.status, 0, lookup.stderr);
  assert.equal(lookup.stdout.trim(), text);
});
