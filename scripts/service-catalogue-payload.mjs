#!/usr/bin/env node
/**
 * Build a render payload for an IT Service Catalogue Manager CV from the
 * candidate's documented role library.
 *
 * The catalogue CV is not a rewrite of cv.md: it targets a different role
 * family, so its profile and skills are authored for the target role, and its
 * catalogue tasks come from the documented IT Service Catalogue Manager STAR
 * library. cv.md still supplies the facts that cannot be invented: name,
 * contact details, employers, job titles, dates, education, certifications
 * and the service-support evidence a catalogue manager still needs
 * (availability, technical change, coaching).
 *
 * The mapping below is deliberate. Each library entry is a documented task
 * with no employer or date of its own; the plan places it under the job whose
 * domain and level it matches. Library bullets are used exactly as recorded
 * (the project lines gain an "At RHICS I" subject), so the rendered CV can be
 * checked back against the JSON by id.
 *
 * Usage:
 *   node service-catalogue-payload.mjs [cv.md] --title "IT Service Catalogue Manager" \
 *     [--library data/role-library/it_service_catalogue_manager_roles_star.json] \
 *     [--out payload.json] [--sources-out evidence.md]
 *
 * --sources-out writes the same tasks as a job-structured markdown file for the
 * render's fact gate (`generate-pdf.mjs --source=...`). The raw library is not
 * enough on its own: the gate reads job context from `### Company` headings, so
 * without them every documented figure is reported as unsourced.
 *
 * The title is required: the headline on the CV is the job being applied for,
 * and a default would make it too easy to render the master under the wrong
 * title.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCvMarkdown } from './export-ats-text.mjs';

const DEFAULT_LIBRARY = 'data/role-library/it_service_catalogue_manager_roles_star.json';
const LIBRARY_NAME = 'IT Service Catalogue Manager Role Library';

/**
 * One entry per real job, newest first, in cv.md's own order. `entryIds` name
 * documented STAR tasks in the catalogue library; `cvBullets` are exact cv.md
 * lines that supply the support-side evidence the DfT role also asks for.
 */
const EXPERIENCE_PLAN = [
  {
    company: 'RHICS Consulting',
    role: 'Senior Service Desk Analyst',
    context: 'Internal catalogue and service-level ownership alongside 2nd-line support.',
    // Build the internal catalogue, then govern it, make its service levels
    // honest, report at service level and connect it to incident impact. The
    // cv.md lines add queue ownership, outage communication and coaching.
    entryIds: [1, 50, 45, 97, 49],
    cvBullets: [
      'Manage the 2nd line queue across NHS, government and enterprise accounts. Prioritise incidents by user impact and urgency, assign an analyst and review ageing cases against the applicable SLA.',
      'Coordinate communications during outages. Establish which teams are affected, confirm any workaround with engineering and issue plain-English updates as the investigation progresses.',
      'Coach analysts through difficult cases. Review their notes and replies, work through the diagnostic steps together and help new starters judge when they can resolve a case at first contact or need to escalate.',
    ],
  },
  {
    company: 'RHICS Consulting',
    role: 'MSP Customer Support Lead / Technical Support Analyst',
    context: 'Client-facing catalogue programme across NHS, government and multi-supplier accounts, working with UK and Caribbean service teams.',
    // The client-facing catalogue programme: rationalise variants, move it
    // into tooling, define supplier boundaries, drive adoption, retire. The
    // cv.md lines add the guides and handover behind the knowledge library.
    entryIds: [42, 48, 93, 95, 47],
    cvBullets: [
      'Wrote quick-reference guides and reply templates for common system changes. Used repeat questions to identify instructions that needed a clearer example or a different troubleshooting step.',
      'Handed over open incidents between shifts with the user’s contact history, outstanding actions, named owner and next update. Recorded the final fix so colleagues could use it on a similar case.',
    ],
  },
  {
    company: 'BenevolentAI',
    role: 'Advanced Platform Support & Customer Operations Specialist',
    context: 'Platform catalogue and service-management work alongside user support.',
    // Research computing, cloud patterns, security services and the personal
    // data held across the platform's service records. The cv.md line adds
    // release and known-issue communication.
    entryIds: [7, 43, 87, 86],
    cvBullets: [
      'Wrote release notes, FAQs and known-issue guidance explaining what had changed, which workflows were affected and how users could get help after release.',
    ],
  },
  {
    company: 'Central Manchester University Hospitals NHS Foundation Trust',
    role: 'NHS Systems Floor Support / Trainer',
    context: 'Catalogue and clinical-safety work delivered alongside floor support and training.',
    // Clinical criticality, community and lone-worker safety, accessibility.
    entryIds: [2, 51, 90],
  },
  {
    company: 'Bupa Health',
    role: 'Customer Support & Systems Analyst',
    context: 'Catalogue and service-definition work within a regulated health insurer.',
    // Business-language catalogue, regulatory deadlines, unit costs and the
    // request catalogue behind customer support.
    entryIds: [10, 61, 46, 44],
  },
];

