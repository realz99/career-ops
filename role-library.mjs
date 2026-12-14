#!/usr/bin/env node
/**
 * role-library.mjs — inspect, import and match the candidate's role library.
 *
 * The library is reference material: STAR descriptions of business-analysis
 * work, tagged by domain, level and skill, with no employer or date. This CLI
 * exists to make that material usable while polishing a CV for one vacancy
 * without ever turning it into a claim about the candidate's history:
 *
 *   - `--match` ranks entries against a report's keywords (or a JD's) and, for
 *     each keyword the CV does not cover, shows entries that illustrate it.
 *     That is the honest answer to "fill the missing keywords": the candidate
 *     decides whether the work is theirs, then phrases it in their own words.
 *   - `--check` validates every installed library, so a bad export is caught
 *     here rather than as a missing bullet in the Studio.
 *   - `--import` installs a library file into the data root, stamps it with
 *     provenance, and refuses one that fails validation.
 *
 * Nothing here writes cv.md, article-digest.md or a report. The library has no
 * evidence in it and cannot supply any.
 *
 * Usage:
 *   node role-library.mjs --import <file> [--as <name>] [--dry-run]
 *   node role-library.mjs --import-dir <dir> [--dry-run]
 *   node role-library.mjs --check
 *   node role-library.mjs --list [--domain Banking] [--level Senior]
 *   node role-library.mjs --match <report|jd-file> [--top 5] [--missing "a,b"]
 *   node role-library.mjs --match <report> --json
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { isMainModule } from './lib/is-main-module.mjs';
import { getCareerOpsRoot, resolveUserPath } from './path-resolver.mjs';
import { flagValue, safeIntFlag, validateFlags } from './lib/cli-flags.mjs';
import { localToday } from './lib/local-today.mjs';
import {
  CANDIDATE_TASKS_FILE,
  coverageIdeas,
  formatRoleMatch,
  loadLibraryDirectory,
  normalizeLibrary,
  rankRoles,
  SENIORITY_LEVELS,
  skillsInText,
} from './lib/role-library.mjs';
import { analyzeCoverage, extractKeywords, keywordsFromJdText } from './keyword-match.mjs';
import { collapseMarkdownLinks } from './verify-cv-facts.mjs';

const USAGE = `Usage: node role-library.mjs <action> [options]

Actions (exactly one):
  --import <file>       Validate a role-library JSON file and install it in
                        data/role-library/ under the data root.
  --import-dir <dir>    Validate every *.json in a directory and install each
                        under its own file name (e.g. a JOB ROLES folder).
                        Nothing is written unless every file validates.
  --check               Validate every installed library and print its shape.
  --list                List installed entries (id, title, level, domain).
  --match <file>        Rank entries against a report's keywords, or a JD file.
                        With cv.md present, also maps each keyword the CV does
                        not cover to entries that illustrate it.

Options:
  --as <name>           File name to install under (default: the source name).
  --dry-run             With --import: validate and report, write nothing.
  --top <n>             Matches to print (default 5).
  --domain <name>       Only entries in this domain.
  --level <level>       Only this seniority: ${SENIORITY_LEVELS.join(', ')}.
  --missing <a,b>       Treat these as the uncovered keywords (skips cv.md).
  --json                Machine-readable output.
  --help, -h            Show this help.

Reference wording only: library entries are not a record of the candidate's
work. Adapt a phrase only where it describes something they actually did.`;

const KNOWN_FLAGS = [
  '--import', '--import-dir', '--check', '--list', '--match',
  '--as', '--dry-run', '--top', '--domain', '--level', '--missing', '--json',
  '--help', '-h',
];
const VALUE_FLAGS = ['--import', '--import-dir', '--match', '--as', '--top', '--domain', '--level', '--missing'];

const BANNER = [
  '⚠️  Reference wording only. These are generic role-library entries, not a',
  '    record of your work. Use a phrase only where it describes something you',
  '    actually did. Nothing here is written to cv.md or a report.',
].join('\n');

function libraryDir() {
  return join(getCareerOpsRoot(), 'data', 'role-library');
}

function die(message, code = 1) {
  console.error(message);
  process.exit(code);
}

/** A file name a shell, a URL and a path can all carry without escaping. */
function slugOf(value) {
  return String(value)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'role-library';
}

