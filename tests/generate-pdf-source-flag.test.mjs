// tests/generate-pdf-source-flag.test.mjs — --source adds fact-gate evidence,
// and a mistyped path must fail instead of silently running without it.
//
// These cases stop before any render, so Chromium is not needed.
//
// Run:  node --test tests/generate-pdf-source-flag.test.mjs

import { test } from "node:test";
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

function run(args) {
  const dir = mkdtempSync(join(tmpdir(), 'career-ops-pdf-source-'));
  try {
    const result = spawnSync(process.execPath, [join(ROOT, 'generate-pdf.mjs'), ...args], {
      cwd: dir,
      encoding: 'utf-8',
      timeout: 60_000,
      env: { ...process.env, CAREER_OPS_ROOT: dir, CAREER_OPS_DATA_DIR: '' },
    });
    assert.equal(result.error, undefined, `spawn failed: ${result.error?.message}`);
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

test('--source with a missing file fails before rendering', () => {
  const result = run(['in.html', 'out.pdf', '--source=/definitely/not/here/roles.md']);
  assert.equal(result.status, 1, 'a gate that ran without the named evidence would block its own bullets');
  assert.match(result.stderr, /--source file not found/);
});

test('--source as a bare flag is rejected instead of being read as a path', () => {
  const result = run(['in.html', 'out.pdf', '--source']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /--source takes its path after "="/);
});

