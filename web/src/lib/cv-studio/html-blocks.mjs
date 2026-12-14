/**
 * Read a tailored CV's HTML as a tree of addressable blocks, and write it back
 * with blocks hidden, reordered, or retexted.
 *
 * The tailored HTML is the artifact the pdf flow renders, so the Studio edits
 * it in place instead of rebuilding it from a payload: the header, the template
 * CSS, and every block the user leaves alone come out byte for byte. The class
 * names are build-cv-html.mjs's markup contract, which the web pdf prompt also
 * fills.
 *
 * @typedef {{id: string, start: number, end: number, inner: [number, number], text: string}} Bullet
 * @typedef {{key: string, title: string, period: string, start: number, end: number, bullets: Bullet[]}} ItemRole
 * @typedef {{id: string, kind: "entry"|"tag"|"text", label: string, role?: string, period?: string, start: number, end: number, roles?: ItemRole[], bullets: Bullet[]}} Item
 * @typedef {{id: string, title: string, kind: SectionKind, start: number, end: number, items: Item[]}} Section
 * @typedef {"summary"|"competencies"|"experience"|"projects"|"education"|"certifications"|"awards"|"skills"|"other"} SectionKind
 * @typedef {{html: string, sections: Section[]}} BlockTree
 */

import { nearDuplicateBullet, normalizeRolePart, sameRole } from "./role-identity.mjs";

const ENTRY_CLASSES = ["job", "project", "edu-item", "cert-item", "award-item", "skill-item"];
const ENTRY_LABEL_CLASS = { job: "job-company", project: "project-title", "edu-item": "edu-title", "cert-item": "cert-title", "award-item": "award-title", "skill-item": "skill-category" };

const KIND_BY_CLASS = [
  ["summary-text", "summary"],
  ["competency-tag", "competencies"],
  ["job", "experience"],
  ["project", "projects"],
  ["edu-item", "education"],
  ["cert-item", "certifications"],
  ["award-item", "awards"],
  ["skill-item", "skills"],
];

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", nbsp: " " };

/** @param {string} html */
export function htmlText(html) {
  let text = String(html);
  // Tags whose insides cannot hold another "<". Repeat until stable so a nested
  // scrape like <scr<script>ipt> collapses; then drop any leftover angle brackets.
  for (let prev = null; text !== prev; ) {
    prev = text;
    text = text.replace(/<\/?[a-zA-Z!][^<>]*>/g, "");
  }
  text = text.replace(/[<>]/g, " ");
  return text
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e) => {
      if (ENTITIES[e]) return ENTITIES[e];
      if (e[0] === "#") return String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
      return m;
    })
    .replace(/\s+/g, " ")
    .trim();
}

/** @param {string} text */
export function escapeHtml(text) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function closeOf(html, start, tag) {
  const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, "gi");
  re.lastIndex = start;
  let depth = 0;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return m.index + m[0].length;
  }
  return -1;
}

function elementsWithClass(html, from, to, tag, cls) {
  const re = new RegExp(`<${tag}\\b[^>]*class="(?:[^"]*\\s)?${cls}(?:\\s[^"]*)?"[^>]*>`, "gi");
  re.lastIndex = from;
  const out = [];
  for (let m = re.exec(html); m && m.index < to; m = re.exec(html)) {
    const end = closeOf(html, m.index, tag);
    if (end < 0 || end > to) break;
    out.push({ start: m.index, open: m.index + m[0].length, end });
    re.lastIndex = end;
  }
  return out;
}

function innerOf(el, tag) {
  return [el.open, el.end - `</${tag}>`.length];
}

function classText(html, from, to, cls) {
  const match = new RegExp(`class="(?:[^"]*\\s)?${cls}(?:\\s[^"]*)?"[^>]*>([\\s\\S]*?)</`, "i").exec(html.slice(from, to));
  return match ? htmlText(match[1]) : "";
}

function bulletsIn(html, from, to, prefix) {
  const out = [];
  const re = /<li\b[^>]*>/gi;
  re.lastIndex = from;
  for (let m = re.exec(html); m && m.index < to; m = re.exec(html)) {
    const close = html.indexOf("</li>", m.index);
    if (close < 0 || close > to) break;
    const inner = [m.index + m[0].length, close];
    out.push({ id: `${prefix}b${out.length}`, start: m.index, end: close + 5, inner, text: htmlText(html.slice(...inner)) });
    re.lastIndex = close + 5;
  }
  return out;
}

/**
 * A job block holding a promotion lists two or more `.job-role` titles, each
 * followed by its own period and bullet list. Split the block into one group
 * per title so the Studio can keep each role's tasks together; the block itself
 * stays one job, so the rendered CV still shows one employer.
 *
 * @param {string} html
 * @param {{open: number, end: number}} job
 * @param {string} itemId
 * @param {Bullet[]} bullets
 * @returns {ItemRole[]} empty for an ordinary single-role job
 */
