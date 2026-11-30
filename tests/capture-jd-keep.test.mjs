// A posting is kept without a pipeline row (the web's evaluate run), once.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { captureJd } from '../capture-jd.mjs';

const URL_A = 'https://jobs.example.invalid/role/1';
const CSJ = 'https://www.civilservicejobs.service.gov.uk/csr/jobs.cgi?jcode=2023116';
const CSJ_SEARCH = `https://www.civilservicejobs.service.gov.uk/csr/index.cgi?SID=${Buffer.from('joblist_view_vac=2023116&x=1').toString('base64')}`;
const ADVERT = 'Analyst\n\nSome Department\n\nApply before 11:55 pm on Thursday 10th December 2026\n\nReference number\n\n1\n\nSalary\n\n2\n\nJob grade\n\nHEO\n\nJob summary\n\nWork.';

function scratch(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'capture-keep-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, jds: () => (existsSync(path.join(root, 'jds')) ? readdirSync(path.join(root, 'jds')).sort() : []), pipeline: path.join(root, 'data', 'pipeline.md') };
}
const find = (root, url) => spawnSync(process.execPath, [fileURLToPath(new URL('../capture-jd.mjs', import.meta.url)), '--find', url, '--browser-text'], { env: { ...process.env, CAREER_OPS_ROOT: root, CAREER_OPS_DATA_DIR: root }, encoding: 'utf8' }).stdout.trim();

test('link and text are kept with no pipeline row', async (t) => {
  const s = scratch(t);
  const out = await captureJd({ url: URL_A, text: 'Do $(things)\n---\nverbatim', dataRoot: s.root, pipelineRow: false });
  assert.equal(out.ok, true);
  assert.equal(existsSync(s.pipeline), false);
  const body = readFileSync(out.capture, 'utf8');
  assert.ok(body.includes(`- **URL:** ${URL_A}\n`));
  assert.ok(body.endsWith('Do $(things)\n---\nverbatim\n'));
  assert.equal(find(s.root, URL_A), 'Do $(things)\n---\nverbatim');
});

test('the same posting is kept once, also under a tracking variant and on another day', async (t) => {
  const s = scratch(t);
  const first = await captureJd({ url: URL_A, text: 'one', dataRoot: s.root, pipelineRow: false, date: '2026-11-01' });
  for (const url of [URL_A, `${URL_A}?utm_source=x`]) {
    const again = await captureJd({ url, text: 'two', dataRoot: s.root, pipelineRow: false, date: '2026-11-02' });
    assert.equal(again.duplicate, true);
    assert.equal(again.capture, first.capture);
  }
  assert.equal(s.jds().length, 1);
  assert.match(readFileSync(first.capture, 'utf8'), /\none\n$/);
});

test('Save to Pipeline after an evaluation adds the row and no second capture', async (t) => {
  const s = scratch(t);
  await captureJd({ url: URL_A, text: 'one', dataRoot: s.root, pipelineRow: false, date: '2026-11-01' });
  const row = await captureJd({ url: URL_A, text: 'one', dataRoot: s.root, addMissingText: true });
  assert.equal(row.appended, true);
  assert.ok(row.capture);
  assert.equal(s.jds().length, 1);
});

test('a link-only row gains its text later, without a second row', async (t) => {
  const s = scratch(t);
  await captureJd({ url: URL_A, dataRoot: s.root });
  assert.match(readFileSync(s.pipeline, 'utf8'), /note: url only/);
  assert.equal((await captureJd({ url: URL_A, dataRoot: s.root })).duplicate, true);
  await captureJd({ url: URL_A, text: 'one', dataRoot: s.root, pipelineRow: false });
  assert.equal(s.jds().length, 1);
  assert.equal(readFileSync(s.pipeline, 'utf8').split(URL_A).length, 2);
});

test('fetched text is kept but never reused as the posting; a pasted text is added beside it', async (t) => {
  for (const addMissingText of [false, true]) {
    const s = scratch(t);
    if (addMissingText) await captureJd({ url: URL_A, dataRoot: s.root });
    await captureJd({ url: URL_A, text: 'fetched', dataRoot: s.root, pipelineRow: false, fetched: true });
    await captureJd({ url: URL_A, text: 'fetched again', dataRoot: s.root, pipelineRow: false, fetched: true });
    assert.equal(s.jds().length, 1);
    assert.equal(find(s.root, URL_A), '');
    const pasted = await captureJd({ url: URL_A, text: 'pasted', dataRoot: s.root, ...(addMissingText ? { addMissingText } : { pipelineRow: false }) });
    assert.ok(pasted.capture);
    const all = s.jds().map((n) => readFileSync(path.join(s.root, 'jds', n), 'utf8'));
    assert.equal(all.length, 2);
    assert.ok(all.some((b) => b.endsWith('\nfetched\n')) && all.some((b) => b.endsWith('\npasted\n')));
  }
});

test('text with no link is kept once; nothing at all is refused; a row still needs a link', async (t) => {
  const s = scratch(t);
  for (let i = 0; i < 2; i++) assert.equal((await captureJd({ text: 'only text', dataRoot: s.root, pipelineRow: false })).ok, true);
  assert.equal(s.jds().length, 1);
  assert.match(readFileSync(path.join(s.root, 'jds', s.jds()[0]), 'utf8'), /\*\*URL:\*\* —/);
  assert.equal((await captureJd({ dataRoot: s.root, pipelineRow: false })).ok, false);
  assert.equal((await captureJd({ text: 'x', dataRoot: s.root })).ok, false);
  assert.equal((await captureJd({ url: 'file:///etc', text: 'x', dataRoot: s.root, pipelineRow: false })).ok, false);
});

test('a CSJ search link is filed under the stable link and kept in the text', async (t) => {
  const s = scratch(t);
  const a = await captureJd({ url: CSJ_SEARCH, text: ADVERT, dataRoot: s.root, pipelineRow: false });
  assert.equal(a.url, CSJ);
  assert.ok(readFileSync(a.capture, 'utf8').includes(`Original link: ${CSJ_SEARCH}`));
  assert.equal((await captureJd({ url: CSJ, text: ADVERT, dataRoot: s.root, pipelineRow: false })).duplicate, true);
  assert.equal(s.jds().length, 1);
});
