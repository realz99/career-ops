// The CV Studio edits a tailored CV's HTML in place: these tests drive the
// parser, the edit model, and the renderer the way the page and the API do.

import test from "node:test";
import assert from "node:assert/strict";
import { parseBlocks, renderBlocks, htmlText } from "../../src/lib/cv-studio/html-blocks.mjs";
import { parseBaseCv, reportBaseDocument, reportBasePath } from "../../src/lib/cv-studio/base-cv.mjs";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as cvMarkdown from "../../../lib/cv-markdown.mjs";
import {
  alignBullets,
  buildStudioDoc,
  compactStudioHtml,
  emptyEdits,
  parseEdits,
  applyRecordedEdit,
  isStudioUndoKey,
  migrateStudioEdits,
  pushUndo,
  resolveStudio,
  restoredId,
  studioReducer,
  trimStudioEdits,
  UNDO_LIMIT,
  wordDiff,
} from "../../src/lib/cv-studio/studio.mjs";

test("a report-specific Studio base is used when present, with cv.md as the fallback", () => {
  const root = mkdtempSync(join(tmpdir(), "cv-studio-base-"));
  try {
    const cv = join(root, "cv.md");
    writeFileSync(cv, "# CV\n");
    assert.equal(reportBasePath(root, "42"), cv);
    assert.equal(reportBaseDocument(root, "42"), null, "a report on the cv.md fallback has no base document of its own");

    const dir = join(root, ".career-ops-web", "cv-studio");
    mkdirSync(dir, { recursive: true });
    const base = join(dir, "042-base.md");
    writeFileSync(base, "# BA CV\n");
    assert.equal(reportBasePath(root, "42"), base);
    assert.equal(reportBaseDocument(root, "42"), base, "the tracker row finds the padded base file");
    assert.equal(reportBaseDocument(root, "042"), base, "the padded report number finds the same base file");
    assert.equal(reportBasePath(root, "43"), cv);
    assert.equal(reportBaseDocument(root, "43"), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const HTML = `<html><head><style>.page{}</style></head><body><div class="page">
  <div class="header"><h1>Jordan Rivera</h1></div>
  <div class="section">
    <div class="section-title">Professional Summary</div>
    <div class="summary-text">Applied AI engineer shipping MLOps systems.</div>
  </div>
  <div class="section">
    <div class="section-title">Core Competencies</div>
    <div class="competencies-grid">
      <span class="competency-tag">MLOps</span>
      <span class="competency-tag">Kubernetes</span>
    </div>
  </div>
  <div class="section">
    <div class="section-title">Work Experience</div>
    <div class="job">
  <div class="job-header"><span class="job-company">TechFin Corp</span><span class="job-period">2020-2024</span></div>
  <ul>
    <li>Led MLOps platform team (3 engineers): model registry, feature store</li>
    <li>Designed fraud pipeline on Kafka &amp; Flink</li>
    <li>Mentored new engineers in Python</li>
  </ul>
</div>
    <div class="job">
  <div class="job-header"><span class="job-company">DataStartup Inc</span><span class="job-period">2018-2020</span></div>
  <ul>
    <li>Built NLP pipeline</li>
  </ul>
</div>
  </div>
</div></body></html>`;

const CV_MD = `# Jordan Rivera

## Professional Summary

Full-stack AI engineer building production ML systems.

## Work Experience

### TechFin Corp -- Austin, TX

- Led ML platform team (3 engineers), built model registry and feature store
- Designed fraud pipeline on Kafka & Flink
- Ran the on-call rotation for the model serving stack

### DataStartup Inc -- Remote

- Built NLP pipeline
`;

const KEYWORDS = ["MLOps", "Kubernetes", "Python", "Kafka", "on-call"];
const keywordsIn = (text) => KEYWORDS.filter((k) => text.toLowerCase().includes(k.toLowerCase()));

function studio() {
  const tree = parseBlocks(HTML);
  const base = parseBaseCv(CV_MD, cvMarkdown);
  const items = new Map(tree.sections.flatMap((s) => s.items.map((i) => [i.id, i])));
  const itemText = (id) => (items.get(id).kind === "tag" ? items.get(id).label : "");
  const doc = buildStudioDoc({ tree, base, keywords: KEYWORDS, sourceHash: "h1", keywordsIn, itemText, fixedText: "Jordan Rivera" });
  return { tree, doc };
}

const visibleBullets = (html) => parseBlocks(html).sections.flatMap((s) => s.items.flatMap((i) => i.bullets.map((b) => b.text)));

test("parseBlocks reads sections, entries, and bullets with stable ids", () => {
  const { sections } = parseBlocks(HTML);
  assert.deepEqual(
    sections.map((s) => [s.id, s.kind, s.items.map((i) => `${i.id}:${i.label}:${i.bullets.length}`)]),
    [
      ["s0", "summary", ["s0i0:Professional Summary:1"]],
      ["s1", "competencies", ["s1i0:MLOps:0", "s1i1:Kubernetes:0"]],
      ["s2", "experience", ["s2i0:TechFin Corp:3", "s2i1:DataStartup Inc:1"]],
    ],
  );
  assert.equal(sections[2].items[0].bullets[1].text, "Designed fraud pipeline on Kafka & Flink");
});

test("parseBlocks recognises the Service Desk projects and certifications sections", () => {
  const serviceDesk = `<div class="section">
    <div class="section-title">SELECTED SERVICE IMPROVEMENTS</div>
    <div class="improvements">
      <div class="project"><span class="project-title">Tracked client actions</span><ul><li>Brought actions into one tracker.</li></ul></div>
    </div>
  </div>
  <div class="section">
    <div class="section-title">CERTIFICATIONS</div>
    <div class="cert-item"><span class="cert-title">ITIL Foundation</span><span class="cert-year">2016</span></div>
  </div>`;
  assert.deepEqual(
    parseBlocks(serviceDesk).sections.map((s) => [s.kind, s.items.map((i) => i.label)]),
    [["projects", ["Tracked client actions"]], ["certifications", ["ITIL Foundation"]]],
  );
});

test("rendering with no edits returns the tailored HTML byte for byte", () => {
  const tree = parseBlocks(HTML);
  assert.equal(renderBlocks(tree, { hidden: new Set(), order: {}, text: {} }), HTML);
});

test("parseBaseCv reads the summary and each entry's bullets from cv.md", () => {
  assert.deepEqual(parseBaseCv(CV_MD, cvMarkdown), {
    summary: "Full-stack AI engineer building production ML systems.",
    entries: [
      { company: "TechFin Corp", bullets: ["Led ML platform team (3 engineers), built model registry and feature store", "Designed fraud pipeline on Kafka & Flink", "Ran the on-call rotation for the model serving stack"] },
      { company: "DataStartup Inc", bullets: ["Built NLP pipeline"] },
    ],
  });
});

test("alignBullets pairs rewrites with their originals and leaves the rest unused", () => {
  const result = alignBullets(["Designed fraud pipeline on Kafka", "Something entirely new"], ["Built NLP pipeline", "Designed fraud pipeline on Kafka & Flink"]);
  assert.deepEqual(result.pairs, [1, null]);
  assert.deepEqual(result.unused, [0]);
});

test("each bullet knows its original, its change, and the keywords that drove it", () => {
  const { doc } = studio();
  const techfin = doc.sections[2].items[0];
  assert.deepEqual(
    techfin.bullets.map((b) => [b.change, b.base, b.drivenBy]),
    [
      ["edited", "Led ML platform team (3 engineers), built model registry and feature store", ["MLOps"]],
      ["same", "Designed fraud pipeline on Kafka & Flink", []],
      ["new", null, ["Python"]],
    ],
  );
  assert.deepEqual(techfin.restorable, [{ text: "Ran the on-call rotation for the model serving stack", keywords: ["on-call"] }]);
  assert.equal(doc.sections[0].items[0].bullets[0].base, "Full-stack AI engineer building production ML systems.");
});

test("cmd or ctrl plus z undoes, including caps lock, and shift stays redo", () => {
  assert.equal(isStudioUndoKey({ key: "z", metaKey: true }), true);
  assert.equal(isStudioUndoKey({ key: "z", ctrlKey: true }), true);
  assert.equal(isStudioUndoKey({ key: "Z", metaKey: true, shiftKey: false }), true);
  assert.equal(isStudioUndoKey({ key: "Z", ctrlKey: true, shiftKey: false }), true);
  assert.equal(isStudioUndoKey({ key: "z", metaKey: true, shiftKey: true }), false);
  assert.equal(isStudioUndoKey({ key: "Z", ctrlKey: true, shiftKey: true }), false);
  assert.equal(isStudioUndoKey({ key: "z" }), false);
  assert.equal(isStudioUndoKey({ key: "y", metaKey: true }), false);
  assert.equal(isStudioUndoKey(null), false);
});

test("the undo history keeps the last 30 states in order and drops the oldest", () => {
  const states = Array.from({ length: 31 }, (_, i) => emptyEdits(`h${i}`));
  let history = [];
  for (const state of states) history = pushUndo(history, state);
  assert.equal(history.length, UNDO_LIMIT);
  assert.equal(UNDO_LIMIT, 30);
  assert.deepEqual(history.map((e) => e.sourceHash), states.slice(1).map((e) => e.sourceHash));
  assert.equal(history.at(-1), states.at(-1));
  assert.deepEqual(pushUndo([states[0]], states[1], 1), [states[1]]);
});

test("a wording change recorded after a hide still undoes to the hidden CV", () => {
  const { doc } = studio();
  const before = emptyEdits("h1");
  const hide = applyRecordedEdit(before, { type: "toggle", id: "s2i0b2" }, doc, []);
  const wording = applyRecordedEdit(hide.edits, { type: "use", id: "s2i0b0", use: { kind: "base" } }, doc, hide.history);
  assert.ok(wording.edits.hidden.includes("s2i0b2"));
  assert.equal(wording.edits.use.s2i0b0.kind, "base");
  const undone = wording.history.at(-1);
  assert.ok(undone.hidden.includes("s2i0b2"));
  assert.equal(undone.use.s2i0b0, undefined);
});

test("clicking the wording that is already selected records nothing", () => {
  const { doc } = studio();
  const before = emptyEdits("h1");
  const first = applyRecordedEdit(before, { type: "use", id: "s2i0b0", use: { kind: "base" } }, doc, []);
  assert.equal(first.recorded, true);
  const again = applyRecordedEdit(first.edits, { type: "use", id: "s2i0b0", use: { kind: "base" } }, doc, first.history);
  assert.equal(again.recorded, false);
  assert.equal(again.edits, first.edits);
  assert.equal(again.history, first.history);
  assert.equal(again.history.at(-1).use.s2i0b0, undefined);
  const custom = applyRecordedEdit(first.edits, { type: "use", id: "s2i0b0", use: { kind: "custom", text: "Led the model registry", keywords: ["MLOps"] } }, doc, first.history);
  assert.equal(custom.recorded, true);
  const sameCustom = applyRecordedEdit(custom.edits, { type: "use", id: "s2i0b0", use: { kind: "custom", text: "Led the model registry", keywords: ["MLOps"] } }, doc, custom.history);
  assert.equal(sameCustom.recorded, false);
  assert.equal(sameCustom.history, custom.history);
});

test("clicking the selected preset or resetting an untouched CV records nothing", () => {
  const { doc } = studio();
  const before = emptyEdits("h1");
  const sameLength = applyRecordedEdit(before, { type: "preset", preset: { length: "full" } }, doc, []);
  assert.equal(sameLength.recorded, false);
  assert.equal(sameLength.edits, before);
  const sameTone = applyRecordedEdit(before, { type: "preset", preset: { tone: "tailored" } }, doc, []);
  assert.equal(sameTone.recorded, false);
  const reset = applyRecordedEdit(before, { type: "reset" }, doc, []);
  assert.equal(reset.recorded, false);
  assert.equal(reset.edits, before);

  const onePage = applyRecordedEdit(before, { type: "preset", preset: { length: "one-page" } }, doc, []);
  assert.equal(onePage.recorded, true);
  const again = applyRecordedEdit(onePage.edits, { type: "preset", preset: { length: "one-page" } }, doc, onePage.history);
  assert.equal(again.recorded, false);
  assert.equal(again.history, onePage.history);
  const cleared = applyRecordedEdit(onePage.edits, { type: "reset" }, doc, onePage.history);
  assert.equal(cleared.recorded, true);
  assert.deepEqual(cleared.edits.preset, { length: "full", tone: "tailored" });
});

test("a wording change after undo is recorded against the restored CV", () => {
  const { doc } = studio();
  const before = emptyEdits("h1");
  const hide = applyRecordedEdit(before, { type: "toggle", id: "s2i0b2" }, doc, []);
  const restored = hide.history.at(-1);
  const history = hide.history.slice(0, -1);
  const wording = applyRecordedEdit(restored, { type: "use", id: "s2i0b0", use: { kind: "base" } }, doc, history);
  assert.equal(wording.history.at(-1), restored);
  assert.deepEqual(wording.edits.hidden, []);
  const undone = studioReducer(wording.edits, { type: "replace", edits: wording.history.at(-1) }, doc);
  assert.equal(undone, restored);
  assert.deepEqual(undone.hidden, []);
});

test("undo puts back the edits from before a hide", () => {
  const { doc } = studio();
  const before = emptyEdits("h1");
  const hidden = studioReducer(before, { type: "toggle", id: "s2i0b2" }, doc);
  assert.ok(hidden.hidden.includes("s2i0b2"));
  assert.deepEqual(studioReducer(hidden, { type: "replace", edits: before }, doc), before);
});

test("using the original wording, hiding, and restoring change the render and the coverage", () => {
  const { tree, doc } = studio();
  let edits = emptyEdits("h1");
  assert.deepEqual(resolveStudio(doc, edits).coverage, { present: ["MLOps", "Kubernetes", "Python", "Kafka"], missing: ["on-call"], pct: 80 });

  edits = studioReducer(edits, { type: "use", id: "s2i0b0", use: { kind: "base" } }, doc);
  edits = studioReducer(edits, { type: "toggle", id: "s2i0b2" }, doc);
  edits = studioReducer(edits, { type: "restore", item: "s2i0", index: 0 }, doc);
  edits = studioReducer(edits, { type: "toggle", id: "s1i1" }, doc);
  const { view, added, coverage } = resolveStudio(doc, edits);
  const html = renderBlocks(tree, view, { added });

  assert.deepEqual(visibleBullets(html), [
    "Applied AI engineer shipping MLOps systems.",
    "Led ML platform team (3 engineers), built model registry and feature store",
    "Designed fraud pipeline on Kafka & Flink",
    "Ran the on-call rotation for the model serving stack",
    "Built NLP pipeline",
  ]);
  assert.equal(htmlText(html).includes("Kubernetes"), false);
  assert.deepEqual(coverage, { present: ["MLOps", "Kafka", "on-call"], missing: ["Kubernetes", "Python"], pct: 60 });
});

test("page-budget trimming keeps generated ATS bullets and three bullets in every established role", () => {
  const { doc: baseDoc } = studio();
  const doc = {
    ...baseDoc,
    sections: baseDoc.sections.map((section) => section.kind !== "experience" ? section : {
      ...section,
      items: section.items.map((item, role) => ({
        ...item,
        bullets: [...item.bullets, ...Array.from({ length: role === 0 ? 2 : 4 }, (_, i) => ({ ...item.bullets[0], id: `${item.id}extra${i}` }))],
      })),
    }),
  };
  const edits = studioReducer(emptyEdits("h1"), {
    type: "use",
    id: "s2i0b2",
    use: { kind: "custom", text: "Applied Python analysis to the delivery evidence.", keywords: ["Python"] },
  }, doc);
  const trimmed = trimStudioEdits(doc, edits, 1);
  assert.equal(trimmed.removed.length, 2);
  assert.equal(trimmed.edits.hidden.includes("s2i0b2"), false);
  const view = resolveStudio(doc, trimmed.edits).view;
  for (const item of doc.sections.find((section) => section.kind === "experience").items) {
    assert.ok(item.bullets.filter((bullet) => !view.hidden.has(bullet.id)).length >= 3);
  }
});

test("compact print density is appended after template styles without changing the source HTML", () => {
  const compact = compactStudioHtml(HTML, 2);
  assert.match(compact, /data-cv-studio-density="2"/);
  assert.match(compact, /@media print/);
  assert.match(compact, /--job-break-inside: auto/);
  assert.ok(compact.indexOf("data-cv-studio-density") > compact.indexOf("\.page\{\}"));
  assert.equal(HTML.includes("data-cv-studio-density"), false);
});

test("moving a bullet reorders it in the render", () => {
  const { tree, doc } = studio();
  const siblings = ["s2i0b0", "s2i0b1", "s2i0b2"];
  const edits = studioReducer(emptyEdits("h1"), { type: "move", parent: "s2i0", id: "s2i0b2", by: -1, siblings }, doc);
  assert.deepEqual(edits.order, { s2i0: ["s2i0b0", "s2i0b2", "s2i0b1"] });
  const { view, added } = resolveStudio(doc, edits);
  assert.deepEqual(visibleBullets(renderBlocks(tree, view, { added })).slice(1, 4), [
    "Led MLOps platform team (3 engineers): model registry, feature store",
    "Mentored new engineers in Python",
    "Designed fraud pipeline on Kafka & Flink",
  ]);
});

// #7343: an added-back bullet used to be pinned after the tailored ones, in the
// editor and in the PDF, because it was never part of the item's order.
test("an added-back bullet moves among the tailored bullets, in the render too", () => {
  const { tree, doc } = studio();
  const id = restoredId("s2i0", 0);
  const siblings = ["s2i0b0", "s2i0b1", "s2i0b2", id];
  let edits = studioReducer(emptyEdits("h1"), { type: "restore", item: "s2i0", index: 0 }, doc);
  edits = studioReducer(edits, { type: "move", parent: "s2i0", id, by: -1, siblings }, doc);
  edits = studioReducer(edits, { type: "move", parent: "s2i0", id, by: -1, siblings: edits.order.s2i0 }, doc);
  assert.deepEqual(edits.order.s2i0, ["s2i0b0", id, "s2i0b1", "s2i0b2"]);

  const { view, added } = resolveStudio(doc, edits);
  assert.deepEqual(added, { s2i0: [{ id, text: "Ran the on-call rotation for the model serving stack" }] });
  const html = renderBlocks(tree, view, { added });
  assert.deepEqual(visibleBullets(html).slice(1, 5), [
    "Led MLOps platform team (3 engineers): model registry, feature store",
    "Ran the on-call rotation for the model serving stack",
    "Designed fraud pipeline on Kafka & Flink",
    "Mentored new engineers in Python",
  ]);
  assert.match(html, /<li>Led MLOps[^\n]*<\/li>\n {4}<li>Ran the on-call/, "the added bullet reuses the list's own spacing");
});

test("an added-back bullet with no saved position still lands after the tailored bullets", () => {
  const { tree, doc } = studio();
  const edits = studioReducer(emptyEdits("h1"), { type: "restore", item: "s2i0", index: 0 }, doc);
  const { view, added } = resolveStudio(doc, edits);
  assert.equal(visibleBullets(renderBlocks(tree, view, { added }))[4], "Ran the on-call rotation for the model serving stack");
});

test("removing an added-back bullet drops it from the order, so moves stay one click", () => {
  const { doc } = studio();
  const id = restoredId("s2i0", 0);
  let edits = studioReducer(emptyEdits("h1"), { type: "restore", item: "s2i0", index: 0 }, doc);
  edits = studioReducer(edits, { type: "move", parent: "s2i0", id, by: -1, siblings: ["s2i0b0", "s2i0b1", "s2i0b2", id] }, doc);
  edits = studioReducer(edits, { type: "unrestore", item: "s2i0", index: 0 }, doc);
  assert.deepEqual(edits.order.s2i0, ["s2i0b0", "s2i0b1", "s2i0b2"]);

  // An order saved before this fix can still name the removed bullet; a move skips it.
  const stale = { ...emptyEdits("h1"), order: { s2i0: ["s2i0b0", "s2i0b1", id, "s2i0b2"] } };
  const moved = studioReducer(stale, { type: "move", parent: "s2i0", id: "s2i0b2", by: -1, siblings: ["s2i0b0", "s2i0b1", "s2i0b2"] }, doc);
  assert.deepEqual(moved.order.s2i0, ["s2i0b0", "s2i0b2", "s2i0b1"]);
});

test("an added-back bullet can follow an entry's only tailored bullet", () => {
  const tree = parseBlocks(HTML);
  const item = tree.sections[2].items[1];
  const view = { hidden: new Set(), order: { [item.id]: ["x", item.bullets[0].id] }, text: {} };
  const out = renderBlocks(tree, view, { added: { [item.id]: [{ id: "x", text: "Shipped <the> thing" }] } });
  assert.deepEqual(parseBlocks(out).sections[2].items[1].bullets.map((b) => b.text), ["Shipped <the> thing", "Built NLP pipeline"]);
  assert.match(out, /<li>Shipped &lt;the&gt; thing<\/li>\n {4}<li>Built NLP pipeline<\/li>/);
});

test("the one-page preset hides trailing bullets until the user shows one again", () => {
  const { doc } = studio();
  const onePage = studioReducer(emptyEdits("h1"), { type: "preset", preset: { length: "one-page" } }, doc);
  assert.deepEqual([...resolveStudio(doc, onePage).view.hidden], []);
  const big = { ...doc, sections: doc.sections.map((s) => (s.kind === "experience" ? { ...s, items: s.items.map((i, k) => (k === 1 ? { ...i, bullets: [...i.bullets, { ...i.bullets[0], id: "x1" }, { ...i.bullets[0], id: "x2" }] } : i)) } : s)) };
  assert.deepEqual([...resolveStudio(big, onePage).view.hidden], ["x2"]);
  const shown = studioReducer(onePage, { type: "toggle", id: "x2" }, big);
  assert.deepEqual([...resolveStudio(big, shown).view.hidden], []);
  const full = studioReducer(onePage, { type: "preset", preset: { length: "full" } }, big);
  assert.deepEqual([...resolveStudio(big, full).view.hidden], []);
});

test("the conservative tone keeps originals only where the tailor rewrote heavily", () => {
  const { doc } = studio();
  const edits = studioReducer(emptyEdits("h1"), { type: "preset", preset: { tone: "conservative" } }, doc);
  assert.deepEqual(resolveStudio(doc, edits).view.text, {
    s0i0b0: "Full-stack AI engineer building production ML systems.",
  });
  assert.equal(doc.sections[2].items[0].bullets[0].change, "edited", "a light rewrite keeps its tailored wording");
});

test("edits saved against another version of the CV are dropped, not misapplied", () => {
  const saved = { ...emptyEdits("old"), hidden: ["s2i0b0"] };
  assert.deepEqual(parseEdits(saved, "new"), { edits: emptyEdits("new"), stale: true });
  assert.deepEqual(parseEdits(saved, "old").edits.hidden, ["s2i0b0"]);
  assert.deepEqual(parseEdits({ v: 1, sourceHash: "old", use: { a: { kind: "custom" }, b: { kind: "base" } } }, "old").edits.use, { b: { kind: "base" } });
});

test("an inserted role is saved in the edit model, rendered after its job, and counted in coverage", () => {
  const { tree, doc } = studio();
  const role = {
    id: "added-evaluation-lead",
    sectionId: "s2",
    after: "s2i0",
    company: "TechFin Corp",
    role: "Evaluation Lead",
    period: "2020-2024",
    bullets: ["Developed evaluation frameworks for delivery programmes and assessed adoption."],
    keywords: ["on-call"],
  };
  const edits = studioReducer(emptyEdits("h1"), { type: "addRole", role }, doc);
  assert.deepEqual(edits.addedRoles, [role]);

  const { view, added, roles, coverage } = resolveStudio(doc, edits);
  assert.deepEqual(roles, { s2: [role] });
  assert.deepEqual(coverage, { present: ["MLOps", "Kubernetes", "Python", "Kafka", "on-call"], missing: [], pct: 100 });

  const html = renderBlocks(tree, view, { added, roles });
  const parsed = parseBlocks(html);
  const experience = parsed.sections[2].items;
  assert.equal(experience.length, 3);
  assert.equal(experience[1].label, "TechFin Corp");
  assert.equal(experience[1].role, "Evaluation Lead");
  assert.equal(experience[1].period, "2020-2024");
  assert.deepEqual(experience[1].bullets.map((bullet) => bullet.text), ["Developed evaluation frameworks for delivery programmes and assessed adoption."]);

  const removed = studioReducer(edits, { type: "removeRole", id: role.id }, doc);
  assert.deepEqual(removed.addedRoles, []);
  assert.equal(studioReducer(removed, { type: "removeRole", id: "missing" }, doc), removed);
});

test("an inserted role that repeats an existing job folds into that job instead of duplicating it", () => {
  const html = `<html><body><div class="section"><div class="section-title">Work Experience</div><div class="job"><div class="job-header"><span class="job-company">Rhics IT Management Consultancy</span><span class="job-period">March 2020 - Present</span></div><div class="job-role">Senior Business Analyst</div><ul><li>Ran discovery</li></ul></div></div></body></html>`;
  const tree = parseBlocks(html);
  const role = {
    id: "coverage-0-duplicate",
    sectionId: "s0",
    after: "s0i0",
    company: "Rhics IT Management Consultancy",
    role: "Senior Business Analyst",
    period: "March 2020 - Present",
    bullets: ["Reported service performance for the platform team."],
  };
  const parsed = parseBlocks(renderBlocks(tree, { hidden: new Set(), order: {}, text: {} }, { roles: { s0: [role] } }));
  const experience = parsed.sections[0].items;

  assert.equal(experience.length, 1, "the repeated job is not a second block");
  assert.deepEqual(experience[0].bullets.map((bullet) => bullet.text), ["Ran discovery", "Reported service performance for the platform team."]);
});

test("two repeated coverage roles fold into one job without restating its tasks", () => {
  const html = `<html><body><div class="section"><div class="section-title">Work Experience</div><div class="job"><div class="job-header"><span class="job-company">Rhics IT Management Consultancy</span><span class="job-period">March 2020 - Present</span></div><div class="job-role">Senior Business Analyst</div><ul><li>Used Python, SQL and Excel to investigate data-quality issues and analyse large datasets.</li><li>Prepared requirements and process flows for milestone reviews.</li></ul></div></div></body></html>`;
  const tree = parseBlocks(html);
  const roles = {
    s0: [
      {
        id: "coverage-0-duplicate",
        sectionId: "s0",
        after: "s0i0",
        company: "Rhics IT Management Consultancy",
        role: "Senior Business Analyst",
        period: "March 2020 - Present",
        bullets: [
          "Used Python, SQL and Excel to investigate data-quality issues and analyse large datasets.",
          "Carried out cyber security tasks for client work and applied information-assurance controls.",
        ],
      },
      {
        id: "coverage-1-duplicate",
        sectionId: "s0",
        after: "s0i0",
        company: "Rhics IT Management Consultancy",
        role: "Senior Business Analyst",
        period: "March 2020 - Present",
        bullets: [
          "Prepared requirements and process flows for milestone reviews and sign-off.",
          "Carried out cyber security tasks for client work and applied information-assurance controls.",
        ],
      },
    ],
  };
  const parsed = parseBlocks(renderBlocks(tree, { hidden: new Set(), order: {}, text: {} }, { roles }));
  const experience = parsed.sections[0].items;

  assert.equal(experience.length, 1, "both repeated jobs fold into the one real block");
  const bullets = experience[0].bullets.map((bullet) => bullet.text);
  assert.equal(bullets.length, 3, "only the genuinely new task is appended; paraphrases and repeats are not");
  assert.equal(bullets.filter((text) => /data-quality issues/i.test(text)).length, 1);
  assert.equal(bullets.filter((text) => /cyber security tasks/i.test(text)).length, 1);
});

test("an inserted role escapes HTML and stays out of coverage when its section is hidden", () => {
  const { tree, doc } = studio();
  const role = {
    id: "added-escaped",
    sectionId: "s2",
    after: "s2i0",
    company: "TechFin <script> Corp",
    role: "Evaluation & Research Lead",
    period: "2020-2024",
    bullets: ["Assessed <b>adoption</b> and benefits realisation."],
    keywords: ["on-call"],
  };
  let edits = studioReducer(emptyEdits("h1"), { type: "addRole", role }, doc);
  let resolved = resolveStudio(doc, edits);
  const html = renderBlocks(tree, resolved.view, { added: resolved.added, roles: resolved.roles });
  assert.equal(html.includes("<script>"), false);
  assert.match(html, /TechFin &lt;script&gt; Corp/);
  assert.match(html, /Evaluation &amp; Research Lead/);
  assert.match(html, /Assessed &lt;b&gt;adoption&lt;\/b&gt; and benefits realisation\./);

  edits = studioReducer(edits, { type: "toggle", id: "s2" }, doc);
  resolved = resolveStudio(doc, edits);
  assert.deepEqual(resolved.roles, {});
  assert.deepEqual(resolved.coverage.missing, ["Python", "Kafka", "on-call"]);
});

test("a role after a hidden job stays in the rendered CV instead of vanishing", () => {
  const { tree, doc } = studio();
  const role = {
    id: "added-after-hidden",
    sectionId: "s2",
    after: "s2i0",
    company: "TechFin Corp",
    role: "Evaluation Lead",
    period: "2020-2024",
    bullets: ["Developed evaluation frameworks for delivery programmes."],
    keywords: ["on-call"],
  };
  const edits = studioReducer(emptyEdits("h1"), { type: "addRole", role }, doc);
  const hidden = studioReducer(edits, { type: "toggle", id: "s2i0" }, doc);
  const resolved = resolveStudio(doc, hidden);
  assert.equal(resolved.view.hidden.has("s2i0"), true);
  assert.deepEqual(resolved.roles, { s2: [role] });
  assert.equal(resolved.coverage.present.includes("on-call"), true);
  const parsed = parseBlocks(renderBlocks(tree, resolved.view, { added: resolved.added, roles: resolved.roles }));
  const experience = parsed.sections[2].items;
  assert.equal(experience.length, 2);
  assert.equal(experience[0].label, "DataStartup Inc");
  assert.equal(experience[1].label, "TechFin Corp");
  assert.equal(experience[1].role, "Evaluation Lead");
});

test("parseEdits keeps valid inserted roles, drops malformed ones, and defaults the list", () => {
  const raw = {
    ...emptyEdits("h1"),
    addedRoles: [
      { id: "r1", sectionId: "s2", after: "s2i0", company: "Example", role: "Analyst", period: "2020", bullets: ["Did work"], keywords: ["SQL"] },
      { id: "r1", sectionId: "s2", company: "Duplicate", role: "Analyst" },
      { id: "r3", sectionId: "s2", company: "", role: "Missing employer" },
      { id: "r4", sectionId: "s2", company: "Example", role: "Analyst", bullets: ["ok", 7, ""] },
      { id: "r5", sectionId: "s2", company: "Example", role: "No tasks" },
    ],
  };
  const { edits } = parseEdits(raw, "h1");
  assert.deepEqual(edits.addedRoles.map((role) => role.id), ["r1", "r4"]);
  assert.deepEqual(edits.addedRoles[1].bullets, ["ok"]);
  assert.deepEqual(parseEdits({ v: 1, sourceHash: "h1" }, "h1").edits.addedRoles, []);
});

test("saved edits recover onto surviving ids after a CV regeneration", () => {
  const { doc } = studio();
  const old = {
    ...emptyEdits("old-hash"),
    use: {
      s2i0b0: { kind: "custom", text: "Coordinate recovered delivery work.", keywords: ["MLOps"] },
      gone: { kind: "custom", text: "This anchor no longer exists.", keywords: [] },
    },
    hidden: ["s2i0b1", "gone"],
    addedRoles: [{
      id: "recovered-role",
      sectionId: "s2",
      after: "s2i0",
      company: "TechFin Corp",
      role: "Delivery Lead",
      period: "2020-2024",
      bullets: ["Led delivery work.", "Assessed delivery work."],
      keywords: ["MLOps"],
    }],
  };
  const migrated = migrateStudioEdits(old, doc);
  assert.equal(migrated.sourceHash, "h1");
  assert.deepEqual(Object.keys(migrated.use), ["s2i0b0"]);
  assert.deepEqual(migrated.hidden, ["s2i0b1"]);
  assert.equal(migrated.addedRoles.length, 1);
  assert.equal(migrated.addedRoles[0].id, "recovered-role");
  assert.equal(migrateStudioEdits({ ...old, use: {}, hidden: [], addedRoles: [] }, doc), null);
});

test("wordDiff marks removed and inserted words and keeps a space between the runs", () => {
  assert.deepEqual(wordDiff("Led ML platform team", "Led MLOps platform team"), [
    { op: "same", text: "Led " },
    { op: "del", text: "ML" },
    { op: "same", text: " " },
    { op: "ins", text: "MLOps" },
    { op: "same", text: " platform team" },
  ]);
});

test("wordDiff does not glue a rewritten sentence", () => {
  const parts = wordDiff(
    "Coordinator who keeps a weekly review on time and writes the notes people actually read.",
    "Coordinator who keeps a weekly review on time, writes stakeholder updates, and turns a messy board into release notes people finish.",
  );
  const shown = parts.map((part) => part.text).join("");
  assert.equal(shown.includes("thewrites"), false);
  assert.equal(shown.includes("read.messy"), false);
  assert.match(shown, /the writes/);
  assert.match(shown, /read\. messy/);
});

test("htmlText collapses nested tag shapes so no live tag remains", () => {
  assert.equal(htmlText("<scr<script>ipt>alert(1)</script>"), "alert(1)");
  assert.equal(htmlText("<style>a{}</style>body"), "a{}body");
  assert.equal(htmlText("<style>a{}</style>body").includes("<"), false);
});

test("parseEdits fills missing custom.keywords so shown.keywords.forEach cannot throw", () => {
  const raw = { v: 1, sourceHash: "h1", use: { s0i0b0: { kind: "custom", text: "rewrote" } } };
  const { edits } = parseEdits(raw, "h1");
  assert.deepEqual(edits.use.s0i0b0, { kind: "custom", text: "rewrote", keywords: [] });
});

test("parseEdits returns null for a body that is not a v1 edits object", () => {
  assert.equal(parseEdits({}, "h1"), null);
  assert.equal(parseEdits(undefined, "h1"), null);
  assert.equal(parseEdits({ v: 1, hidden: ["s2i0b0"] }, "h1"), null);
  assert.deepEqual(parseEdits({ v: 1, sourceHash: "h1" }, "h1"), { edits: emptyEdits("h1"), stale: false });
});

test("a summary section whose summary-text is not a div parses with no items", () => {
  const html = HTML.replace('<div class="summary-text">Applied AI engineer shipping MLOps systems.</div>', '<p class="summary-text">Applied AI engineer shipping MLOps systems.</p>');
  const summary = parseBlocks(html).sections[0];
  assert.equal(summary.title, "Professional Summary");
  assert.equal(summary.kind, "summary");
  assert.deepEqual(summary.items, []);
});

test("hiding a whole section drops it from the render and from the coverage", () => {
  const { tree, doc } = studio();
  const edits = studioReducer(emptyEdits("h1"), { type: "toggle", id: "s1" }, doc);
  const { view, added, coverage } = resolveStudio(doc, edits);
  const text = htmlText(renderBlocks(tree, view, { added }));
  assert.equal(text.includes("Core Competencies"), false);
  assert.equal(text.includes("Kubernetes"), false);
  assert.deepEqual(coverage.missing, ["Kubernetes", "on-call"]);
});

test("an entry the tailor left without bullets offers no base bullets to restore", () => {
  const html = HTML.replace(/<ul>\s*<li>Built NLP pipeline<\/li>\s*<\/ul>/, "");
  const tree = parseBlocks(html);
  const base = parseBaseCv(CV_MD, cvMarkdown);
  const doc = buildStudioDoc({ tree, base, keywords: KEYWORDS, sourceHash: "h1", keywordsIn, itemText: () => "", fixedText: "" });
  const entry = doc.sections[2].items[1];
  assert.equal(entry.label.includes("DataStartup"), true);
  assert.deepEqual(entry.bullets, []);
  assert.deepEqual(entry.restorable, []);
});

test("wordDiff keeps a trailing comma apart from its word", () => {
  assert.deepEqual(wordDiff("Built the feature store", "Built the feature store, model monitoring"), [
    { op: "same", text: "Built the feature store" },
    { op: "ins", text: ", model monitoring" },
  ]);
});

test("wordDiff folds a short unchanged run only when it sits between a deletion and an insertion", () => {
  assert.deepEqual(wordDiff("built internal MLOps tooling: model registry", "as technical lead, mentoring the model registry"), [
    { op: "del", text: "built internal MLOps tooling:" },
    { op: "same", text: " " },
    { op: "ins", text: "as technical lead, mentoring" },
    { op: "same", text: " " },
    { op: "ins", text: "the " },
    { op: "same", text: "model registry" },
  ]);
});

test("wordDiff keeps a short unchanged run between two insertions out of both change runs", () => {
  assert.deepEqual(wordDiff("alpha gamma", "alpha beta, gamma delta"), [
    { op: "same", text: "alpha " },
    { op: "ins", text: "beta, " },
    { op: "same", text: "gamma" },
    { op: "ins", text: " delta" },
  ]);
});