function roleGroupsIn(html, job, itemId, bullets) {
  const roles = elementsWithClass(html, job.open, job.end, "div", "job-role");
  if (roles.length < 2) return [];
  const segments = roles.map((role, index) => {
    const next = roles[index + 1]?.start ?? job.end;
    const list = /<ul\b[^>]*>/i.exec(html.slice(role.end, next));
    const close = list ? closeOf(html, role.end + list.index, "ul") : -1;
    return { role, end: close > role.end ? close : next };
  });
  return segments.map(({ role, end }, index) => {
    // A role-first template puts the period under the title; a header-first
    // template (`.job-header` above the title) puts it before. Read both, from
    // after the previous role's bullets so a date is never borrowed from the
    // role above it.
    const before = classText(html, index === 0 ? job.open : segments[index - 1].end, role.start, "job-period");
    return {
      key: roleKey(itemId, index),
      title: htmlText(html.slice(role.open, role.end - "</div>".length)),
      period: before || classText(html, role.end, end, "job-period"),
      start: role.start,
      end,
      bullets: bullets.filter((bullet) => bullet.start >= role.start && bullet.end <= end),
    };
  });
}

/** The order key for one title inside a grouped job. */
export function roleKey(itemId, index) {
  return `${itemId}~r${index}`;
}

/** The role index an order key names, or null for a whole job. */
export function roleIndexOf(key) {
  const match = /~r(\d+)$/.exec(key);
  return match ? Number(match[1]) : null;
}

function sectionKind(body) {
  for (const [cls, kind] of KIND_BY_CLASS) if (new RegExp(`class="(?:[^"]*\\s)?${cls}(?:\\s|")`).test(body)) return kind;
  return "other";
}

/**
 * @param {string} html
 * @returns {BlockTree}
 */
export function parseBlocks(html) {
  const sections = elementsWithClass(html, 0, html.length, "div", "section").map((el, si) => {
    const id = `s${si}`;
    const titleEl = elementsWithClass(html, el.open, el.end, "div", "section-title")[0];
    const title = titleEl ? htmlText(html.slice(...innerOf(titleEl, "div"))) : "";
    const body = html.slice(el.open, el.end);
    const kind = sectionKind(body);
    /** @type {Item[]} */
    let items = [];
    if (kind === "summary") {
      const t = elementsWithClass(html, el.open, el.end, "div", "summary-text")[0];
      if (t) {
        const inner = innerOf(t, "div");
        items = [{ id: `${id}i0`, kind: "text", label: title, start: t.start, end: t.end, bullets: [{ id: `${id}i0b0`, start: t.start, end: t.end, inner, text: htmlText(html.slice(...inner)) }] }];
      }
    } else if (kind === "competencies") {
      items = elementsWithClass(html, el.open, el.end, "span", "competency-tag").map((t, k) => ({ id: `${id}i${k}`, kind: "tag", label: htmlText(html.slice(t.open, t.end)), start: t.start, end: t.end, bullets: [] }));
    } else {
      const cls = ENTRY_CLASSES.find((c) => new RegExp(`class="${c}"`).test(body));
      if (cls) {
        items = elementsWithClass(html, el.open, el.end, "div", cls).map((e, k) => {
          const itemId = `${id}i${k}`;
          const labelMatch = new RegExp(`class="${ENTRY_LABEL_CLASS[cls]}"[^>]*>([\\s\\S]*?)</`).exec(html.slice(e.open, e.end));
          const label = htmlText(labelMatch ? labelMatch[1].split("<")[0] : html.slice(e.open, e.end)).slice(0, 80);
          const role = cls === "job" ? classText(html, e.open, e.end, "job-role") : "";
          const period = cls === "job" ? classText(html, e.open, e.end, "job-period") : "";
          const bullets = bulletsIn(html, e.open, e.end, itemId);
          const roles = cls === "job" ? roleGroupsIn(html, e, itemId, bullets) : [];
          return {
            id: itemId,
            kind: "entry",
            label: label.replace(/:$/, ""),
            ...(role ? { role } : {}),
            ...(period ? { period } : {}),
            ...(roles.length ? { roles } : {}),
            start: e.start,
            end: e.end,
            bullets,
          };
        });
      }
    }
    return { id, title, kind, start: el.start, end: el.end, items };
  });
  return { html, sections };
}

/**
 * The visible state of each block. Absent ids keep their source order and text.
 *
 * @typedef {{hidden: Set<string>, order: Record<string, string[]>, text: Record<string, string>}} BlockView
 */

/** @template {{id: string}} T @param {T[]} children @param {string[] | undefined} order @returns {T[]} */
export function arrange(children, order) {
  if (!order) return children;
  const byId = new Map(children.map((c) => [c.id, c]));
  const picked = order.map((id) => byId.get(id)).filter(Boolean);
  return [...picked, ...children.filter((c) => !order.includes(c.id))];
}

