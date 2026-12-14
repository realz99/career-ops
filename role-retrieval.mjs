#!/usr/bin/env node
/**
 * role-retrieval.mjs — rank the candidate's documented roles against a vacancy,
 * fast and offline (BM25).
 *
 * This is the retrieval half of CV tailoring. Instead of putting a whole role
 * library in front of the model, or asking the model what it thinks the
 * candidate has done, it returns the handful of documented entries whose title,
 * skills and STAR prose match this posting. `--write` emits the same block the
 * tailoring prompt receives.
 *
 * The library is reference material unless it is the candidate's own: entries
 * carry `provenance` and nothing here turns one into a claim. The caller decides
 * whether to use an entry, and the CV's fact gate still has the last word.
 *
 * Usage:
 *   node role-retrieval.mjs --report reports/011-acme-2026-12-07.md --limit 8
 *   node role-retrieval.mjs --jd jds/posting.md --title "Senior Service Desk Analyst"
 *   node role-retrieval.mjs --query "service desk itil incident management" --json
 *   node role-retrieval.mjs --dir "../JOB ROLES" --report reports/011-acme.md --write /tmp/roles.md
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isMainModule } from './lib/is-main-module.mjs';
import { getCareerOpsRoot, resolveUserPath } from './path-resolver.mjs';
import { flagValue, safeIntFlag, validateFlags } from './lib/cli-flags.mjs';
import { loadLibraryDirectory } from './lib/role-library.mjs';
import {
  buildRoleIndex,
  formatRoleBriefing,
  jobTitleFromReport,
  retrieveRoles,
  roleQuery,
} from './lib/role-retrieval.mjs';

const USAGE = `Usage: node role-retrieval.mjs <one of --report | --jd | --query> [options]

Rank the candidate's documented roles against a vacancy with BM25, offline.

Input (exactly one):
  --report <file>     An evaluation report. Its header supplies the job title;
                      the report's archived posting supplies the query text.
  --jd <file>         A job-description file. Pair it with --title.
  --query <text>      Free-text query (a title, keywords, or both).

Options:
  --title <text>      The vacancy's job title. Repeated three times in the query,
                      because a title match outranks a passing mention.
  --dir <path>        Library directory (default: <data root>/data/role-library).
                      Point it at a source folder such as "JOB ROLES" to read the
                      documented files without importing them first.
  --limit <n>         Entries to return (default 8).
  --write <file>      Write the prompt-ready briefing block to this file.
  --json              Machine-readable output.
  --help, -h          Show this help.

The entries are the candidate's documented STAR tasks, not evidence of an
employer or a date. Adapt wording; never invent a claim.`;

const KNOWN_FLAGS = ['--report', '--jd', '--query', '--title', '--dir', '--limit', '--write', '--json', '--help', '-h'];
const VALUE_FLAGS = ['--report', '--jd', '--query', '--title', '--dir', '--limit', '--write'];

/** @param {string} message @param {number} [code] */
function die(message, code = 1) {
  console.error(message);
  process.exit(code);
}

/** @param {string} file @param {string} what */
function readInput(file, what) {
  const path = resolveUserPath(file, getCareerOpsRoot());
  if (!existsSync(path)) die(`${what} not found: ${path}`);
  return { path, text: readFileSync(path, 'utf8') };
}