function readJson(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    die(`Could not read ${file}: ${error.message}`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    die(`${file} is not valid JSON: ${error.message}`);
  }
}

function describe(roles) {
  const byDomain = new Map();
  const byLevel = new Map();
  for (const role of roles) {
    byDomain.set(role.domain, (byDomain.get(role.domain) ?? 0) + 1);
    byLevel.set(role.seniority, (byLevel.get(role.seniority) ?? 0) + 1);
  }
  const domains = [...byDomain.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return {
    byDomain: domains,
    byLevel: SENIORITY_LEVELS.map((level) => [level, byLevel.get(level) ?? 0]).filter(([, count]) => count),
  };
}

function printShape(roles) {
  const { byDomain, byLevel } = describe(roles);
  console.log(`Levels:  ${byLevel.map(([level, count]) => `${level} ${count}`).join(' · ')}`);
  console.log(`Domains: ${byDomain.map(([domain, count]) => `${domain} ${count}`).join(' · ')}`);
}

function importLibrary({ file, as, dryRun }) {
  const source = resolveUserPath(file, getCareerOpsRoot());
  if (!existsSync(source)) die(`Role library not found: ${source}`);
  const raw = readJson(source);
  const imported = localToday();
  const { library, errors } = normalizeLibrary(raw, { source, imported });

  if (errors.length) {
    console.error(`Refusing to install ${source}: ${errors.length} problem(s) found.`);
    for (const problem of errors.slice(0, 20)) console.error(`  - ${problem}`);
    if (errors.length > 20) console.error(`  … and ${errors.length - 20} more.`);
    process.exit(1);
  }
  if (!library) die(`${source} does not contain a role library.`);

  // The source file may declare its own method and version; keep them, because
  // they describe how the entries were written, which this import does not know.
  const stored = {
    name: library.name,
    version: library.version || '1.0',
    method: library.method,
    count: library.count,
    imported,
    source,
    provenance: library.provenance,
    // The source's own warning belongs to the entries it describes; dropping it
    // would let the panel present illustrative SOC incidents as generic STAR
    // wording with nothing saying they are examples.
    notes: library.notes,
    roles: library.roles,
  };

  // `--as report.json` should not install `report.json.json`.
  const name = as ? slugOf(as.replace(/\.json$/i, '')) : slugOf(basename(source, '.json'));
  // The settings writer owns this filename. Importing over it would replace the
  // candidate's own tasks with a reference library, silently changing them from
  // `authored: candidate` to an import.
  if (`${name}.json` === CANDIDATE_TASKS_FILE) {
    die(`${CANDIDATE_TASKS_FILE} is written by Config → Role library; an import would overwrite the tasks you added there. Choose another --as name.`);
  }
  const out = join(libraryDir(), `${name}.json`);
  const body = JSON.stringify(stored, null, 2) + '\n';

  console.log(`${dryRun ? 'Would install' : 'Installing'} ${library.count} ${library.count === 1 ? 'entry' : 'entries'} as ${out}`);
  printShape(library.roles);
  if (dryRun) {
    console.log('\n--dry-run: nothing written.');
    return;
  }

  mkdirSync(libraryDir(), { recursive: true });
  const temp = `${out}.${process.pid}.tmp`;
  try {
    writeFileSync(temp, body);
    renameSync(temp, out);
  } catch (error) {
    rmSync(temp, { force: true });
    die(`Could not write ${out}: ${error.message}`);
  }
  console.log(`\nInstalled. Match it against a vacancy with:\n  node role-library.mjs --match reports/<report>.md`);
  console.log(`\n${BANNER}`);
}

/**
 * Install every *.json in a directory (a documented JOB ROLES folder, say).
 *
 * All-or-nothing on validation: the files are read, normalised and checked
 * first, and if any file fails, nothing is written. Importing six valid
 * libraries and leaving the seventh out would make the store look complete
 * while a whole role family was silently missing from retrieval.
 */
function importLibraryDirectory({ dir, dryRun }) {
  const sourceDir = resolveUserPath(dir, getCareerOpsRoot());
  if (!existsSync(sourceDir)) die(`Role-library directory not found: ${sourceDir}`);
  let files;
  try {
    files = readdirSync(sourceDir)
      .filter((name) => name.toLowerCase().endsWith('.json'))
      .sort();
  } catch (error) {
    die(`Could not read ${sourceDir}: ${error.message}`);
  }
  if (!files.length) die(`No .json files in ${sourceDir}`);

  const imported = localToday();
  const prepared = [];
  const problems = [];

  for (const file of files) {
    const source = join(sourceDir, file);
    const name = slugOf(basename(file, '.json'));
    if (`${name}.json` === CANDIDATE_TASKS_FILE) {
      problems.push(`${file}: ${CANDIDATE_TASKS_FILE} is written by Config → Role library; choose another file name.`);
      continue;
    }
    const raw = readJson(source);
    const { library, errors } = normalizeLibrary(raw, { source, imported });
    for (const problem of errors) problems.push(`${file}: ${problem}`);
    if (library) prepared.push({ library, name, source });
  }

  if (problems.length) {
    console.error(`Refusing to import ${sourceDir}: ${problems.length} problem(s) found. Nothing was written.`);
    for (const problem of problems.slice(0, 30)) console.error(`  - ${problem}`);
    if (problems.length > 30) console.error(`  … and ${problems.length - 30} more.`);
    process.exit(1);
  }

  for (const { library, name, source } of prepared) {
    const out = join(libraryDir(), `${name}.json`);
    const stored = {
      name: library.name,
      version: library.version || '1.0',
      method: library.method,
      count: library.count,
      imported,
      source,
      provenance: library.provenance,
      notes: library.notes,
      roles: library.roles,
    };
    console.log(`${dryRun ? 'Would install' : 'Installing'} ${library.count} ${library.count === 1 ? 'entry' : 'entries'} as ${out}`);
    if (dryRun) continue;
    mkdirSync(libraryDir(), { recursive: true });
    const temp = `${out}.${process.pid}.tmp`;
    try {
      writeFileSync(temp, JSON.stringify(stored, null, 2) + '\n');
      renameSync(temp, out);
    } catch (error) {
      rmSync(temp, { force: true });
      die(`Could not write ${out}: ${error.message}`);
    }
  }

  const total = prepared.reduce((sum, entry) => sum + entry.library.count, 0);
  console.log(`\n${dryRun ? 'Would install' : 'Installed'} ${prepared.length} ${prepared.length === 1 ? 'library' : 'libraries'} (${total} entries).`);
  console.log('\nPrefer this specific task wording in a CV with:\n  node role-retrieval.mjs --report reports/<report>.md');
  console.log(`\n${BANNER}`);
}

function checkLibrary() {
  const loaded = loadLibraryDirectory(libraryDir());
  if (!loaded.libraries.length && !loaded.errors.length) {
    die(`No role libraries installed. Add a JSON file to ${libraryDir()} or run --import <file>.`);
  }
  for (const entry of loaded.libraries) {
    const kind = entry.authored === 'candidate' ? 'your tasks' : 'reference';
    console.log(`${entry.file} · ${entry.name}${entry.version ? ` v${entry.version}` : ''} · ${entry.count} ${entry.count === 1 ? 'entry' : 'entries'} · ${kind}`);
    for (const note of entry.notes ?? []) console.log(`  ⚠ ${note}`);
  }
  if (loaded.roles.length) {
    console.log('');
    printShape(loaded.roles);
    console.log(`\n${loaded.roles.length} entries across ${loaded.libraries.length} ${loaded.libraries.length === 1 ? 'library' : 'libraries'}.`);
  }
  if (loaded.errors.length) {
    console.error(`\n${loaded.errors.length} problem(s):`);
    for (const problem of loaded.errors) console.error(`  - ${problem}`);
    process.exit(1);
  }
}

function listLibrary({ domain, level, json }) {
  const loaded = loadLibraryDirectory(libraryDir());
  if (loaded.errors.length) {
    for (const problem of loaded.errors) console.error(`  - ${problem}`);
    process.exit(1);
  }
  if (!loaded.roles.length) die(`No role libraries installed. Add a JSON file to ${libraryDir()}.`);
  const roles = rankRoles(loaded.roles, { domain, level }).map((match) => match.role);

  if (json) {
    console.log(JSON.stringify({
      libraries: loaded.libraries,
      domain: domain || null,
      level: level || null,
      count: roles.length,
      roles: roles.map((role) => ({
        id: role.id,
        title: role.title,
        seniority: role.seniority,
        domain: role.domain,
        bullet: role.bullet,
        skills: role.skills,
      })),
    }, null, 2));
    return;
  }

  console.log(`Role library · ${loaded.libraries.map((entry) => entry.name).join(', ')}`);
  if (domain) console.log(`Domain: ${domain}`);
  if (level) console.log(`Level: ${level}`);
  console.log('');
  for (const role of roles) {
    console.log(`#${String(role.id).padEnd(3)} ${role.seniority.padEnd(7)} ${role.domain.padEnd(20)} ${role.title}`);
    console.log(`     ${role.bullet}`);
  }
  console.log(`\n${roles.length} ${roles.length === 1 ? 'entry' : 'entries'}.`);
}

function mergeKeywords(primary, extra) {
  const seen = new Set();
  const out = [];
  for (const value of [...primary, ...extra]) {
    const key = String(value).toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(value);
  }
  return out.sort((a, b) => a.localeCompare(b));
}

/** Keywords and the CV's uncovered ones, from a report, a JD, or --missing. */
function vacancyContext({ matchFile, missingFlag, roles }) {
  const root = getCareerOpsRoot();
  let keywords = [];
  let source = '';
  let kind = '';

  if (matchFile) {
    const file = resolveUserPath(matchFile, root);
    if (!existsSync(file)) die(`Not found: ${file}`);
    const body = readFileSync(file, 'utf8');
    // A report has a `## Keywords extracted` block; anything else is treated as
    // JD text. That order matters: a report also contains the archived posting,
    // and scoring the whole report would drown the vacancy's own terms.
    keywords = extractKeywords(body);
    kind = 'report';
    if (!keywords.length) {
      keywords = keywordsFromJdText(body);
      kind = 'jd';
    }
    if (kind === 'jd') {
      // A plain BA advert loses almost every term through the tech vocabulary,
      // so the library's own tags supply the rest (see skillsInText).
      keywords = mergeKeywords(keywords, skillsInText(roles, body)).slice(0, 80);
    }
    if (!keywords.length) {
      die(`No keywords found in ${file}. Pass a report with a "## Keywords extracted" section, or a JD with recognisable skill terms.`);
    }
    source = file;
  }

  if (missingFlag !== undefined) {
    const missing = String(missingFlag).split(',').map((value) => value.trim()).filter(Boolean);
    // No coverage object: cv.md was not read, and the only honest figure is how
    // many keywords the caller declared missing.
    return { keywords, source, kind, missing, readCv: false, note: ` · ${missing.length} treated as missing (cv.md not read)` };
  }

  const cvPath = join(root, 'cv.md');
  if (!existsSync(cvPath)) {
    return { keywords, source, kind, missing: [], readCv: false, note: keywords.length ? ' · cv.md not found, no coverage check' : '' };
  }
  const coverage = analyzeCoverage(keywords, collapseMarkdownLinks(readFileSync(cvPath, 'utf8')));
  return {
    keywords,
    source,
    kind,
    missing: coverage.missing,
    readCv: true,
    note: ` · ${coverage.presentCount}/${coverage.total} covered by cv.md · ${coverage.missing.length} missing`,
  };
}

function matchLibrary({ matchFile, top, domain, level, missingFlag, json }) {
  const loaded = loadLibraryDirectory(libraryDir());
  if (loaded.errors.length) {
    for (const problem of loaded.errors) console.error(`  - ${problem}`);
    process.exit(1);
  }
  if (!loaded.roles.length) die(`No role libraries installed. Add a JSON file to ${libraryDir()}.`);

  const { keywords, source, kind, missing, readCv, note } = vacancyContext({ matchFile, missingFlag, roles: loaded.roles });
  const matches = rankRoles(loaded.roles, { keywords, domain, level, limit: top });
  const gaps = coverageIdeas(loaded.roles, missing, { limit: 2, domain, level });

  if (json) {
    console.log(JSON.stringify({
      libraries: loaded.libraries,
      source,
      kind,
      keywords,
      missing,
      matches: matches.map((match) => ({
        id: match.role.id,
        title: match.role.title,
        seniority: match.role.seniority,
        domain: match.role.domain,
        bullet: match.role.bullet,
        skills: match.role.skills,
        score: match.score,
        matched: match.matched,
        illustrates: match.matched.filter((keyword) => missing.includes(keyword)),
      })),
      gaps: gaps.map((gap) => ({
        keyword: gap.keyword,
        roles: gap.matches.map((match) => ({ id: match.role.id, title: match.role.title })),
      })),
    }, null, 2));
    return;
  }

  console.log(`Role library · ${loaded.libraries.map((entry) => entry.name).join(', ')} · ${loaded.roles.length} entries`);
  if (source) console.log(`${kind === 'report' ? 'Report' : 'JD'}: ${source}`);
  if (keywords.length) console.log(`Keywords: ${keywords.length}${note}`);
  console.log('');
  console.log(BANNER);
  console.log('');

  if (!matches.length) {
    // Do not suggest the flag that is already active: `--domain Banking` used
    // to answer "Try --domain", which reads as the tool ignoring its input.
    const scope = [domain && `domain ${domain}`, level && `level ${level}`].filter(Boolean).join(' and ');
    console.log(scope
      ? `No entry in this ${scope} matched those keywords. Remove the filter to look wider, or use a broader JD.`
      : 'No entry matched those keywords. Try a broader JD, or add entries for this domain.');
  } else {
    console.log('Matches');
    console.log('───────');
    matches.forEach((match, index) => {
      if (index) console.log('');
      console.log(formatRoleMatch(match, {
        covers: match.matched.filter((keyword) => missing.includes(keyword)),
      }));
    });
  }

  if (gaps.length) {
    console.log('\nGaps the library can illustrate');
    console.log('──────────────────────────────');
    for (const gap of gaps) {
      console.log(`- "${gap.keyword}" → ${gap.matches.map((match) => `#${match.role.id} ${match.role.title}`).join(', ')}`);
    }
    console.log('\nThe library shows what evidence for these looks like. It cannot say you have it.');
  }

  if (missing.length && !gaps.length) {
    const scope = [domain && `domain ${domain}`, level && `level ${level}`].filter(Boolean).join(' and ');
    const label = readCv ? 'Missing from cv.md' : 'Treated as missing';
    console.log(scope
      ? `\n${label}: ${missing.join(', ')}. No entry in this ${scope} illustrates them; remove the filter to look wider, or leave them out.`
      : `\n${label}: ${missing.join(', ')}. The library has no entry for them; leave them out or supply real evidence.`);
  }
}

if (isMainModule(import.meta.url)) {
  const args = process.argv.slice(2);
  validateFlags(args, KNOWN_FLAGS, USAGE, { valueFlags: VALUE_FLAGS, requireOperand: true });

  const importFile = flagValue(args, '--import');
  const importDir = flagValue(args, '--import-dir');
  const matchFile = flagValue(args, '--match');
  const actions = [
    importFile !== undefined,
    importDir !== undefined,
    args.includes('--check'),
    args.includes('--list'),
    matchFile !== undefined,
  ].filter(Boolean).length;
  if (actions !== 1) {
    console.error(USAGE);
    process.exit(1);
  }

  const domain = flagValue(args, '--domain') ?? '';
  const level = flagValue(args, '--level') ?? '';
  if (level && !SENIORITY_LEVELS.some((known) => known.toLowerCase() === level.toLowerCase())) {
    die(`Unknown --level "${level}". Use one of: ${SENIORITY_LEVELS.join(', ')}.`);
  }

  if (importDir !== undefined) {
    if (flagValue(args, '--as') !== undefined) {
      die('--as names one file, so it cannot be combined with --import-dir. Rename the source files instead.');
    }
    importLibraryDirectory({ dir: importDir, dryRun: args.includes('--dry-run') });
  } else if (importFile !== undefined) {
    importLibrary({ file: importFile, as: flagValue(args, '--as'), dryRun: args.includes('--dry-run') });
  } else if (args.includes('--check')) {
    checkLibrary();
  } else if (args.includes('--list')) {
    listLibrary({ domain, level, json: args.includes('--json') });
  } else {
    const top = safeIntFlag(flagValue(args, '--top'), 5) || 5;
    matchLibrary({
      matchFile,
      top,
      domain,
      level,
      missingFlag: flagValue(args, '--missing'),
      json: args.includes('--json'),
    });
  }
}
