/**
 * advert.mjs — the saved job description behind a `local:jds/…` reference.
 *
 * A pasted advert has no posting URL, so the Inbox row cites the archive the
 * capture writer stored. This module turns that archive into what the page that
 * shows it needs: the provenance header (company, role, captured date, and the
 * posting link once the user adds one) and the description split into readable
 * blocks.
 *
 * No Node imports, deliberately: the advert view is a client component, and the
 * Inbox row is one too. Reading the file stays in jd-local.mjs on the server.
 */

import { postingUrl } from "./posting-url.mjs";

/**
 * One plain file name directly under jds/, exactly the shape jd-local.mjs
 * resolves and capture-jd.mjs writes: no separators, no traversal, `.md`/`.txt`.
 */
const SAVED_ADVERT_REF = /^local:jds\/[\p{L}\p{N}][\p{L}\p{M}\p{N}._-]*\.(?:md|txt)$/u;

/**
 * The saved-advert page for a reference, or null when the value is not one.
 * @param {unknown} ref
 * @returns {string|null}
 */
export function savedAdvertHref(ref) {
  const value = String(ref ?? "");
  return SAVED_ADVERT_REF.test(value) ? `/pipeline/advert?ref=${encodeURIComponent(value)}` : null;
}

/**
 * The saved-advert reference inside text, such as application notes
 * (`…; JD: local:jds/{file}.md`) or a report body. Empty when there is none.
 * @param {unknown} value
 * @returns {string}
 */
export function savedAdvertRefIn(value) {
  const hit = String(value ?? "").match(
    /local:jds\/[\p{L}\p{N}][\p{L}\p{M}\p{N}._-]*\.(?:md|txt)(?![\p{L}\p{M}\p{N}._-])/u,
  );
  return hit ? hit[0] : "";
}

/**
 * @typedef {{kind: "heading", text: string} | {kind: "list", items: string[]} | {kind: "paragraph", text: string}} JdBlock
 */

/**
 * A capture header at the start of `text`: its fields and the body after its
 * `---` rule. Null when the text is not a capture (no rule, no title heading,
 * no provenance field), so ordinary advert prose is never mistaken for one.
 *
 * @param {string} text
 * @returns {{url: string, company: string, role: string, captured: string, body: string} | null}
 */
function captureHeader(text) {
  const rule = text.indexOf("\n---\n");
  if (rule === -1) return null;
  const head = text.slice(0, rule);
  if (!/^#\s+/m.test(head)) return null;
  /** @param {string} label */
  const field = (label) => {
    const hit = new RegExp(`^-\\s*\\*\\*${label}:\\*\\*\\s*(.+)$`, "im").exec(head);
    return hit ? hit[1].trim() : "";
  };
  const source = field("Source");
  const company = field("Company");
  const role = field("Role");
  const url = field("URL");
  if (!source && !company && !role && !url) return null;
  return {
    // The writer's header is data, but a non-http value is not a posting link:
    // it never becomes an href on the page.
    url: postingUrl(url) ?? "",
    company,
    role,
    captured: field("Captured"),
    body: text.slice(rule + 5).replace(/^\n+/, ""),
  };
}

/**
 * Split a capture file into its provenance header and the pasted advert.
 *
 * A pasted page can itself carry a whole capture header (a copied archive, or
 * a page whose text included one). Those are peeled off too, so the page shows
 * the advert rather than a second block of metadata; the outer header wins for
 * company and role, and a nested URL fills in one the outer header lacks.
 *
 * @param {unknown} text
 * @returns {{url: string, company: string, role: string, captured: string, body: string}}
 */
export function parseAdvert(text) {
  const value = String(text ?? "").replace(/\r\n?/g, "\n");
  const outer = captureHeader(value);
  if (!outer) return { url: "", company: "", role: "", captured: "", body: value.trimEnd() };
  const fields = { ...outer };
  let body = outer.body;
  // Two levels cover a capture pasted into a capture; deeper nesting is prose.
  for (let depth = 0; depth < 2; depth++) {
    const nested = captureHeader(body);
    if (!nested) break;
    fields.url ||= nested.url;
    fields.company ||= nested.company;
    fields.role ||= nested.role;
    fields.captured ||= nested.captured;
    body = nested.body;
  }
  return { url: fields.url, company: fields.company, role: fields.role, captured: fields.captured, body: body.trimEnd() };
}

const BULLET = /^\s*(?:[-*•]|\d+[.)])\s+(.+)$/;
const RULE = /^\s*(?:-{3,}|_{3,}|\*{3,})\s*$/;
const HEADING = /^\s*#{1,6}\s+(.+)$/;

/**
 * The advert as display blocks: headings, bullet lists and paragraphs that keep
 * their own line breaks. Job ads are line-structured text, not markdown prose,
 * so a paragraph's lines are preserved (the view renders them with
 * `whitespace-pre-line`) rather than joined into one run-on sentence.
 *
 * @param {unknown} body
 * @returns {JdBlock[]}
 */
export function jdBlocks(body) {
  /** @type {JdBlock[]} */
  const blocks = [];
  /** @type {string[]} */
  let paragraph = [];
  /** @type {string[]} */
  let list = [];
  const flushParagraph = () => {
    if (paragraph.length) blocks.push({ kind: "paragraph", text: paragraph.join("\n") });
    paragraph = [];
  };
  const flushList = () => {
    if (list.length) blocks.push({ kind: "list", items: list.slice() });
    list = [];
  };
  for (const raw of String(body ?? "").replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      flushParagraph();
      flushList();
      continue;
    }
    if (RULE.test(line)) {
      flushParagraph();
      flushList();
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      flushParagraph();
      flushList();
      blocks.push({ kind: "heading", text: heading[1].trim() });
      continue;
    }
    const bullet = BULLET.exec(line);
    if (bullet) {
      flushParagraph();
      list.push(bullet[1].trim());
      continue;
    }
    flushList();
    paragraph.push(line.trim());
  }
  flushParagraph();
  flushList();
  return blocks;
}
