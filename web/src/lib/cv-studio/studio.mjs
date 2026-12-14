/**
 * The CV Studio's domain: one tailored CV, the base CV it came from, and the
 * user's edits on top.
 *
 * StudioDoc is derived and never stored. It is rebuilt from the tailored HTML,
 * cv.md, and the report's keywords on every load. StudioEdits is the only thing
 * the Studio persists, and it is bound to the tailored HTML it was made
 * against through sourceHash, so a regenerated CV never inherits edits that
 * point at bullets it no longer has.
 *
 * Pure and dependency-free so the page, the API routes, and node --test all
 * share one implementation.
 *
 * @typedef {import("./html-blocks.mjs").BlockTree} BlockTree
 * @typedef {import("./base-cv.mjs").BaseCv} BaseCv
 *
 * @typedef {"same"|"edited"|"new"} Change
 * @typedef {{id: string, tailored: string, base: string|null, change: Change, similarity: number,
 *            keywords: {tailored: string[], base: string[]}, drivenBy: string[]}} StudioBullet
 * @typedef {{text: string, keywords: string[], role?: string}} Restorable
 * @typedef {{key: string, title: string, period: string, bullets: StudioBullet[]}} StudioRoleGroup
 * @typedef {{id: string, kind: "entry"|"tag"|"text", label: string, role?: string, period?: string,
 *            ownKeywords: string[], bullets: StudioBullet[], roles?: StudioRoleGroup[], restorable: Restorable[]}} StudioItem
 * @typedef {{id: string, title: string, kind: string, items: StudioItem[]}} StudioSection
 * @typedef {{sourceHash: string, keywords: string[], fixedKeywords: string[], sections: StudioSection[]}} StudioDoc
 *
 * A whole role the candidate explicitly inserts into an experience section.
 * It is not in the tailored HTML, so it is rendered from these fields; `after`
 * is the source item it follows (empty means the end of the section).
 * @typedef {{id: string, sectionId: string, after: string, company: string, role: string,
 *            period: string, location?: string, bullets: string[], keywords: string[]}} AddedRole
 *
 * @typedef {{kind: "tailored"}|{kind: "base"}|{kind: "custom", text: string, keywords: string[]}} BulletUse
 * @typedef {{length: "full"|"one-page", tone: "tailored"|"conservative"}} Preset
 * @typedef {{v: 1, sourceHash: string, preset: Preset, use: Record<string, BulletUse>,
 *            hidden: string[], shown: string[], order: Record<string, string[]>, restored: Record<string, number[]>,
 *            addedRoles: AddedRole[]}} StudioEdits
 */

import { roleIndexOf } from "./html-blocks.mjs";

export const DEFAULT_PRESET = Object.freeze({ length: "full", tone: "tailored" });
const MATCH_FLOOR = 0.3;
const HEAVY_EDIT = 0.6;
const ONE_PAGE = { firstEntryBullets: 3, otherEntryBullets: 2, projects: 2 };

