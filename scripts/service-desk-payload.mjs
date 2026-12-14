#!/usr/bin/env node
/**
 * Build a render payload for the Service Desk CV template from cv.md.
 *
 * The service-desk master is a finished, documented CV: six roles, six skills
 * categories, service improvements, education and certifications. The AI path
 * is useful for a new vacancy, but when the master already carries the work,
 * re-typing it into JSON by hand is how the 011 payload drifted from cv.md.
 * This reads the master directly so the template and the source cannot
 * disagree.
 *
 * The role tasks come from the candidate's JOB ROLES service-desk library.
 * Each entry is a documented STAR task, and the plan below places it under the
 * real job where it belongs; cv.md supplies the vacancy-specific lines that
 * the library cannot know (Saha Talent support, the 2nd-line queue, the NHS
 * floor work). The library is validated before anything is written: a plan
 * that points at a missing entry fails loudly instead of rendering a CV with
 * a hole in it.
 *
 * Usage:
 *   node service-desk-payload.mjs [cv.md] --title "Senior Service Desk Analyst" \
 *     [--library "../JOB ROLES/service_desk_roles_star.json"] \
 *     [--out payload.json] [--sources-out evidence.md]
 *
 * --sources-out writes the same tasks as a job-structured Markdown file for
 * the render's fact gate (`generate-pdf.mjs --source=...`). The raw library is
 * not used as a source directly: the gate needs the company heading and dates
 * around each task to tie a documented figure to the job the CV places it
 * under.
 *
 * With no --out it prints the JSON. The title is deliberately required: the
 * headline on the CV is the job being applied for, and a default would make it
 * too easy to render the master under the wrong title.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCvMarkdown } from './export-ats-text.mjs';

const LIBRARY_NAME = 'Service Desk Role Library';

/** The live JOB ROLES folder is the source; the installed copy is a fallback
 * for a checkout that has not imported it. */
const DEFAULT_LIBRARY_CANDIDATES = [
  '../JOB ROLES/service_desk_roles_star.json',
  'data/role-library/service_desk_roles_star.json',
];

/** @returns {string} the first library that exists, or the preferred path */
export function defaultLibraryPath() {
  for (const candidate of DEFAULT_LIBRARY_CANDIDATES) {
    const file = resolve(candidate);
    if (existsSync(file)) return file;
  }
  return resolve(DEFAULT_LIBRARY_CANDIDATES[0]);
}

/**
 * One entry per real job, newest first, in cv.md's own order. `entryIds` name
 * documented STAR tasks in the service-desk library; `cvBullets` are exact
 * cv.md lines that carry the facts the library cannot (the vacancy's own
 * platform, accounts and reporting).
 */
