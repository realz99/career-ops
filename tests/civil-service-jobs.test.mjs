// tests/civil-service-jobs.test.mjs — Civil Service Jobs link decoding and pasted-advert structuring.
//
// CSJ serves adverts behind a human check, so the pipeline works from the link
// plus the page text the user copies. These cases pin the two pure pieces in
// lib/civil-service-jobs.mjs, the dedup key url-key.mjs (and its web mirror)
// gives CSJ links, and the csj-advert.mjs front door.
import { pass, fail } from './helpers.mjs';
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  isCsjUrl, decodeCsjSid, csjVacancyId, canonicalCsjUrl, parseCsjClosing,
  looksLikeCsjAdvert, parseCsjAdvert, structureCsjAdvert, CSJ_HEADER,
} from '../lib/civil-service-jobs.mjs';
import { normalizeUrl, canonicalJobKey } from '../url-key.mjs';

const ok = (name, fn) => { try { fn(); pass(name); } catch (e) { fail(`${name} — ${e.message}`); } };

const sidFor = (query) => Buffer.from(query).toString('base64');
const SEARCH_LINK = `https://www.civilservicejobs.service.gov.uk/csr/index.cgi?SID=${sidFor(
  'pageclass=Jobs&ownertype=fair&usersearchcontext=111222333&searchsort=opening&searchpage=1&owner=4000000&pageaction=viewvacbyjoblist&joblist_view_vac=1234567&reqsig=1700000000-00')}#section_link_about`;
const OTHER_SEARCH_LINK = `https://www.civilservicejobs.service.gov.uk/csr/index.cgi?SID=${sidFor(
  'pageclass=Jobs&usersearchcontext=999&searchpage=3&pageaction=viewvacbyjoblist&joblist_view_vac=1234567&reqsig=1700000001-00')}`;
const STABLE = 'https://www.civilservicejobs.service.gov.uk/csr/jobs.cgi?jcode=1234567';

const ADVERT = [
  'Skip to main content', '', 'Civil Service Jobs', '', 'Return to search results', '',
  'Example Policy Analyst', '', 'Department of Examples & Samples', '',
  'Apply before 11:55 pm on Tuesday 10th December 2030', '', 'Details', '',
  'Reference number', '', '123456', '', 'Salary', '', '£30,000 - £40,000', '',
  'National: £30,000 - £35,000 Capital: £36,000 - £40,000', '',
  'Job grade', '', 'Example Grade', '', 'Contract type', '', 'Permanent', '',
  'Type of role', '', 'Type OneType TwoType Three', '',
  'Working pattern', '', 'Flexible working, Full-time', '', 'Number of jobs available', '', '2', '',
  'Contents', '', 'Location', '', 'About the job', '', 'Benefits', '', 'Things you need to know', '',
  'Apply and further information', '', 'Location', '', 'Anytown, Otherville', '',
  'About the job', '', 'Job summary', '', 'We run examples.', '',
  'Job description', '', 'Lead monitoring and evaluation of Example Programme.', '',
  'Person specification', '', 'Essential Criteria', '', 'Experience of examples.',
].join('\n');

console.log('civil-service-jobs links');
ok('recognises CSJ hosts only', () => {
  assert.equal(isCsjUrl(SEARCH_LINK), true);
  assert.equal(isCsjUrl('https://civilservicejobs.service.gov.uk/csr/jobs.cgi?jcode=1'), true);
  assert.equal(isCsjUrl('https://civilservicejobs.service.gov.uk.evil.example/csr'), false);
  assert.equal(isCsjUrl('not a url'), false);
});
ok('decodes the SID query, padded or not, URL-safe or not', () => {
  assert.equal(decodeCsjSid(sidFor('joblist_view_vac=42&x=1')).get('joblist_view_vac'), '42');
  assert.equal(decodeCsjSid(sidFor('joblist_view_vac=42&x=1').replace(/=+$/, '')).get('joblist_view_vac'), '42');
  assert.equal(decodeCsjSid('!!!'), null);
});
ok('a search-result link and a jcode link name the same vacancy', () => {
  assert.equal(csjVacancyId(SEARCH_LINK), '1234567');
  assert.equal(canonicalCsjUrl(SEARCH_LINK), STABLE);
  assert.equal(canonicalCsjUrl(STABLE), STABLE);
});
ok('a search page with no vacancy keeps its own link', () => {
  const search = `https://www.civilservicejobs.service.gov.uk/csr/index.cgi?SID=${sidFor('pageaction=searchbyquery&keyword=analyst')}`;
  assert.equal(canonicalCsjUrl(search), null);
  assert.notEqual(normalizeUrl(search), STABLE);
});
ok('dedup key: two searches for one advert are one posting, two adverts are two', () => {
  assert.equal(normalizeUrl(SEARCH_LINK), STABLE);
  assert.equal(normalizeUrl(SEARCH_LINK), normalizeUrl(OTHER_SEARCH_LINK));
  assert.equal(canonicalJobKey(SEARCH_LINK), canonicalJobKey(STABLE));
  assert.notEqual(normalizeUrl(STABLE), normalizeUrl(STABLE.replace('1234567', '1234568')));
});
// web/ is not part of every install of the core.
const webUrlKey = new URL('../web/src/lib/core/url-key.mjs', import.meta.url);
if (existsSync(webUrlKey)) {
  const { normalizeUrl: webNormalizeUrl } = await import('../web/src/lib/core/url-key.mjs');
  ok('web url-key mirror keys CSJ links the same as the core', () => {
    for (const u of [SEARCH_LINK, OTHER_SEARCH_LINK, STABLE]) assert.equal(webNormalizeUrl(u), normalizeUrl(u));
  });
}