const WORD = /[\p{L}\p{N}][\p{L}\p{N}+#.%$/-]*/gu;

/** @param {string} text */
function words(text) {
  return (text.toLowerCase().match(WORD) ?? []).map((w) => w.replace(/[.]+$/, ""));
}

/** Jaccard overlap of two texts' word sets, 0 to 1. */
export function similarity(a, b) {
  const A = new Set(words(a));
  const B = new Set(words(b));
  if (!A.size || !B.size) return 0;
  let both = 0;
  for (const w of A) if (B.has(w)) both++;
  return both / (A.size + B.size - both);
}

function sameCompany(a, b) {
  const x = a.toLowerCase().trim();
  const y = b.toLowerCase().trim();
  return Boolean(x && y) && (x === y || x.includes(y) || y.includes(x));
}

/**
 * Pair each tailored bullet with the base bullet it was most likely rewritten
 * from. Greedy on the best remaining pair, so two tailored bullets never claim
 * the same original.
 *
 * @param {string[]} tailored
 * @param {string[]} base
 * @returns {{pairs: (number|null)[], scores: number[], unused: number[]}}
 */
export function alignBullets(tailored, base) {
  const cells = [];
  tailored.forEach((t, i) => base.forEach((b, j) => cells.push({ i, j, s: similarity(t, b) })));
  cells.sort((x, y) => y.s - x.s);
  const pairs = tailored.map(() => null);
  const scores = tailored.map(() => 0);
  const taken = new Set();
  for (const { i, j, s } of cells) {
    if (s < MATCH_FLOOR) break;
    if (pairs[i] !== null || taken.has(j)) continue;
    pairs[i] = j;
    scores[i] = s;
    taken.add(j);
  }
  return { pairs, scores, unused: base.map((_, j) => j).filter((j) => !taken.has(j)) };
}

/**
 * @param {{tree: BlockTree, base: BaseCv, keywords: string[], sourceHash: string,
 *          keywordsIn: (text: string) => string[], itemText: (itemId: string) => string, fixedText: string}} input
 * @returns {StudioDoc}
 */
export function buildStudioDoc({ tree, base, keywords, sourceHash, keywordsIn, itemText, fixedText }) {
  const bullet = (b, original, score) => {
    const kt = keywordsIn(b.text);
    const kb = original === null ? [] : keywordsIn(original);
    const change = original === null ? "new" : original.trim() === b.text.trim() ? "same" : "edited";
    return { id: b.id, tailored: b.text, base: original, change, similarity: original === null ? 0 : score, keywords: { tailored: kt, base: kb }, drivenBy: kt.filter((k) => !kb.includes(k)) };
  };
  const sections = tree.sections.map((s) => ({
    id: s.id,
    title: s.title,
    kind: s.kind,
    items: s.items.map((item) => {
      const ownKeywords = item.kind === "text" ? [] : keywordsIn(itemText(item.id));
      if (s.kind === "summary") {
        const b = item.bullets[0];
        const original = base.summary;
        return { id: item.id, kind: item.kind, label: item.label, ownKeywords, bullets: [bullet(b, original, original ? similarity(b.text, original) : 0)], restorable: [] };
      }
      const experience = item.kind === "entry" && s.kind === "experience";
      if (experience && item.roles?.length) {
        // One block, several titles. Align each role with its own record in
        // cv.md so wording checks, dropped bullets and evidence stay attached
        // to the role they belong to rather than pooling every task under the
        // first title.
        const pool = base.entries.filter((entry) => sameCompany(entry.company, item.label));
        const grouped = item.roles.map((group, index) => {
          // cv.md lists the employer once per role, in the same order as the
          // block. Pair role N with the Nth same-employer entry; a block built
          // from a one-entry base still compares against that entry.
          const entry = pool[index] ?? (pool.length === 1 ? pool[0] : undefined);
          const originals = entry?.bullets ?? [];
          const { pairs, scores, unused } = alignBullets(group.bullets.map((b) => b.text), originals);
          return {
            key: group.key,
            title: group.title,
            period: group.period,
            bullets: group.bullets.map((b, k) => bullet(b, pairs[k] === null ? null : originals[pairs[k]], scores[k])),
            restorable: entry ? unused.map((j) => ({ text: originals[j], keywords: keywordsIn(originals[j]), role: group.key })) : [],
          };
        });
        return {
          id: item.id,
          kind: item.kind,
          label: item.label,
          ...(item.role ? { role: item.role } : {}),
          ...(item.period ? { period: item.period } : {}),
          ownKeywords,
          bullets: grouped.flatMap((group) => group.bullets),
          roles: grouped.map(({ key, title, period, bullets }) => ({ key, title, period, bullets })),
          restorable: grouped.flatMap((group) => group.restorable),
        };
      }
      const entry = experience ? base.entries.find((e) => sameCompany(e.company, item.label)) : undefined;
      const originals = entry?.bullets ?? [];
      const { pairs, scores, unused } = alignBullets(item.bullets.map((b) => b.text), originals);
      return {
        id: item.id,
        kind: item.kind,
        label: item.label,
        ...(item.role ? { role: item.role } : {}),
        ...(item.period ? { period: item.period } : {}),
        ownKeywords,
        bullets: item.bullets.map((b, k) => bullet(b, pairs[k] === null ? null : originals[pairs[k]], scores[k])),
        restorable: item.bullets.length ? unused.map((j) => ({ text: originals[j], keywords: keywordsIn(originals[j]) })) : [],
      };
    }),
  }));
  return { sourceHash, keywords, fixedKeywords: keywordsIn(fixedText), sections };
}

/**
 * The id an added-back bullet answers to in `order`, so it moves among the
 * tailored bullets like any other. Tailored bullets are `{item}b{n}`; the `r`
 * keeps the two from ever colliding.
 *
 * @param {string} itemId
 * @param {number} index into the item's `restorable`
 */
export function restoredId(itemId, index) {
  return `${itemId}r${index}`;
}

/**
 * Reattach saved edits to a regenerated CV when their bullet and item ids
 * still exist. Values whose anchors disappeared are dropped rather than
 * applied to whatever now occupies the old id. Returns null when nothing can
 * be recovered safely.
 *
 * @param {StudioEdits} edits
 * @param {StudioDoc} doc
 * @returns {StudioEdits | null}
 */
export function migrateStudioEdits(edits, doc) {
  const itemIds = new Set(doc.sections.flatMap((section) => section.items.map((item) => item.id)));
  const bulletIds = new Set(doc.sections.flatMap((section) => section.items.flatMap((item) => item.bullets.map((bullet) => bullet.id))));
  const items = new Map(doc.sections.flatMap((section) => section.items.map((item) => [item.id, item])));
  const use = Object.fromEntries(Object.entries(edits.use).filter(([id]) => bulletIds.has(id)));
  const hidden = edits.hidden.filter((id) => bulletIds.has(id) || itemIds.has(id));
  const shown = edits.shown.filter((id) => bulletIds.has(id) || itemIds.has(id));
  // A grouped job orders each role separately, keyed `item~r0`, `item~r1`.
  const baseItemId = (key) => key.replace(/~r\d+$/, "");
  const order = Object.fromEntries(Object.entries(edits.order)
    .map(([key, ids]) => [key, ids.filter((id) => bulletIds.has(id))])
    .filter(([key, ids]) => {
      const item = items.get(baseItemId(key));
      if (!item || !ids.length) return false;
      const role = roleIndexOf(key);
      return role === null ? key === item.id : Boolean(item.roles?.[role]);
    }));
  const restored = Object.fromEntries(Object.entries(edits.restored)
    .map(([itemId, indexes]) => [itemId, indexes.filter((index) => Number.isInteger(index) && index >= 0 && index < (items.get(itemId)?.restorable.length ?? 0))])
    .filter(([itemId, indexes]) => items.has(itemId) && indexes.length));
  const addedRoles = edits.addedRoles.filter((role) => {
    const section = doc.sections.find((candidate) => candidate.id === role.sectionId);
    return section?.kind === "experience" && section.items.some((item) => item.id === (role.after || section.items[0]?.id));
  });
  const recovered = { ...edits, sourceHash: doc.sourceHash, use, hidden, shown, order, restored, addedRoles };
  const hasEdits = edits.preset.length !== "full" || edits.preset.tone !== "tailored"
    || Object.keys(use).length || hidden.length || shown.length
    || Object.keys(order).length || Object.keys(restored).length || addedRoles.length;
  return hasEdits ? recovered : null;
}

/** @param {string} sourceHash @returns {StudioEdits} */
export function emptyEdits(sourceHash) {
  return { v: 1, sourceHash, preset: { ...DEFAULT_PRESET }, use: {}, hidden: [], shown: [], order: {}, restored: {}, addedRoles: [] };
}

/** True when Reset would change nothing. A fresh object here would still count as a new undo step. */
function isUntouched(edits) {
  return edits.preset.length === DEFAULT_PRESET.length
    && edits.preset.tone === DEFAULT_PRESET.tone
    && edits.hidden.length === 0
    && edits.shown.length === 0
    && Object.keys(edits.use).length === 0
    && Object.keys(edits.order).length === 0
    && Object.keys(edits.restored).length === 0
    && (edits.addedRoles ?? []).length === 0;
}

/**
 * Edits saved against another version of the tailored CV are dropped rather
 * than misapplied to whatever bullets now sit at the same ids. Null when `raw`
 * is not a v1 edits object at all.
 *
 * @param {unknown} raw
 * @param {string} sourceHash
 * @returns {{edits: StudioEdits, stale: boolean} | null}
 */
export function parseEdits(raw, sourceHash) {
  const r = /** @type {any} */ (raw);
  if (!r || r.v !== 1 || typeof r.sourceHash !== "string") return null;
  if (r.sourceHash !== sourceHash) return { edits: emptyEdits(sourceHash), stale: true };
  const strings = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);
  const record = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  const field = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const addedRoles = [];
  for (const rawRole of Array.isArray(r.addedRoles) ? r.addedRoles.slice(0, 12) : []) {
    if (!rawRole || typeof rawRole !== "object") continue;
    const id = field(rawRole.id, 80);
    const sectionId = field(rawRole.sectionId, 80);
    const company = field(rawRole.company, 200);
    const role = field(rawRole.role, 200);
    if (!id || !sectionId || !company || !role || addedRoles.some((entry) => entry.id === id)) continue;
    const bullets = strings(rawRole.bullets).map((bullet) => bullet.trim().slice(0, 500)).filter(Boolean).slice(0, 12);
    // A role without tasks is a header with no evidence; the form and the AI
    // route both require tasks, so persisted data must too.
    if (!bullets.length) continue;
    const location = field(rawRole.location, 200);
    addedRoles.push({
      id,
      sectionId,
      after: field(rawRole.after, 80),
      company,
      role,
      period: field(rawRole.period, 120),
      ...(location ? { location } : {}),
      bullets,
      keywords: strings(rawRole.keywords).map((keyword) => keyword.trim()).filter(Boolean).slice(0, 40),
    });
  }
  const use = Object.fromEntries(
    Object.entries(record(r.use))
      .filter(([, u]) => u && (u.kind === "base" || u.kind === "tailored" || (u.kind === "custom" && typeof u.text === "string")))
      .map(([k, u]) => [k, u.kind === "custom" ? { kind: "custom", text: u.text, keywords: strings(u.keywords) } : { kind: u.kind }]),
  );
  return {
    edits: {
      v: 1,
      sourceHash,
      preset: {
        length: r.preset?.length === "one-page" ? "one-page" : "full",
        tone: r.preset?.tone === "conservative" ? "conservative" : "tailored",
      },
      use,
      hidden: strings(r.hidden),
      shown: strings(r.shown),
      order: Object.fromEntries(Object.entries(record(r.order)).map(([k, v]) => [k, strings(v)])),
      restored: Object.fromEntries(Object.entries(record(r.restored)).map(([k, v]) => [k, Array.isArray(v) ? v.filter(Number.isInteger) : []])),
      addedRoles,
    },
    stale: false,
  };
}