const EXPERIENCE_PLAN = [
  {
    company: 'RHICS Consulting',
    role: 'Senior Service Desk Analyst',
    // Problem records, proportionate ITIL process and the coaching/quality
    // framework. The cv.md lines add the vacancy's Saha Talent support, the
    // 2nd-line queue, complaint ownership and service reporting.
    entryIds: [8, 100, 6],
    cvBullets: [
      'Support hiring teams on Saha Talent. Check the recruiter’s permissions, trace the blocked step on the employer dashboard and explain what needs to happen next so the application can progress.',
      'Manage the 2nd line queue across NHS, government and enterprise accounts. Prioritise incidents by user impact and urgency, assign an analyst and review ageing cases against the applicable SLA.',
      'Take ownership of complex complaints. Ask what the user was trying to do and what they have already tried, agree a time for the next update and follow the case through resolution or handover to a named specialist.',
      'Produce Excel and Power BI reports on service reliability and customer satisfaction. Compare time spent in the queue, repeat contacts and customer comments to show managers where to intervene and which problems need a longer-term fix.',
    ],
  },
  {
    company: 'RHICS Consulting',
    role: 'MSP Customer Support Lead / Technical Support Analyst',
    // Access provisioning, first-line resolution and shift handover. The
    // cv.md lines add the Microsoft 365 estate, account/MFA fixes and the
    // escalation path to infrastructure and security.
    entryIds: [12, 1, 5],
    cvBullets: [
      'Provided phone, email and chat support to NHS and government users with Microsoft 365, mailbox, endpoint and application issues. Recorded the task affected so the next analyst could see the impact.',
      'Resolved locked accounts, multi-factor authentication failures and mailbox permission errors. Worked with security colleagues on suspicious sign-ins and explained recovery steps to the affected user.',
      'Escalated technical defects to infrastructure, security or product teams with the checks already completed. Confirmed workarounds with the specialist and gave the user a practical way to keep working.',
    ],
  },
  {
    company: 'Capgemini',
    role: 'Business Analyst',
    // The master's five Capgemini lines, in the order the report recommends.
    // This is a service-desk CV, so the service-desk exception keeps cv.md's
    // wording and figures rather than importing business-analysis metrics.
    entryIds: [],
    cvBullets: [
      'Analysed system logs, service performance metrics and user analytics to identify digital service improvements and inform delivery decisions.',
      'Produced regular project reporting and performance updates for senior management, giving visibility of milestones, risks and compliance requirements.',
      'Designed user acceptance testing (UAT) scenarios to verify data accuracy and completeness against requirements, and coordinated testing before release.',
      'Gathered business and data requirements through interviews and workshops, and wrote Jira user stories, data specifications and acceptance criteria with product owners and delivery teams.',
      'Defined business processes and requirements with senior managers on technology programmes in financial services and infrastructure.',
    ],
  },
  {
    company: 'BenevolentAI',
    role: 'Advanced Platform Support & Customer Operations Specialist',
    // Research computing support for the AWS-hosted research platform. The
    // cv.md lines add the 200+ user estate, fault reproduction, release notes
    // and data-quality follow-up.
    entryIds: [26],
    cvBullets: [
      'Supported 200+ scientific and operational users of an AWS-hosted research platform. Helped new starters access the right workspace and guided scientists through research and reporting workflows.',
      'Reproduced reported faults and sent engineering the user role, screenshots, expected and actual behaviour, and steps to repeat the issue. Included the operational impact so the team could judge severity.',
      'Investigated failed logins, incorrect workspace permissions, slow responses and failed report exports. When a user had a stakeholder meeting approaching, agreed a next step and a time to report back.',
      'Wrote release notes, FAQs and known-issue guidance explaining what had changed, which workflows were affected and how users could get help after release.',
      'Raised recurring research workflow problems with Product and Engineering. Turned user feedback into Jira stories and acceptance checks, then tested the affected steps with the delivery team.',
      'Kept users involved while engineers investigated data-quality queries. Checked their original question against the corrected output and explained how to interpret the result before closing the case.',
    ],
  },
  {
    company: 'Central Manchester University Hospitals NHS Foundation Trust',
    role: 'NHS Systems Floor Support / Trainer',
    // Clinical priority handling and accessibility support. The cv.md lines
    // add ward/outpatient floor support and the training distinction at go-live.
    entryIds: [15, 14],
    cvBullets: [
      'Provided floor support during the rollout of patient administration and electronic patient record systems. Answered questions on wards and in outpatient clinics, in person, by phone and by email.',
      'Guided clinical and administrative staff through bookings, consultant transfers and record updates. Worked through the live task at the user’s pace so they could complete the next one independently.',
      'Prioritised faults delaying care when patients were waiting. Established which appointment or record was affected and gave staff a clear next step while the issue was being investigated.',
      'Distinguished training questions from configuration faults at go-live. Logged the affected workflow and its impact, then escalated to the implementation team with enough detail to investigate.',
      'Collected recurring questions from ward and clinic staff. Updated quick-reference guidance and passed the common issues to training leads for use in later sessions.',
    ],
  },
  {
    company: 'Bupa Health',
    role: 'Customer Support & Systems Analyst',
    // Claims-workaround analysis and regulated record-keeping. The cv.md lines
    // add customer-record discrepancies and portal defect follow-up.
    entryIds: [23, 22],
    cvBullets: [
      'Investigated discrepancies between customer records and service updates. Traced which team owned the correction and followed up so frontline staff could give the customer an accurate answer.',
      'Tracked portal and service defects with technical colleagues. Recorded the symptoms and customer impact, then gave service teams the agreed workaround or corrected process.',
    ],
  },
];

const PROJECT_LABELS = new Map([
  ['investigated a disputed report', 'Disputed report review'],
  ['brought actions from client calls', 'Client action tracker'],
  ['captured where researchers encountered', 'Compound review edge cases'],
  ['turned frequent post-launch questions', 'Task-based FAQs'],
]);