console.log('civil-service-jobs adverts');
ok('reads the "Apply before" line into a date and 24h time', () => {
  assert.deepEqual(parseCsjClosing('Apply before 11:55 pm on Tuesday 10th December 2030'),
    { date: '2030-12-10', time: '23:55', raw: 'Apply before 11:55 pm on Tuesday 10th December 2030' });
  assert.equal(parseCsjClosing('Apply before 12:00 am on Monday 1st June 2026').time, '00:00');
  assert.equal(parseCsjClosing('Apply soon'), null);
});
ok('detects a copied advert, not an ordinary JD that mentions a salary', () => {
  assert.equal(looksLikeCsjAdvert(ADVERT), true);
  assert.equal(looksLikeCsjAdvert('Salary\n\n£50k\n\nWe are hiring a data analyst.'), false);
});
ok('lifts title, department and Details fields', () => {
  const p = parseCsjAdvert(ADVERT);
  assert.equal(p.title, 'Example Policy Analyst');
  assert.equal(p.department, 'Department of Examples & Samples');
  assert.equal(p.fields['Reference number'], '123456');
  assert.equal(p.fields.Salary, '£30,000 - £40,000');
  assert.equal(p.fields['Job grade'], 'Example Grade');
  assert.equal(p.fields['Type of role'], 'Type One, Type Two, Type Three');
  assert.equal(p.fields['Number of jobs available'], '2');
  assert.equal(p.location, 'Anytown, Otherville');
  assert.ok(p.sections.includes('Person specification'));
});
ok('structured text: ISO closing date header, chrome dropped, advert kept', () => {
  const { url, text } = structureCsjAdvert(ADVERT, SEARCH_LINK);
  assert.equal(url, STABLE);
  assert.match(text, /^Closing date: 2030-12-10 23:55 UK time/m);
  assert.doesNotMatch(text, /Skip to main content|Return to search results|^Contents$/m);
  assert.match(text, /Lead monitoring and evaluation of Example Programme\./);
  assert.match(text, /National: £30,000 - £35,000/);
});
ok('keeps the pasted link next to the stable one, and only when they differ', () => {
  const { text } = structureCsjAdvert(ADVERT, SEARCH_LINK);
  assert.ok(text.includes(`\nURL: ${STABLE}\nOriginal link: ${SEARCH_LINK}\n`));
  assert.doesNotMatch(structureCsjAdvert(ADVERT, STABLE).text, /Original link:/);
  assert.doesNotMatch(structureCsjAdvert(ADVERT).text, /Original link:/);
});
ok('structuring twice changes nothing', () => {
  const once = structureCsjAdvert(ADVERT, SEARCH_LINK).text;
  assert.ok(once.startsWith(CSJ_HEADER));
  assert.equal(structureCsjAdvert(once, SEARCH_LINK).text, once);
});

console.log('csj-advert.mjs');
const script = fileURLToPath(new URL('../csj-advert.mjs', import.meta.url));
ok('prints the stable link for a search-result link', () => {
  assert.equal(execFileSync(process.execPath, [script, '--url', SEARCH_LINK], { encoding: 'utf8' }).trim(), STABLE);
});
ok('--json passes a non-CSJ posting through unchanged', () => {
  const out = JSON.parse(execFileSync(process.execPath, [script, '--url', 'https://jobs.lever.co/acme/1', '--text-file', '-', '--json'], { input: 'A plain JD.', encoding: 'utf8' }));
  assert.deepEqual(out, { csj: false, url: 'https://jobs.lever.co/acme/1', text: 'A plain JD.' });
});
ok('--json structures a pasted CSJ advert', () => {
  const out = JSON.parse(execFileSync(process.execPath, [script, '--url', SEARCH_LINK, '--text-file', '-', '--json'], { input: ADVERT, encoding: 'utf8' }));
  assert.equal(out.csj, true);
  assert.equal(out.url, STABLE);
  assert.match(out.text, /^Reference number: 123456$/m);
  assert.ok(out.text.includes(`Original link: ${SEARCH_LINK}`));
});