/**
 * @typedef {{type: "use", id: string, use: BulletUse}
 *   | {type: "toggle", id: string}
 *   | {type: "move", parent: string, id: string, by: -1|1, siblings: string[]}
 *   | {type: "restore", item: string, index: number}
 *   | {type: "unrestore", item: string, index: number}
 *   | {type: "preset", preset: Partial<Preset>}
 *   | {type: "reset"}
 *   | {type: "addRole", role: AddedRole}
 *   | {type: "removeRole", id: string}
 *   | {type: "replace", edits: StudioEdits}} StudioAction
 */

/** @param {BulletUse} a @param {BulletUse} b */
function sameBulletUse(a, b) {
  if (a.kind !== b.kind) return false;
  if (a.kind !== "custom") return true;
  if (a.text !== b.text) return false;
  const left = a.keywords;
  const right = b.keywords;
  return left.length === right.length && left.every((word, i) => word === right[i]);
}

/**
 * @param {StudioEdits} edits
 * @param {StudioAction} action
 * @param {StudioDoc} doc
 * @returns {StudioEdits}
 */
export function studioReducer(edits, action, doc) {
  switch (action.type) {
    case "use": {
      const chosen = edits.use[action.id];
      if (chosen && sameBulletUse(chosen, action.use)) return edits;
      return { ...edits, use: { ...edits.use, [action.id]: action.use } };
    }
    case "toggle": {
      const isHidden = hiddenSet(doc, edits).has(action.id);
      const presetHides = presetHidden(doc, edits.preset).has(action.id);
      const without = (list) => list.filter((x) => x !== action.id);
      if (isHidden) return { ...edits, hidden: without(edits.hidden), shown: presetHides ? [...without(edits.shown), action.id] : without(edits.shown) };
      return { ...edits, hidden: presetHides ? edits.hidden : [...without(edits.hidden), action.id], shown: without(edits.shown) };
    }
    case "move": {
      // Drop ids that are no longer siblings (an added-back bullet that was
      // removed again), or a click would swap with something not on screen.
      const order = (edits.order[action.parent] ?? action.siblings).filter((id) => action.siblings.includes(id));
      for (const id of action.siblings) if (!order.includes(id)) order.push(id);
      const from = order.indexOf(action.id);
      const to = from + action.by;
      if (from < 0 || to < 0 || to >= order.length) return edits;
      [order[from], order[to]] = [order[to], order[from]];
      return { ...edits, order: { ...edits.order, [action.parent]: order } };
    }
    case "restore": {
      const list = edits.restored[action.item] ?? [];
      return list.includes(action.index) ? edits : { ...edits, restored: { ...edits.restored, [action.item]: [...list, action.index] } };
    }
    case "unrestore": {
      const id = restoredId(action.item, action.index);
      const order = edits.order[action.item];
      return {
        ...edits,
        restored: { ...edits.restored, [action.item]: (edits.restored[action.item] ?? []).filter((i) => i !== action.index) },
        order: order?.includes(id) ? { ...edits.order, [action.item]: order.filter((x) => x !== id) } : edits.order,
      };
    }
    case "preset": {
      const preset = { ...edits.preset, ...action.preset };
      if (preset.length === edits.preset.length && preset.tone === edits.preset.tone) return edits;
      return { ...edits, preset };
    }
    case "addRole": {
      const roles = edits.addedRoles ?? [];
      if (!action.role || roles.some((role) => role.id === action.role.id)) return edits;
      return { ...edits, addedRoles: [...roles, action.role] };
    }
    case "removeRole": {
      const roles = edits.addedRoles ?? [];
      const next = roles.filter((role) => role.id !== action.id);
      return next.length === roles.length ? edits : { ...edits, addedRoles: next };
    }
    case "reset":
      return isUntouched(edits) ? edits : emptyEdits(edits.sourceHash);
    case "replace":
      return action.edits;
  }
}