/** @param {string} markdown @returns {Map<string, string[]>} */
function splitSections(markdown) {
  const sections = new Map();
  let current = null;
  for (const line of String(markdown ?? '').replace(/\r\n/g, '\n').split('\n')) {
    const h2 = line.match(/^##\s+(.+?)\s*$/);
    if (h2) {
      current = h2[1].trim();
      sections.set(current, []);
      continue;
    }
    if (current) sections.get(current).push(line);
  }
  return sections;
}

/** @param {string[]} lines @param {string} heading */
function sectionBody(lines, heading) {
  return (lines.get(heading) ?? []).join('\n').trim();
}

/** @param {string} line */
const bullet = (line) => line.replace(/^\s*[-*•]\s+/, '').trim();

/** @param {string} value */
const capitalise = (value) => value ? value[0].toUpperCase() + value.slice(1) : value;

/** @param {string} description */
function projectLabel(description) {
  const body = description.replace(/^At\s+[^,]+,\s*/i, '');
  const key = body.toLowerCase();
  for (const [prefix, label] of PROJECT_LABELS) if (key.startsWith(prefix)) return label;
  const clause = body.split(/[.;]/)[0].replace(/^(?:the|a|an)\s+/i, '');
  return capitalise(clause.split(/\s+/).slice(0, 5).join(' ').replace(/[,:;]$/, ''));
}

/** @param {string} value */
const companyKey = (value) => String(value ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * Resolve one documented task by id, refusing a library that no longer holds
 * it. A missing entry is a plan that has drifted from the source, not a gap to
 * paper over.
 *
 * @param {number} id
 * @param {Map<number, object>} byId
 * @param {string} where
 * @returns {string}
 */
function documentedBullet(id, byId, where) {
  const entry = byId.get(id);
  if (!entry) throw new Error(`role library has no entry #${id} for ${where}`);
  const line = String(entry.bullet ?? '').trim();
  if (!line) throw new Error(`role library entry #${id} for ${where} has no bullet`);
  return line;
}

/** The library name a plan key must match. */
/**
 * Validate the library's identity before any of its entries are used. The
 * catalogue script does the same: a CV tailored from the wrong library is
 * worse than a failed build.
 *
 * @param {{name?: unknown, roles?: unknown}} library
 */
function validateLibrary(library) {
  if (!String(library?.name ?? '').includes(LIBRARY_NAME)) {
    throw new Error(`wrong role library: expected a name containing "${LIBRARY_NAME}", got "${String(library?.name ?? '').slice(0, 80)}"`);
  }
  if (!Array.isArray(library.roles) || !library.roles.length) {
    throw new Error('The role library has no roles array');
  }
  if (!library.roles.some((role) => role?.id === 1)) {
    throw new Error('The role library has no entry #1');
  }
}

/**
 * Index the library's tasks by id, refusing a file that repeats one.
 *
 * @param {{name?: unknown, roles?: unknown}} library
 * @returns {Map<number, object>}
 */
function indexLibrary(library) {
  validateLibrary(library);
  const byId = new Map();
  for (const role of library.roles) {
    if (!Number.isInteger(role?.id)) continue;
    if (byId.has(role.id)) throw new Error(`role library repeats entry #${role.id}`);
    byId.set(role.id, role);
  }
  return byId;
}

/**
 * Replace each planned job's bullets with its documented library tasks plus
 * the planned cv.md lines. Exported so the plan can be exercised without
 * reading the live JOB ROLES folder from a test.
 *
 * @param {ReturnType<typeof buildServiceDeskPayload>} payload
 * @param {{name?: unknown, roles?: unknown}} library
 * @param {{plan?: typeof EXPERIENCE_PLAN}} [options]
 */
export function applyDocumentedTasks(payload, library, { plan = EXPERIENCE_PLAN } = {}) {
  const byId = indexLibrary(library);
  for (const planned of plan) {
    const where = `${planned.company} — ${planned.role}`;
    const entry = payload.experience.find((candidate) => companyKey(candidate.company) === companyKey(planned.company)
      && candidate.role === planned.role);
    if (!entry) throw new Error(`cv.md has no experience entry for ${where}`);
    const tasks = planned.entryIds.map((id) => documentedBullet(id, byId, where));
    for (const wanted of planned.cvBullets ?? []) {
      const found = entry.bullets.find((line) => line === wanted);
      if (!found) {
        throw new Error(`cv.md no longer has the planned task for ${where}: "${wanted.slice(0, 80)}..."`);
      }
      tasks.push(found);
    }
    entry.bullets = tasks;
  }
  return payload;
}

/**
 * The same documented tasks as a job-structured markdown source. The fact
 * gate reads job context from `### Company — Location` headings, so this is
 * what lets it tie a documented figure to the job the CV places it under.
 *
 * @param {ReturnType<typeof buildServiceDeskPayload>} payload
 * @param {{library?: string}} [options]
 * @returns {string}
 */
export function buildServiceDeskEvidence(payload, { library = defaultLibraryPath() } = {}) {
  const lines = [
    '# Documented role evidence',
    '',
    `Source library: ${library}`,
    '',
    "The tasks below are the candidate's documented STAR entries, grouped under the real jobs they are used for. They supply task evidence only; they add no employer, title or date.",
    '',
    '## Work Experience',
    '',
  ];
  for (const entry of payload.experience) {
    lines.push(`### ${entry.company} — ${entry.location}`, '', `**${entry.role}**`, entry.dates, '');
    for (const task of entry.bullets) lines.push(`- ${task}`);
    lines.push('');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

/** @param {string} markdown @param {{title: string, library?: object}} options */
export function buildServiceDeskPayload(markdown, { title, library } = /** @type {{title: string, library?: object}} */ ({})) {
  if (!String(title ?? '').trim()) throw new Error('--title is required: the CV headline must be the job being applied for');
  const sections = splitSections(markdown);
  const parsed = parseCvMarkdown(markdown);

  const contact = { name: parsed.name || '', email: '', phone: '', location: '' };
  for (const line of String(markdown).split('\n')) {
    const match = line.match(/^\*\*(Name|Email|Phone|Location|LinkedIn)\*\*\s*:?\s*(.+)$/i);
    if (!match) continue;
    const key = match[1].toLowerCase();
    if (key === 'email') contact.email = match[2].trim();
    else if (key === 'phone') contact.phone = match[2].trim();
    else if (key === 'location') contact.location = match[2].trim();
    else if (key === 'name') contact.name = match[2].trim();
  }

  const skills = sectionBody(sections, 'Skills').split('\n').map(bullet).filter(Boolean).map((line) => {
    const grouped = line.match(/^\*\*(.+?)\*\*\s*\|\s*(.+)$/);
    return grouped
      ? { category: grouped[1].trim(), items: grouped[2].trim() }
      : { category: 'Skills', items: line };
  });

  const projects = sectionBody(sections, 'Selected Service Improvements').split('\n')
    .map(bullet).filter(Boolean)
    .map((description) => ({ name: projectLabel(description), description }));

  const education = sectionBody(sections, 'Education').split('\n').map(bullet).filter(Boolean).map((line) => {
    const [titlePart, orgPart = ''] = line.split('|').map((part) => part.trim());
    return { title: titlePart, org: orgPart };
  });

  const certifications = sectionBody(sections, 'Certifications').split('\n').map(bullet).filter(Boolean).map((line) => {
    const [titlePart, yearPart = ''] = line.split('|').map((part) => part.trim());
    return yearPart ? { title: titlePart, year: yearPart } : { title: titlePart };
  });

  const payload = {
    candidate: { ...contact, title: String(title).trim() },
    summary: sectionBody(sections, 'Professional Summary'),
    skills,
    experience: parsed.experience.map((entry) => ({
      company: entry.company,
      role: entry.role,
      location: entry.location && !entry.location.includes(',') ? `${entry.location}, UK` : entry.location,
      dates: entry.duration,
      bullets: entry.bullets,
    })),
    projects,
    education,
    certifications,
    page_format: 'a4',
  };
  return library ? applyDocumentedTasks(payload, library) : payload;
}

/** @param {string} file */
export function readServiceDeskLibrary(file) {
  const library = JSON.parse(readFileSync(file, 'utf8'));
  validateLibrary(library);
  return library;
}

function parseArgs(argv) {
  const args = { source: 'cv.md', title: '', out: '', library: '', sourcesOut: '' };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--title') args.title = argv[++i] ?? '';
    else if (arg.startsWith('--title=')) args.title = arg.slice('--title='.length);
    else if (arg === '--out') args.out = argv[++i] ?? '';
    else if (arg.startsWith('--out=')) args.out = arg.slice('--out='.length);
    else if (arg === '--library') args.library = argv[++i] ?? '';
    else if (arg.startsWith('--library=')) args.library = arg.slice('--library='.length);
    else if (arg === '--sources-out') args.sourcesOut = argv[++i] ?? '';
    else if (arg.startsWith('--sources-out=')) args.sourcesOut = arg.slice('--sources-out='.length);
    else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node service-desk-payload.mjs [cv.md] --title "Job title" [--library service-desk-library.json] [--out payload.json] [--sources-out evidence.md]');
      process.exit(0);
    } else if (!arg.startsWith('-')) args.source = arg;
  }
  return args;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  try {
    const { source, title, out, library, sourcesOut } = parseArgs(process.argv.slice(2));
    const serviceFile = library || defaultLibraryPath();
    if (!existsSync(serviceFile)) throw new Error(`service-desk role library not found: ${serviceFile}`);
    const payload = buildServiceDeskPayload(readFileSync(source, 'utf8'), {
      title,
      library: readServiceDeskLibrary(serviceFile),
    });
    const json = `${JSON.stringify(payload, null, 2)}\n`;
    if (out) writeFileSync(out, json);
    else process.stdout.write(json);
    if (sourcesOut) writeFileSync(sourcesOut, buildServiceDeskEvidence(payload, { library: serviceFile }));
    if (out) console.error(`Wrote ${out}: ${payload.experience.length} roles, ${payload.skills.length} skill groups, ${payload.projects.length} improvements`);
  } catch (error) {
    console.error(`service-desk-payload: ${error.message}`);
    process.exit(1);
  }
}