function renderRange(html, start, end, children, ordered, hidden, renderChild) {
  const slots = [...children].sort((a, b) => a.start - b.start);
  if (!slots.length) return html.slice(start, end);
  const gaps = slots.slice(1).map((s, k) => html.slice(slots[k].end, s.start));
  const visible = ordered.filter((c) => !hidden.has(c.id));
  let out = html.slice(start, slots[0].start);
  visible.forEach((c, k) => {
    out += renderChild(c);
    // A lone source slot has no gap to copy; only added bullets can follow it.
    if (k < visible.length - 1) out += gaps[Math.min(k, gaps.length - 1)] ?? "\n    ";
  });
  return out + html.slice(slots[slots.length - 1].end, end);
}

/**
 * A bullet that is not in the tailored HTML (one the tailor dropped and the
 * user added back). Its id takes part in `view.order` like a source bullet's.
 *
 * @typedef {{id: string, text: string, role?: string}} AddedBullet
 */

/**
 * A whole role the candidate inserted into an experience section. It follows
 * the source item named by `after` (or the last source role when that item is
 * gone), so an insert on a specific job stays next to it.
 *
 * @typedef {{id: string, company: string, role: string, period: string, location?: string, bullets: string[]}} AddedRole
 */

function addedRoleMarkup(role) {
  const bullets = role.bullets.filter((bullet) => String(bullet).trim()).map((bullet) => `        <li>${escapeHtml(String(bullet))}</li>`).join("\n");
  const location = role.location?.trim() ? `\n    <div class="job-location">${escapeHtml(role.location.trim())}</div>` : "";
  return `<div class="job">
    <div class="job-header">
      <span class="job-company">${escapeHtml(role.company)}</span>
      <span class="job-period">${escapeHtml(role.period)}</span>
    </div>
    <div class="job-role">${escapeHtml(role.role)}</div>${location}${bullets ? `
    <ul>
${bullets}
    </ul>` : ""}
  </div>`;
}

/**
 * @param {BlockTree} tree
 * @param {BlockView} view
 * @param {{added?: Record<string, AddedBullet[]>, roles?: Record<string, AddedRole[]>}} [extra]
 *   new bullets for an entry, and whole roles for an experience section
 * @returns {string}
 */