/**
 * The ids a length preset hides. Derived on every read instead of written into
 * `hidden`, so switching back to full length restores exactly what the preset
 * took away and nothing the user hid by hand.
 *
 * @param {StudioDoc} doc
 * @param {Preset} preset
 */
export function presetHidden(doc, preset) {
  const out = new Set();
  if (preset.length !== "one-page") return out;
  for (const s of doc.sections) {
    if (s.kind === "experience") {
      s.items.forEach((item, k) => {
        if (item.roles?.length) {
          item.roles.forEach((group, index) => {
            const keep = k === 0 && index === 0 ? ONE_PAGE.firstEntryBullets : ONE_PAGE.otherEntryBullets;
            group.bullets.slice(keep).forEach((b) => out.add(b.id));
          });
          return;
        }
        item.bullets.slice(k === 0 ? ONE_PAGE.firstEntryBullets : ONE_PAGE.otherEntryBullets).forEach((b) => out.add(b.id));
      });
    }
    if (s.kind === "projects") s.items.slice(ONE_PAGE.projects).forEach((i) => out.add(i.id));
  }
  return out;
}

/** @param {StudioDoc} doc @param {StudioEdits} edits */
export function hiddenSet(doc, edits) {
  const out = presetHidden(doc, edits.preset);
  for (const id of edits.shown) out.delete(id);
  for (const id of edits.hidden) out.add(id);
  return out;
}