if (isMainModule(import.meta.url)) {
  const args = process.argv.slice(2);
  validateFlags(args, KNOWN_FLAGS, USAGE, { valueFlags: VALUE_FLAGS, requireOperand: true });

  const reportArg = flagValue(args, '--report');
  const jdArg = flagValue(args, '--jd');
  const queryArg = flagValue(args, '--query');
  const inputs = [reportArg !== undefined, jdArg !== undefined, queryArg !== undefined].filter(Boolean).length;
  if (inputs !== 1) {
    console.error(USAGE);
    process.exit(1);
  }

  const root = getCareerOpsRoot();
  const dir = resolveUserPath(flagValue(args, '--dir') ?? join(root, 'data', 'role-library'), root);
  if (!existsSync(dir)) {
    die(`Role library directory not found: ${dir}\nInstall one with: node role-library.mjs --import <file>`);
  }

  let title = flagValue(args, '--title') ?? '';
  let text = '';
  let source = '';
  if (reportArg !== undefined) {
    const input = readInput(reportArg, 'Report');
    text = input.text;
    source = input.path;
    title = title.trim() || jobTitleFromReport(text);
  } else if (jdArg !== undefined) {
    const input = readInput(jdArg, 'Job description');
    text = input.text;
    source = input.path;
  } else {
    text = queryArg ?? '';
  }

  const loaded = loadLibraryDirectory(dir);
  if (loaded.errors.length) {
    console.error(`Which library? ${dir} has problems:`);
    for (const problem of loaded.errors) console.error(`  - ${problem}`);
    process.exit(1);
  }
  if (!loaded.roles.length) {
    die(`No role libraries in ${dir}. Add a JSON file or run: node role-library.mjs --import-dir <dir>`);
  }

  const query = roleQuery({ title, text });
  const matches = retrieveRoles(buildRoleIndex(loaded.roles), query, {
    limit: safeIntFlag(flagValue(args, '--limit'), 8) || 8,
    focus: title,
  });
  const briefing = formatRoleBriefing(matches);

  let written = '';
  const writeArg = flagValue(args, '--write');
  if (writeArg !== undefined) {
    if (!briefing.text) die('Nothing to write: no entry matched this vacancy.');
    written = resolveUserPath(writeArg, root);
    mkdirSync(dirname(written), { recursive: true });
    writeFileSync(written, `${briefing.text}\n`);
  }

  if (args.includes('--json')) {
    console.log(JSON.stringify({
      dir,
      source,
      title,
      libraries: loaded.libraries.map((library) => ({ file: library.file, name: library.name, count: library.count })),
      entries: loaded.roles.length,
      matches: matches.map((match) => ({
        key: match.role.key ?? `${match.role.library ?? ''}#${match.role.id}`,
        id: match.role.id,
        title: match.role.title,
        seniority: match.role.seniority,
        domain: match.role.domain,
        library: match.role.library ?? '',
        score: Number(match.score.toFixed(3)),
        matched: match.matched,
        bullet: match.role.bullet,
        skills: match.role.skills,
      })),
      briefing: { included: briefing.included, omitted: briefing.omitted },
      written: written || undefined,
    }, null, 2));
    process.exit(0);
  }

  console.log(`Role retrieval \u00b7 ${loaded.roles.length} entries from ${loaded.libraries.length} ${loaded.libraries.length === 1 ? 'library' : 'libraries'}`);
  console.log(`Directory: ${dir}`);
  if (source) console.log(`Source: ${source}`);
  if (title) console.log(`Job title: ${title}`);
  console.log('');

  if (!matches.length) {
    console.log('No documented entry matched this vacancy. Nothing was invented to fill the gap.');
    process.exit(0);
  }

  matches.forEach((match, index) => {
    const role = match.role;
    console.log(`${String(index + 1).padStart(2)}. ${match.score.toFixed(2)}  ${role.title} \u00b7 ${role.seniority} \u00b7 ${role.domain} \u00b7 ${role.library ?? 'role-library'}#${role.id}`);
    console.log(`    ${role.bullet}`);
    console.log(`    matched: ${match.matched.join(', ')}`);
    if (index < matches.length - 1) console.log('');
  });

  console.log('');
  console.log(`${briefing.included} ${briefing.included === 1 ? 'entry' : 'entries'} in the briefing${briefing.omitted ? `, ${briefing.omitted} omitted for length` : ''}.`);
  if (written) console.log(`Briefing written to ${written}`);
}