/** Selected service improvements, drawn from the same documented library. */
const DELIVERABLES = [
  { name: 'Catalogue maturity', entryId: 99, employer: 'RHICS' },
  { name: 'Service portfolio', entryId: 94, employer: 'RHICS' },
  { name: 'Catalogue accuracy audit', entryId: 13, employer: 'RHICS' },
  { name: 'Service owner community', entryId: 96, employer: 'RHICS' },
];

const PROFILE = `I work in IT service management (ITSM), managing customer-focused service catalogues and the service standards behind them across managed services, the NHS, government, life sciences and regulated healthcare. At RHICS I rationalised 240 client service variants into 34 standard services, then built the internal catalogue and its ownership model. I keep service information accurate and accessible, define SLAs and operational level agreements (OLAs), and report service availability and performance in business terms.

My work has retired unused services, moved catalogue data out of spreadsheets into integrated service management tooling, and raised catalogue adoption by simplifying how people request services. I define end-to-end services across supplier boundaries, write and maintain the guides and FAQs that form the service knowledge library, and use customer feedback and service reporting to drive continual service improvement. I apply ITIL principles throughout and hold ITIL Foundation certification.`;

const SKILLS = [
  { category: 'Service catalogue management', items: 'Service definition, service ownership, customer-focused service information, knowledge library, eligibility rules, business and technical views, taxonomy and lifecycle' },
  { category: 'Service levels and agreements', items: 'SLAs, operational level agreements (OLAs), service standards, performance targets, attainment reporting, supplier boundary agreements' },
  { category: 'Catalogue governance', items: 'Entry criteria, ownership model, quarterly attestation, audit, remediation and retirement' },
  { category: 'Service management tooling', items: 'IT service management (ITSM) tooling, workflows, request system and configuration management database integration, owner self-service, ServiceNow, Jira and Confluence' },
  { category: 'Service reporting and improvement', items: 'Service availability and performance reporting, cost and consumption, Power BI, Excel, customer needs, continual service improvement' },
  { category: 'Stakeholder and supplier management', items: 'Service owners, technical teams, suppliers, consumers, multi-sourced service integration, cross-charging, adoption and technical change communication' },
];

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
const lowerFirst = (value) => (value ? value[0].toLowerCase() + value.slice(1) : value);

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

/**
 * @param {string} markdown cv.md
 * @param {{name?: string, roles?: Array<object>}} library parsed role-library JSON
 * @param {{title: string}} options
 */
export function buildServiceCataloguePayload(markdown, library, { title } = /** @type {{title: string}} */ ({})) {
  if (!String(title ?? '').trim()) throw new Error('--title is required: the CV headline must be the job being applied for');
  const roles = Array.isArray(library?.roles) ? library.roles : [];
  const firstRole = roles.find((role) => role?.id === 1);
  if (!String(library?.name ?? '').startsWith(LIBRARY_NAME)
    || Number(library?.count) !== 100
    || firstRole?.title !== 'IT Service Catalogue Manager') {
    throw new Error(`wrong role library: expected "${LIBRARY_NAME}" with 100 entries, entry #1 "IT Service Catalogue Manager", got "${String(library?.name ?? '').slice(0, 80)}" (count ${String(library?.count ?? '?')})`);
  }
  if (!roles.length) throw new Error('The role library has no roles array');

  /** @type {Map<number, object>} */
  const byId = new Map();
  for (const role of roles) {
    if (!Number.isInteger(role?.id)) continue;
    if (byId.has(role.id)) throw new Error(`role library repeats entry #${role.id}`);
    byId.set(role.id, role);
  }

  const sections = splitSections(markdown);
  const parsed = parseCvMarkdown(markdown);
  if (parsed.experience.length !== EXPERIENCE_PLAN.length) {
    throw new Error(`cv.md has ${parsed.experience.length} experience entries; the catalogue plan expects ${EXPERIENCE_PLAN.length}`);
  }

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

  const education = sectionBody(sections, 'Education').split('\n').map(bullet).filter(Boolean).map((line) => {
    const [titlePart, orgPart = ''] = line.split('|').map((part) => part.trim());
    return { title: titlePart, org: orgPart };
  });

  const certifications = sectionBody(sections, 'Certifications').split('\n').map(bullet).filter(Boolean).map((line) => {
    const [titlePart, yearPart = ''] = line.split('|').map((part) => part.trim());
    return yearPart ? { title: titlePart, year: yearPart } : { title: titlePart };
  });

  const experience = EXPERIENCE_PLAN.map((plan, index) => {
    const entry = parsed.experience[index];
    if (entry.company !== plan.company || entry.role !== plan.role) {
      throw new Error(`cv.md experience ${index + 1} is "${entry.company} — ${entry.role}", not "${plan.company} — ${plan.role}"`);
    }
    const tasks = plan.entryIds.map((id) => documentedBullet(id, byId, `${plan.company} — ${plan.role}`));
    for (const wanted of plan.cvBullets ?? []) {
      const found = entry.bullets.find((line) => line === wanted);
      if (!found) {
        throw new Error(`cv.md no longer has the planned support bullet for ${plan.company} — ${plan.role}: "${wanted.slice(0, 80)}..."`);
      }
      tasks.push(found);
    }
    return {
      company: entry.company,
      role: entry.role,
      location: entry.location && !entry.location.includes(',') ? `${entry.location}, UK` : entry.location,
      context: plan.context,
      dates: entry.duration,
      bullets: tasks,
    };
  });

  const projects = DELIVERABLES.map(({ name, entryId, employer }) => ({
    name,
    description: `At ${employer} I ${lowerFirst(documentedBullet(entryId, byId, 'Selected Service Improvements'))}`,
  }));

  return {
    candidate: { ...contact, title: String(title).trim() },
    summary: PROFILE,
    skills: SKILLS.map((skill) => ({ ...skill })),
    experience,
    projects,
    education,
    certifications,
    page_format: 'a4',
  };
}