/**
 * Which wording a bullet shows. An explicit choice wins. Without one, the
 * conservative tone keeps the original wherever the tailor rewrote heavily.
 *
 * @param {StudioBullet} b
 * @param {StudioEdits} edits
 * @returns {{source: "tailored"|"base"|"custom", text: string, keywords: string[]}}
 */
export function bulletShown(b, edits) {
  const use = edits.use[b.id];
  if (use?.kind === "custom") return { source: "custom", text: use.text, keywords: use.keywords };
  const wantBase = use ? use.kind === "base" : edits.preset.tone === "conservative" && b.change === "edited" && b.similarity < HEAVY_EDIT;
  if (wantBase && b.base !== null) return { source: "base", text: b.base, keywords: b.keywords.base };
  return { source: "tailored", text: b.tailored, keywords: b.keywords.tailored };
}

/**
 * Everything the preview and the coverage meter need, from one walk.
 *
 * @param {StudioDoc} doc
 * @param {StudioEdits} edits
 * @returns {{view: import("./html-blocks.mjs").BlockView, added: Record<string, import("./html-blocks.mjs").AddedBullet[]>,
 *            roles: Record<string, import("./html-blocks.mjs").AddedRole[]>,
 *            coverage: {present: string[], missing: string[], pct: number|null}}}
 */
