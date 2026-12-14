// The posting link a user finds after pasting an advert (#attach): the archive
// keeps the pasted text, records the link in its capture header, and the CLI
// answers machine-readably for the web route.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { attachCaptureUrl, captureJd } from '../capture-jd.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'capture-jd.mjs');
const sandbox = mkdtempSync(path.join(tmpdir(), 'co-attach-url-'));
test.after(() => rmSync(sandbox, { recursive: true, force: true }));

const JD = [
  'Senior Platform Engineer',
  '',
  'Fixture Labs is hiring a senior engineer to own the deploy pipeline and the',
  'internal developer platform. You will design build caching, run the on-call',
  'rotation for CI, and pair with product teams on service templates.',
  '',
  'Requirements: 6+ years of backend work, Kubernetes, Terraform, Go or Rust.',
  'Remote within EU time zones. Salary band published on request.',
].join('\n');

async function pasted() {
  const root = mkdtempSync(path.join(sandbox, 'root-'));
  mkdirSync(path.join(root, 'data'), { recursive: true });
  const result = await captureJd({
    source: 'pasted',
    text: JD,
    company: 'Fixture Labs',
    role: 'Senior Platform Engineer',
    dataRoot: root,
    date: '2026-12-03',
  });
  assert.equal(result.ok, true, result.error);
  return { root, reference: result.reference, file: result.capture };
}

const body = (text) => text.slice(text.indexOf('\n---\n'));

test('the link is recorded in the header and the pasted text is untouched', async () => {
  const { root, reference, file } = await pasted();
  const before = readFileSync(file, 'utf-8');
  const result = attachCaptureUrl({ reference, url: 'https://example.com/jobs/1', dataRoot: root });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.previous, null);

  const after = readFileSync(file, 'utf-8');
  assert.match(after, /^- \*\*URL:\*\* https:\/\/example\.com\/jobs\/1$/m);
  assert.match(after, /^- \*\*Source:\*\* pasted job description$/m);
  assert.equal(after.includes('(no posting URL)'), false, 'the provenance no longer claims there is no link');
  assert.equal(body(after), body(before), 'the pasted advert itself is byte-for-byte unchanged');
  assert.equal(result.url, 'https://example.com/jobs/1');
});

test('a second link replaces the first, in place, and reports what it replaced', async () => {
  const { root, reference, file } = await pasted();
  assert.equal(attachCaptureUrl({ reference, url: 'https://example.com/jobs/1', dataRoot: root }).ok, true);
  const result = attachCaptureUrl({ reference, url: 'https://example.com/jobs/2', dataRoot: root });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.previous, 'https://example.com/jobs/1');
  const after = readFileSync(file, 'utf-8');
  assert.equal((after.match(/^- \*\*URL:\*\*/gm) || []).length, 1, 'one URL line, not two');
  assert.match(after, /^- \*\*URL:\*\* https:\/\/example\.com\/jobs\/2$/m);
});

test('CRLF captures keep their line endings', async () => {
  const { root, reference, file } = await pasted();
  const crlf = readFileSync(file, 'utf-8').replace(/\n/g, '\r\n');
  writeFileSync(file, crlf);
  assert.equal(attachCaptureUrl({ reference, url: 'https://example.com/jobs/3', dataRoot: root }).ok, true);
  const after = readFileSync(file, 'utf-8');
  assert.ok(after.includes('- **URL:** https://example.com/jobs/3\r\n'));
  assert.equal(after.replace(/\r\n/g, '').includes('\n'), false, 'no bare LF was introduced');
});

test('a link is refused for anything that is not a plain saved advert', async () => {
  const { root, reference } = await pasted();
  const before = readFileSync(path.join(root, 'jds', reference.slice('local:jds/'.length)), 'utf-8');
  for (const bad of [
    'local:jds/../cv.md',
    'local:jds/sub/advert.md',
    'https://example.com/advert.md',
    'local:jds/advert.pdf',
    12,
    null,
  ]) {
    const result = attachCaptureUrl({ reference: bad, url: 'https://example.com/jobs/4', dataRoot: root });
    assert.equal(result.ok, false, String(bad));
  }
  const missing = attachCaptureUrl({ reference: 'local:jds/gone.md', url: 'https://example.com/jobs/4', dataRoot: root });
  assert.equal(missing.ok, false);
  assert.match(missing.error, /missing/);
  assert.equal(readFileSync(path.join(root, 'jds', reference.slice('local:jds/'.length)), 'utf-8'), before);
});

test('a link must be an absolute http(s) URL without credentials', async () => {
  const { root, reference } = await pasted();
  for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'example.com/jobs', 'https://user:pass@example.com/x', '']) {
    const result = attachCaptureUrl({ reference, url: bad, dataRoot: root });
    assert.equal(result.ok, false, JSON.stringify(bad));
  }
});

test('the CLI attach mode answers JSON and the exit code the web route reads', async () => {
  const { root, reference } = await pasted();
  const env = { ...process.env, CAREER_OPS_ROOT: root, CAREER_OPS_DATA_DIR: '' };
  const run = spawnSync(process.execPath, [SCRIPT, '--attach', reference, '--url', 'https://example.com/jobs/5', '--json'], {
    encoding: 'utf-8',
    env,
    timeout: 20000,
  });
  assert.equal(run.status, 0, run.stderr);
  const result = JSON.parse(run.stdout);
  assert.equal(result.ok, true);
  assert.equal(result.url, 'https://example.com/jobs/5');
  assert.equal(result.reference, reference);

  const bad = spawnSync(process.execPath, [SCRIPT, '--attach', reference, '--url', 'javascript:alert(1)', '--json'], {
    encoding: 'utf-8',
    env,
    timeout: 20000,
  });
  assert.notEqual(bad.status, 0);
});
