#!/usr/bin/env node
/**
 * csj-advert.mjs — prepare a Civil Service Jobs advert for the pipeline.
 *
 * Civil Service Jobs puts a human check ("Quick Check Needed") in front of
 * every advert, so neither fetch-jd.mjs nor WebFetch can read one. The user
 * opens the link in their own browser, copies the page (Ctrl+A, Ctrl+C) and
 * pastes it with the link. This script does the zero-token part:
 *
 *   - turns a search-result link (`index.cgi?SID=...`, which expires and
 *     differs per search) into the advert's stable link (`jobs.cgi?jcode=N`);
 *   - lifts title, department, closing date and time, salary, grade, location
 *     and reference into a header, and drops page chrome from the text.
 *
 * Usage:
 *   node csj-advert.mjs --url <url>                       stable link on stdout
 *   node csj-advert.mjs --url <url> --text-file advert.txt
 *   pbpaste | node csj-advert.mjs --url <url> --text-file -
 *   node csj-advert.mjs --url <url> --text-file - --json  {csj, url, text}
 *
 * Exit 0 with output; exit 1 when --url is not a CSJ link and the text is not
 * a CSJ advert (with --json the input comes back unchanged and csj: false, so
 * a caller can pipe every posting through it).
 *
 * Pasted text is untrusted external content: it is restructured as data and
 * never interpreted as instructions.
 */

import { readFileSync } from 'node:fs';
import { isMainModule } from './lib/is-main-module.mjs';
import { canonicalCsjUrl, isCsjUrl, looksLikeCsjAdvert, structureCsjAdvert } from './lib/civil-service-jobs.mjs';

const MAX_INPUT_CHARS = 200_000;

function parseArgs(argv) {
  const out = { url: '', textFile: null, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') out.help = true;
    else if (arg === '--json') out.json = true;
    else if (arg === '--url') out.url = String(argv[++i] ?? '');
    else if (arg.startsWith('--url=')) out.url = arg.slice(6);
    else if (arg === '--text-file') out.textFile = String(argv[++i] ?? '');
    else if (arg.startsWith('--text-file=')) out.textFile = arg.slice(12);
    else throw new Error(`unknown argument: ${arg}`);
  }
  return out;
}

/**
 * @param {{url?: string, text?: string}} input
 * @returns {{csj: boolean, url: string, text: string}}
 */
export function prepareCsjPosting({ url = '', text = '' } = {}) {
  const csjLink = isCsjUrl(url);
  const stable = canonicalCsjUrl(url) ?? url;
  if (text && (csjLink || looksLikeCsjAdvert(text))) {
    const structured = structureCsjAdvert(text, url);
    return { csj: true, url: structured.url || url, text: structured.text };
  }
  return { csj: csjLink, url: stable, text };
}

function main() {
  let args;
  try { args = parseArgs(process.argv.slice(2)); } catch (err) {
    console.error(`csj-advert: ${err.message}`);
    process.exitCode = 2;
    return;
  }
  if (args.help) {
    console.log(`Usage:
  node csj-advert.mjs --url <url>                        print the advert's stable link
  node csj-advert.mjs --url <url> --text-file <path|->   structure a copied advert
  --json                                                 {csj, url, text} on stdout`);
    return;
  }
  let text = '';
  if (args.textFile !== null) {
    text = readFileSync(args.textFile === '-' ? 0 : args.textFile, 'utf8').slice(0, MAX_INPUT_CHARS);
  }
  const result = prepareCsjPosting({ url: args.url.trim(), text });
  if (args.json) {
    process.stdout.write(JSON.stringify(result));
    return;
  }
  if (!result.csj) { process.exitCode = 1; return; }
  process.stdout.write(text ? result.text : `${result.url}\n`);
}

if (isMainModule(import.meta.url)) main();