export function resolveStudio(doc, edits) {
  const hidden = hiddenSet(doc, edits);
  const text = {};
  const added = {};
  const roles = {};
  const found = new Set(doc.fixedKeywords);
  for (const s of doc.sections) {
    const visibleItems = s.items.filter((i) => !hidden.has(i.id));
    if (!hidden.has(s.id)) {
      if (s.kind === "experience") {
        const sectionRoles = (edits.addedRoles ?? []).filter((role) => role.sectionId === s.id);
        if (sectionRoles.length) roles[s.id] = sectionRoles;
        for (const role of sectionRoles) role.keywords.forEach((keyword) => found.add(keyword));
      }
      for (const item of visibleItems) {
        item.ownKeywords.forEach((k) => found.add(k));
        for (const b of item.bullets) {
          const shown = bulletShown(b, edits);
          if (shown.source !== "tailored") text[b.id] = shown.text;
          if (!hidden.has(b.id)) shown.keywords.forEach((k) => found.add(k));
        }
        const restored = (edits.restored[item.id] ?? []).filter((i) => item.restorable[i]);
        if (restored.length) {
          added[item.id] = restored.map((i) => ({
            id: restoredId(item.id, i),
            text: item.restorable[i].text,
            ...(item.restorable[i].role ? { role: item.restorable[i].role } : {}),
          }));
          restored.forEach((i) => item.restorable[i].keywords.forEach((k) => found.add(k)));
        }
      }
    }
  }
  const present = doc.keywords.filter((k) => found.has(k));
  const missing = doc.keywords.filter((k) => !found.has(k));
  return {
    view: { hidden, order: edits.order, text },
    added,
    roles,
    coverage: { present, missing, pct: doc.keywords.length ? Math.round((present.length / doc.keywords.length) * 100) : null },
  };
}

const STUDIO_TRIM_COUNTS = [2, 4, 6];
const MIN_ROLE_BULLETS = 3;

const STUDIO_DENSITY_CSS = [
  `
  :root { --font-size: 10.5px; --page-margin: 0.5in; --job-break-inside: auto; }
  body { line-height: 1.4; }
  .page { padding-top: 0; }
  .header { margin-bottom: 14px; }
  .header h1 { font-size: 25px; margin-bottom: 4px; }
  .header-title { font-size: 14px; margin-bottom: 5px; }
  .header-gradient { margin-bottom: 7px; }
  .section { margin-bottom: 12px; }
  .section-title { margin-bottom: 7px; padding-bottom: 3px; }
  .summary-text { line-height: 1.48; }
  .competencies-grid { gap: 5px; }
  .competency-tag { padding: 2px 7px; font-size: 9.5px; }
  .job { margin-bottom: 9px; }
  .job:last-child { break-inside: avoid; page-break-inside: avoid; }
  .job-header { margin-bottom: 2px; }
  .job-role { margin-bottom: 3px; }
  .job ul { margin-top: 3px; }
  .job li { font-size: 10.2px; line-height: 1.4; margin-bottom: 2px; }
  .edu-item { margin-bottom: 5px; }
  .cert-item > * { padding-bottom: 3px; }
  .skills-grid { gap: 3px 10px; }
  `,
  `
  :root { --font-size: 10px; --page-margin: 0.45in; --job-break-inside: auto; }
  body { line-height: 1.34; }
  .page { padding-top: 0; }
  .header { margin-bottom: 10px; }
  .header h1 { font-size: 23px; margin-bottom: 3px; }
  .header-title { font-size: 13px; margin-bottom: 4px; }
  .header-gradient { margin-bottom: 5px; }
  .contact-row { font-size: 9.8px; line-height: 1.25; }
  .section { margin-bottom: 9px; }
  .section-title { font-size: 11px; margin-bottom: 5px; padding-bottom: 2px; }
  .summary-text { line-height: 1.4; }
  .competencies-grid { gap: 3px 5px; }
  .competency-tag { padding: 1px 5px; font-size: 9.2px; }
  .job { margin-bottom: 7px; }
  .job:last-child { break-inside: avoid; page-break-inside: avoid; }
  .job-header { margin-bottom: 1px; }
  .job-company { font-size: 11.5px; }
  .job-period { font-size: 9.7px; }
  .job-role { margin-bottom: 2px; }
  .job ul { margin-top: 2px; }
  .job li { font-size: 9.7px; line-height: 1.32; margin-bottom: 1px; }
  .edu-item { margin-bottom: 3px; }
  .cert-item > * { padding-bottom: 2px; }
  .cert-title, .skill-item, .skill-category { font-size: 9.7px; }
  .skills-grid { gap: 2px 8px; }
  `,
];