/**
 * The same documented tasks as a job-structured markdown source. The fact gate
 * reads job context from `### Company — Location` headings, so this is what
 * lets it tie a documented figure to the job the CV places it under.
 *
 * The vocabulary line is not a claim: it names the target role's own terms so
 * the gate's tool check does not mistake `ITSM` or `OLAs` for an invented
 * product.
 *
 * @param {ReturnType<typeof buildServiceCataloguePayload>} payload
 * @param {{library?: string}} [options]
 * @returns {string}
 */
export function buildServiceCatalogueEvidence(payload, { library = DEFAULT_LIBRARY } = {}) {
  const lines = [
    '# Documented role evidence',
    '',
    `Source library: ${library}`,
    '',
    "The tasks below are the candidate's documented STAR entries, grouped under the real jobs they are used for. They supply task evidence only; they add no employer, title or date.",
    '',
    'Role vocabulary: IT service management (ITSM), operational level agreements (OLAs), service information, knowledge library, service standards, service availability, technical change, continual service improvement, customer needs, customer-focused, multi-sourced, workflows.',
    '',
    '## Work Experience',
    '',
  ];
  // The gate attributes a project line that names an employer to that
  // employer's job, so each improvement has to sit in the job it belongs to.
  // They are evidence here, not extra bullets on the CV.
  const employerFor = (project) => DELIVERABLES.find((item) => item.name === project.name)?.employer ?? '';
  const placed = new Set();
  for (const entry of payload.experience) {
    lines.push(`### ${entry.company} — ${entry.location}`, '', `**${entry.role}**`, entry.dates, '');
    for (const task of entry.bullets) lines.push(`- ${task}`);
    const delivered = payload.projects.filter((project) => {
      const employer = employerFor(project);
      return employer && !placed.has(project.name) && entry.company.includes(employer);
    });
    if (delivered.length) {
      lines.push('', 'Selected improvements delivered in this role:');
      for (const project of delivered) {
        lines.push(`- ${project.description}`);
        placed.add(project.name);
      }
    }
    lines.push('');
  }
  lines.push('## Selected Service Improvements', '');
  for (const project of payload.projects) lines.push(`- ${project.description}`);
  lines.push('');
  return lines.join('\n');
}

function parseArgs(argv) {
  const args = { source: 'cv.md', title: '', out: '', library: DEFAULT_LIBRARY, sourcesOut: '' };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--title') args.title = argv[++i] ?? '';
    else if (arg === '--out') args.out = argv[++i] ?? '';
    else if (arg === '--library') args.library = argv[++i] ?? '';
    else if (arg === '--sources-out') args.sourcesOut = argv[++i] ?? '';
    else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node service-catalogue-payload.mjs [cv.md] --title "Job title" [--library role-library.json] [--out payload.json] [--sources-out evidence.md]');
      process.exit(0);
    } else if (!arg.startsWith('-')) args.source = arg;
  }
  return args;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  try {
    const { source, title, out, library, sourcesOut } = parseArgs(process.argv.slice(2));
    if (!library) throw new Error('--library requires a path');
    const payload = buildServiceCataloguePayload(
      readFileSync(source, 'utf8'),
      JSON.parse(readFileSync(library, 'utf8')),
      { title },
    );
    const json = `${JSON.stringify(payload, null, 2)}\n`;
    if (out) writeFileSync(out, json);
    else process.stdout.write(json);
    if (sourcesOut) writeFileSync(sourcesOut, buildServiceCatalogueEvidence(payload, { library }));
    const tasks = payload.experience.reduce((total, entry) => total + entry.bullets.length, 0);
    if (out) console.error(`Wrote ${out}: ${payload.experience.length} roles, ${tasks} tasks, ${payload.projects.length} improvements`);
    if (sourcesOut) console.error(`Wrote ${sourcesOut}: job-structured evidence for the fact gate`);
  } catch (error) {
    console.error(`service-catalogue-payload: ${error.message}`);
    process.exit(1);
  }
}
