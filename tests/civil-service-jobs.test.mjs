// tests/civil-service-jobs.test.mjs — Civil Service Jobs link decoding and pasted-advert structuring.
//
// CSJ serves adverts behind a human check, so the pipeline works from the link
// plus the page text the user copies. These cases pin the two pure pieces in
// lib/civil-service-jobs.mjs, the dedup key url-key.mjs (and its web mirror)
// gives CSJ links, and the csj-advert.mjs front door.
import { pass, fail } from './helpers.mjs';
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  isCsjUrl, decodeCsjSid, csjVacancyId, canonicalCsjUrl, parseCsjClosing,
  looksLikeCsjAdvert, parseCsjAdvert, structureCsjAdvert, CSJ_HEADER,
} from '../lib/civil-service-jobs.mjs';
import { normalizeUrl, canonicalJobKey } from '../url-key.mjs';
import { normalizeUrl as webNormalizeUrl } from '../web/src/lib/core/url-key.mjs';

const ok = (name, fn) => { try { fn(); pass(name); } catch (e) { fail(`${name} — ${e.message}`); } };

const sidFor = (query) => Buffer.from(query).toString('base64');
const SEARCH_LINK = `https://www.civilservicejobs.service.gov.uk/csr/index.cgi?SID=${sidFor(
  'pageclass=Jobs&ownertype=fair&usersearchcontext=223156820&searchsort=opening&searchpage=1&owner=5070000&pageaction=viewvacbyjoblist&joblist_view_vac=2023116&reqsig=1795967344-a5bc054ad9fbfe9d9451284793a25542fd865be3')}#section_link_about`;
const OTHER_SEARCH_LINK = `https://www.civilservicejobs.service.gov.uk/csr/index.cgi?SID=${sidFor(
  'pageclass=Jobs&usersearchcontext=999&searchpage=3&pageaction=viewvacbyjoblist&joblist_view_vac=2023116&reqsig=1799999999-00')}`;
const STABLE = 'https://www.civilservicejobs.service.gov.uk/csr/jobs.cgi?jcode=2023116';

const ADVERT = [
  'Skip to main content', '', 'Civil Service Jobs', '', 'Return to search results', '',
  'Digital Inclusion and Skills Analyst', '', 'Department for Science, Innovation & Technology', '',
  'Apply before 11:55 pm on Thursday 10th December 2026', '', 'Details', '',
  'Reference number', '', '490695', '', 'Salary', '', '£37,655 - £44,595', '',
  'National: £37,655 - £41,120 London: £40,850 - £44,595', '',
  'Job grade', '', 'Higher Executive Officer', '', 'Contract type', '', 'Permanent', '',
  'Type of role', '', 'Analytical EconomistSocial ResearchStatistics', '',
  'Working pattern', '', 'Flexible working, Full-time', '', 'Number of jobs available', '', '2', '',
  'Contents', '', 'Location', '', 'About the job', '', 'Benefits', '', 'Things you need to know', '',
  'Apply and further information', '', 'Location', '', 'Bristol, London, Manchester', '',
  'About the job', '', 'Job summary', '', 'We use technology for good.', '',
  'Job description', '', 'Lead monitoring and evaluation of TechFirst.', '',
  'Person specification', '', 'Essential Criteria', '', 'Experience of survey design.',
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
  assert.equal(csjVacancyId(SEARCH_LINK), '2023116');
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
  assert.notEqual(normalizeUrl(STABLE), normalizeUrl(STABLE.replace('2023116', '2023117')));
});
ok('web url-key mirror keys CSJ links the same as the core', () => {
  for (const u of [SEARCH_LINK, OTHER_SEARCH_LINK, STABLE]) assert.equal(webNormalizeUrl(u), normalizeUrl(u));
});

console.log('civil-service-jobs adverts');
ok('reads the "Apply before" line into a date and 24h time', () => {
  assert.deepEqual(parseCsjClosing('Apply before 11:55 pm on Thursday 10th December 2026'),
    { date: '2026-12-10', time: '23:55', raw: 'Apply before 11:55 pm on Thursday 10th December 2026' });
  assert.equal(parseCsjClosing('Apply before 12:00 am on Monday 1st June 2026').time, '00:00');
  assert.equal(parseCsjClosing('Apply soon'), null);
});
ok('detects a copied advert, not an ordinary JD that mentions a salary', () => {
  assert.equal(looksLikeCsjAdvert(ADVERT), true);
  assert.equal(looksLikeCsjAdvert('Salary\n\n£50k\n\nWe are hiring a data analyst.'), false);
});
ok('lifts title, department and Details fields', () => {
  const p = parseCsjAdvert(ADVERT);
  assert.equal(p.title, 'Digital Inclusion and Skills Analyst');
  assert.equal(p.department, 'Department for Science, Innovation & Technology');
  assert.equal(p.fields['Reference number'], '490695');
  assert.equal(p.fields.Salary, '£37,655 - £44,595');
  assert.equal(p.fields['Job grade'], 'Higher Executive Officer');
  assert.equal(p.fields['Type of role'], 'Analytical Economist, Social Research, Statistics');
  assert.equal(p.fields['Number of jobs available'], '2');
  assert.equal(p.location, 'Bristol, London, Manchester');
  assert.ok(p.sections.includes('Person specification'));
});
ok('structured text: ISO closing date header, chrome dropped, advert kept', () => {
  const { url, text } = structureCsjAdvert(ADVERT, SEARCH_LINK);
  assert.equal(url, STABLE);
  assert.match(text, /^Closing date: 2026-12-10 23:55 UK time/m);
  assert.doesNotMatch(text, /Skip to main content|Return to search results|^Contents$/m);
  assert.match(text, /Lead monitoring and evaluation of TechFirst\./);
  assert.match(text, /National: £37,655 - £41,120/);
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
  assert.match(out.text, /^Reference number: 490695$/m);
  assert.ok(out.text.includes(`Original link: ${SEARCH_LINK}`));
});