/**
 * Add a print-only density override after the template styles. Studio uses it
 * before removing evidence, so a full two-page CV keeps substantive bullets
 * from every role. The source HTML and browser preview remain unchanged.
 *
 * @param {string} html
 * @param {number} level 1-based
 */
export function compactStudioHtml(html, level) {
  const css = STUDIO_DENSITY_CSS[Math.min(Math.max(level, 1), STUDIO_DENSITY_CSS.length) - 1];
  const style = `<style data-cv-studio-density="${Math.min(Math.max(level, 1), STUDIO_DENSITY_CSS.length)}">@media print {${css}}</style>`;
  return /<\/head>/i.test(html) ? html.replace(/<\/head>/i, `${style}\n</head>`) : `${style}\n${html}`;
}

/**
 * Hide lower-priority experience bullets when an edited CV exceeds its page
 * budget. Generated ATS bullets and at least three substantive bullets in every
 * established role stay.
 * Each attempt starts from the user's edits and applies a progressively larger
 * trim, so a retry never accumulates duplicate removals.
 *
 * @param {StudioDoc} doc
 * @param {StudioEdits} edits
 * @param {number} attempt 1-based
 * @returns {{edits: StudioEdits, removed: string[]}}
 */
export function trimStudioEdits(doc, edits, attempt) {
  const target = STUDIO_TRIM_COUNTS[Math.min(Math.max(attempt, 1), STUDIO_TRIM_COUNTS.length) - 1];
  const hidden = new Set(edits.hidden);
  const view = resolveStudio(doc, edits).view;
  const remaining = new Map();
  const floors = new Map();
  const candidates = [];

  for (const section of doc.sections) {
    if (section.kind !== "experience" || view.hidden.has(section.id)) continue;
    section.items.forEach((item, roleIndex) => {
      if (view.hidden.has(item.id)) return;
      // Each title inside a grouped job keeps its own floor, so fitting the CV
      // never empties one role to save space for the other.
      const groups = item.roles?.length ? item.roles : [{ key: item.id, bullets: item.bullets }];
      groups.forEach((group, groupIndex) => {
        const visible = group.bullets.filter((bullet) => !view.hidden.has(bullet.id));
        remaining.set(group.key, visible.length);
        floors.set(group.key, Math.min(MIN_ROLE_BULLETS, visible.length));
        visible.forEach((bullet, bulletIndex) => {
          if (edits.use[bullet.id]?.kind === "custom") return;
          candidates.push({
            id: bullet.id,
            item: group.key,
            roleIndex: roleIndex * 10 + groupIndex,
            bulletIndex,
            keywords: bulletShown(bullet, edits).keywords.length,
          });
        });
      });
    });
  }

  candidates.sort((a, b) => a.keywords - b.keywords || b.roleIndex - a.roleIndex || b.bulletIndex - a.bulletIndex);
  const removed = [];
  for (const candidate of candidates) {
    if (removed.length >= target) break;
    if ((remaining.get(candidate.item) ?? 0) <= (floors.get(candidate.item) ?? 0)) continue;
    hidden.add(candidate.id);
    remaining.set(candidate.item, (remaining.get(candidate.item) ?? 1) - 1);
    removed.push(candidate.id);
  }

  return {
    edits: removed.length ? { ...edits, hidden: [...hidden] } : edits,
    removed,
  };
}