export function renderBlocks(tree, view, extra = {}) {
  const { html } = tree;
  // Bullets for a source entry, including ones that arrived inside an inserted
  // role that repeats an existing job. Both are rendered through the same path
  // so their order controls stay identical.
  const addedBullets = { ...(extra.added ?? {}) };
  const renderBullet = (b) => {
    const text = view.text[b.id];
    if (text === undefined) return html.slice(b.start, b.end);
    return html.slice(b.start, b.inner[0]) + escapeHtml(text) + html.slice(b.inner[1], b.end);
  };
  // A grouped job renders each role inside its own segment of the block, so a
  // bullet dragged within one role can never land under the other title. Added
  // bullets go back into the role they came from.
  const renderRoleItem = (item, added) => {
    const groups = item.roles ?? [];
    const byRole = new Map(groups.map((group) => [group.key, []]));
    for (const bullet of added) {
      const key = bullet.role && byRole.has(bullet.role) ? bullet.role : groups[0].key;
      byRole.get(key).push(bullet);
    }
    let out = html.slice(item.start, item.end);
    for (let index = groups.length - 1; index >= 0; index--) {
      const group = groups[index];
      const first = group.bullets[0];
      const fresh = first
        ? (byRole.get(group.key) ?? []).map((a) => ({ id: a.id, markup: `${html.slice(first.start, first.inner[0])}${escapeHtml(a.text)}</li>` }))
        : [];
      /** @type {(Bullet | {id: string, markup: string})[]} */
      const all = [...group.bullets, ...fresh];
      const rendered = renderRange(html, group.start, group.end, group.bullets, arrange(all, view.order[group.key]), view.hidden, (child) => ("markup" in child ? child.markup : renderBullet(child)));
      out = out.slice(0, group.start - item.start) + rendered + out.slice(group.end - item.start);
    }
    return out;
  };
  const renderItem = (item) => {
    if (!item.bullets.length) return html.slice(item.start, item.end);
    const added = item.kind === "entry" ? (addedBullets[item.id] ?? []).filter((a) => a.text.trim()) : [];
    if (item.roles?.length) return renderRoleItem(item, added);
    if (!added.length) return renderRange(html, item.start, item.end, item.bullets, arrange(item.bullets, view.order[item.id]), view.hidden, renderBullet);
    const li = html.slice(item.bullets[0].start, item.bullets[0].inner[0]);
    const fresh = added.map((a) => ({ id: a.id, markup: `${li}${escapeHtml(a.text)}</li>` }));
    /** @type {(Bullet | {id: string, markup: string})[]} */
    const all = [...item.bullets, ...fresh];
    return renderRange(html, item.start, item.end, item.bullets, arrange(all, view.order[item.id]), view.hidden, (c) => ("markup" in c ? c.markup : renderBullet(c)));
  };
  // Match an inserted role against every title in the job, not just the first,
  // and remember which title it belongs to. Returning the first role of a
  // grouped job here put an older title's tasks under the newer title.
  const matchEntry = (item, role) => {
    if (item.kind !== "entry") return null;
    const groups = item.roles?.length
      ? item.roles
      : [{ key: null, title: item.role ?? "", period: item.period ?? "", bullets: item.bullets }];
    for (const group of groups) {
      if (sameRole(
        { company: item.label, role: group.title, dates: group.period },
        { company: role.company, role: role.role, dates: role.period },
      )) return { item, group };
    }
    // A role typed without dates still belongs to an existing title when the
    // employer and title match exactly; adding a second block for it would
    // print the employer twice.
    if (!String(role.period ?? "").trim()) {
      const company = normalizeRolePart(item.label);
      const title = normalizeRolePart(role.role);
      const group = groups.find((candidate) => normalizeRolePart(candidate.title) === title);
      if (group && company === normalizeRolePart(role.company)) return { item, group };
    }
    return null;
  };
  const renderSection = (s) => {
    const addedRoles = [];
    for (const role of (extra.roles?.[s.id] ?? []).filter((candidate) => candidate && candidate.company && candidate.role)) {
      let target = null;
      for (const item of s.items) {
        target = matchEntry(item, role);
        if (target) break;
      }
      if (!target) {
        addedRoles.push(role);
        continue;
      }
      const { item, group } = target;
      // A job with no bullet list has nowhere to put a task. Do not claim to
      // merge one there: the tasks are dropped rather than appended outside
      // the job's markup.
      const scope = group.key ? group.bullets : item.bullets;
      if (!scope.length) continue;
      // Coverage used to add a whole role for missing phrasing while reusing an
      // existing employer, title and period. Rendering that as a second job
      // block produced the same employer three times; its tasks belong in the
      // one real job's bullet list, under the matched title.
      const existing = [
        ...scope.map((bullet) => bullet.text),
        ...(addedBullets[item.id] ?? []).filter((bullet) => !group.key || bullet.role === group.key).map((bullet) => bullet.text),
      ];
      const fresh = role.bullets
        .map((text, index) => ({ id: `${role.id}b${index}`, text: String(text ?? "").trim(), ...(group.key ? { role: group.key } : {}) }))
        .filter((bullet) => bullet.text && !existing.some((text) => nearDuplicateBullet(text, bullet.text)));
      if (fresh.length) addedBullets[item.id] = [...(addedBullets[item.id] ?? []), ...fresh];
    }
    if (!addedRoles.length) {
      if (s.items.length && s.items.every((i) => view.hidden.has(i.id))) return "";
      return renderRange(html, s.start, s.end, s.items, arrange(s.items, view.order[s.id]), view.hidden, renderItem);
    }
    const byAfter = new Map();
    const sourceIds = new Set(s.items.map((item) => item.id));
    for (const role of addedRoles) {
      const after = role.after && sourceIds.has(role.after) ? role.after : "";
      byAfter.set(after, [...(byAfter.get(after) ?? []), role]);
    }
    const ordered = [];
    const trailing = byAfter.get("") ?? [];
    for (const item of arrange(s.items, view.order[s.id])) {
      ordered.push(item);
      for (const role of byAfter.get(item.id) ?? []) {
        // A role inserted after a job the candidate later hid must not vanish
        // from the rendered CV while still counting toward coverage.
        if (view.hidden.has(item.id)) trailing.push(role);
        else ordered.push({ id: role.id, markup: addedRoleMarkup(role) });
      }
    }
    for (const role of trailing) ordered.push({ id: role.id, markup: addedRoleMarkup(role) });
    if (!s.items.length) {
      // No source entry to hang the roles off: insert before the section's
      // closing tag, keeping the section wrapper and its styles intact.
      const close = html.slice(0, s.end).lastIndexOf("</div>");
      if (close < s.start) return html.slice(s.start, s.end);
      const markup = ordered.filter((child) => !view.hidden.has(child.id)).map((child) => child.markup).join("\n    ");
      return html.slice(s.start, close) + "\n    " + markup + "\n  " + html.slice(close);
    }
    return renderRange(html, s.start, s.end, s.items, ordered, view.hidden, (child) => ("markup" in child ? child.markup : renderItem(child)));
  };
  return renderRange(html, 0, html.length, tree.sections, arrange(tree.sections, view.order.root), view.hidden, renderSection);
}