/**
 * Word-level diff for the inline before and after view.
 *
 * @param {string} before
 * @param {string} after
 * @returns {{op: "same"|"del"|"ins", text: string}[]}
 */
export function wordDiff(before, after) {
  const tokens = (t) => t.match(/\s+|[,;:](?=\s|$)|[^\s,;:]+|[,;:]/g) ?? [];
  const a = tokens(before);
  const b = tokens(after);
  const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = [];
  const push = (op, text) => {
    const last = out[out.length - 1];
    if (last?.op === op) last.text += text;
    else out.push({ op, text });
  };
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      push("same", a[i]);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) push("del", a[i++]);
    else push("ins", b[j++]);
  }
  while (i < a.length) push("del", a[i++]);
  while (j < b.length) push("ins", b[j++]);
  return readableRuns(out);
}

const SHORT_SAME = 2;

/**
 * A raw word diff of a rewrite interleaves small matches ("the", ",") between
 * changes and reads as noise. Short unchanged stretches between two changes
 * are folded into the change, and each change prints as all removed words,
 * then all inserted words.
 *
 * @param {{op: "same"|"del"|"ins", text: string}[]} parts
 */
function readableRuns(parts) {
  const isShort = (t) => t.trim().split(/\s+/).filter(Boolean).length <= SHORT_SAME;
  const out = [];
  let del = "";
  let ins = "";
  const flush = () => {
    if (del) out.push({ op: "del", text: del });
    // A removed word and the words that replace it are printed as two runs.
    // Without a space at that boundary the runs glue: "thewrites", "read.messy".
    if (del && ins && /\S$/.test(del) && /^\S/.test(ins)) out.push({ op: "same", text: " " });
    if (ins) out.push({ op: "ins", text: ins });
    del = "";
    ins = "";
  };
  parts.forEach((p, k) => {
    if (p.op === "del") del += p.text;
    else if (p.op === "ins") ins += p.text;
    else if (
      (del || ins) &&
      k < parts.length - 1 &&
      isShort(p.text) &&
      ((parts[k - 1]?.op === "del" && parts[k + 1]?.op === "ins") ||
        (parts[k - 1]?.op === "ins" && parts[k + 1]?.op === "del"))
    ) {
      del += p.text;
      ins += p.text;
    } else {
      flush();
      out.push(p);
    }
  });
  flush();
  return out;
}

/** How many earlier edit states Undo can step back through. */
export const UNDO_LIMIT = 30;

/**
 * The undo history after recording `state`: oldest first, so Undo pops the
 * most recent. Past the limit the oldest state is dropped.
 *
 * @param {StudioEdits[]} history
 * @param {StudioEdits} state - The edits from before the change being recorded.
 * @param {number} [limit]
 * @returns {StudioEdits[]}
 */
export function pushUndo(history, state, limit = UNDO_LIMIT) {
  return [...history, state].slice(-limit);
}

/**
 * Cmd+Z or Ctrl+Z steps back. Shift stays out so Cmd+Shift+Z and Ctrl+Shift+Z
 * remain redo. Caps Lock reports Z with shift off, so the letter is folded.
 *
 * @param {{ key?: string, shiftKey?: boolean, metaKey?: boolean, ctrlKey?: boolean }} event
 * @returns {boolean}
 */
export function isStudioUndoKey(event) {
  const key = typeof event?.key === "string" ? event.key.toLowerCase() : "";
  return key === "z" && event.shiftKey !== true && Boolean(event.metaKey || event.ctrlKey);
}

/**
 * Record one edit against the edits on screen now.
 *
 * A wording save can call this after an await. The edits argument has to be
 * the current ones, not the snapshot from when that request started, or Undo
 * drops a hide that happened in between.
 *
 * @param {StudioEdits} current
 * @param {StudioAction} action
 * @param {StudioDoc} doc
 * @param {StudioEdits[]} history
 */
export function applyRecordedEdit(current, action, doc, history) {
  const next = studioReducer(current, action, doc);
  if (next === current) return { edits: current, history, recorded: false };
  return { edits: next, history: pushUndo(history, current), recorded: true };
}
