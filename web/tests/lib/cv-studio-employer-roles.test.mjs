// A grouped job (a promotion at one employer) is one CV block but two roles.
// The Studio must show each role's tasks separately, so reordering or
// restoring a bullet can never move it under the other title in the PDF.

import test from "node:test";
import assert from "node:assert/strict";
import { parseBlocks, renderBlocks } from "../../src/lib/cv-studio/html-blocks.mjs";
import { parseBaseCv } from "../../src/lib/cv-studio/base-cv.mjs";
import * as cvMarkdown from "../../../lib/cv-markdown.mjs";
import {
  buildStudioDoc,
  emptyEdits,
  migrateStudioEdits,
  resolveStudio,
  studioReducer,
} from "../../src/lib/cv-studio/studio.mjs";

const HTML = `<html><body>
<div class="section">
  <div class="section-title">WORK EXPERIENCE</div>
  <div class="job">
    <div class="job-company">Rhics Consulting</div>
    <div class="job-location">London, UK</div>
    <div class="job-role">Senior Service Desk Analyst</div>
    <div class="job-period">Sept 2023 - Present</div>
    <ul>
      <li>Support hiring teams on Saha Talent.</li>
      <li>Manage the 2nd line queue across NHS accounts.</li>
      <li>Take ownership of complex complaints.</li>
    </ul>
    <div class="job-role">MSP Customer Support Lead</div>
    <div class="job-period">Sept 2019 - Aug 2023</div>
    <ul>
      <li>Provided phone and email support to NHS users.</li>
      <li>Resolved locked accounts and MFA failures.</li>
      <li>Wrote quick-reference guides for common changes.</li>
    </ul>
  </div>
  <div class="job">
    <div class="job-company">Capgemini</div>
    <div class="job-location">London, UK</div>
    <div class="job-role">Business Analyst</div>
    <div class="job-period">Jan 2017 - Jan 2020</div>
    <ul><li>Gathered business requirements.</li></ul>
  </div>
</div>
</body></html>`;

const CV_MD = `# CV — Test Candidate

## Work Experience

### Rhics Consulting — London

**Senior Service Desk Analyst**
Sept 2023 - Present

- Support hiring teams on Saha Talent.
- Manage the 2nd line queue across NHS accounts.
- Take ownership of complex complaints.
- Coach analysts through difficult cases.

### Rhics Consulting — London

**MSP Customer Support Lead**
Sept 2019 - Aug 2023

- Provided phone and email support to NHS users.
- Resolved locked accounts and MFA failures.
- Wrote quick-reference guides for common changes.
- Handed over open incidents between shifts.

### Capgemini — London

**Business Analyst**
Jan 2017 - Jan 2020

- Gathered business requirements.
`;

const ROLE_1 = "s0i0~r0";
const ROLE_2 = "s0i0~r1";

function studio() {
  const tree = parseBlocks(HTML);
  const base = parseBaseCv(CV_MD, cvMarkdown);
  const items = new Map(tree.sections.flatMap((section) => section.items.map((item) => [item.id, item])));
  const itemText = (id) => items.get(id)?.label ?? "";
  const doc = buildStudioDoc({ tree, base, keywords: [], sourceHash: "h1", keywordsIn: () => [], itemText, fixedText: "Test Candidate" });
  return { tree, doc };
}

test("a grouped job keeps one block with two separately addressable roles", () => {
  const item = parseBlocks(HTML).sections[0].items[0];
  assert.equal(item.label, "Rhics Consulting", "the block still names one employer");
  assert.deepEqual(item.roles.map((role) => [role.key, role.title, role.period]), [
    [ROLE_1, "Senior Service Desk Analyst", "Sept 2023 - Present"],
    [ROLE_2, "MSP Customer Support Lead", "Sept 2019 - Aug 2023"],
  ]);
  assert.deepEqual(item.roles.map((role) => role.bullets.map((bullet) => bullet.id)), [
    ["s0i0b0", "s0i0b1", "s0i0b2"],
    ["s0i0b3", "s0i0b4", "s0i0b5"],
  ]);
  assert.equal(item.bullets.length, 6);
});

test("a header-first template still gives each role its own dates", () => {
  const headerFirst = `<html><body><div class="section">
    <div class="section-title">Work Experience</div>
    <div class="job">
      <div class="job-header"><span class="job-company">Rhics Consulting</span><span class="job-period">Sept 2023 - Present</span></div>
      <div class="job-role">Senior Service Desk Analyst</div>
      <div class="job-location">London, UK</div>
      <ul><li>Support hiring teams on Saha Talent.</li></ul>
      <div class="job-header"><span class="job-period">Sept 2019 - Aug 2023</span></div>
      <div class="job-role">MSP Customer Support Lead</div>
      <ul><li>Provided phone and email support to NHS users.</li></ul>
    </div>
  </div></body></html>`;
  const item = parseBlocks(headerFirst).sections[0].items[0];
  assert.deepEqual(item.roles.map((role) => [role.title, role.period]), [
    ["Senior Service Desk Analyst", "Sept 2023 - Present"],
    ["MSP Customer Support Lead", "Sept 2019 - Aug 2023"],
  ]);
});

test("a role inserted without dates still folds into the matching title", () => {
  const { tree } = studio();
  const inserted = {
    id: "typed-msp",
    sectionId: "s0",
    after: "s0i0",
    company: "Rhics Consulting",
    role: "MSP Customer Support Lead",
    period: "",
    bullets: ["Handed over open incidents between shifts."],
  };
  const rendered = parseBlocks(renderBlocks(tree, { hidden: new Set(), order: {}, text: {} }, { roles: { s0: [inserted] } }));
  assert.equal(rendered.sections[0].items.length, 2, "no second employer block");
  assert.equal(rendered.sections[0].items[0].roles[1].bullets.at(-1).text, "Handed over open incidents between shifts.");
});

test("an inserted role matching the older title folds into that role, not a new block", () => {
  const { tree } = studio();
  const inserted = {
    id: "coverage-msp",
    sectionId: "s0",
    after: "s0i0",
    company: "Rhics Consulting",
    role: "MSP Customer Support Lead",
    period: "Sept 2019 - Aug 2023",
    bullets: ["Handed over open incidents between shifts."],
  };
  const rendered = parseBlocks(renderBlocks(tree, { hidden: new Set(), order: {}, text: {} }, { roles: { s0: [inserted] } }));
  const jobs = rendered.sections[0].items;
  assert.equal(jobs.length, 2, "the older title does not start a third job block");
  assert.equal(jobs[0].roles[1].bullets.at(-1).text, "Handed over open incidents between shifts.");
  assert.deepEqual(jobs[0].roles.map((role) => role.bullets.length), [3, 4], "the task lands under the older title, not the newer one");
});

test("reordering a role's bullets never moves one under the other title", () => {
  const { tree } = studio();
  const order = { [ROLE_1]: ["s0i0b1", "s0i0b0", "s0i0b2"] };
  const html = renderBlocks(tree, { hidden: new Set(), order, text: {} });
  const item = parseBlocks(html).sections[0].items[0];
  assert.deepEqual(item.roles[0].bullets.map((bullet) => bullet.text), [
    "Manage the 2nd line queue across NHS accounts.",
    "Support hiring teams on Saha Talent.",
    "Take ownership of complex complaints.",
  ]);
  assert.deepEqual(item.roles[1].bullets.map((bullet) => bullet.text), [
    "Provided phone and email support to NHS users.",
    "Resolved locked accounts and MFA failures.",
    "Wrote quick-reference guides for common changes.",
  ], "the second role keeps its own tasks and order");
});

test("a bullet added back to the older role lands in that role's list", () => {
  const { tree, doc } = studio();
  const item = doc.sections[0].items[0];
  const dropped = item.restorable.findIndex((entry) => entry.text === "Handed over open incidents between shifts.");
  assert.ok(dropped >= 0, "the older role's dropped bullet is restorable");
  assert.equal(item.restorable[dropped].role, ROLE_2, "it is tied to the role it came from");

  const edits = studioReducer(emptyEdits("h1"), { type: "restore", item: item.id, index: dropped }, doc);
  const { view, added } = resolveStudio(doc, edits);
  assert.deepEqual(added[item.id].map((row) => row.role), [ROLE_2]);

  const rendered = parseBlocks(renderBlocks(tree, view, { added })).sections[0].items[0];
  assert.deepEqual(rendered.roles.map((role) => role.bullets.length), [3, 4]);
  assert.equal(rendered.roles[1].bullets.at(-1).text, "Handed over open incidents between shifts.");
  assert.equal(rendered.roles[0].bullets.at(-1).text, "Take ownership of complex complaints.");
});

test("each role is compared with its own record in the base CV", () => {
  const { doc } = studio();
  const item = doc.sections[0].items[0];
  assert.deepEqual(item.roles.map((role) => role.bullets[0].base), [
    "Support hiring teams on Saha Talent.",
    "Provided phone and email support to NHS users.",
  ]);
  assert.deepEqual(item.roles.map((role) => role.bullets[0].change), ["same", "same"], "the older role is not reported as invented");
  assert.deepEqual(item.restorable.map((entry) => [entry.text, entry.role]), [
    ["Coach analysts through difficult cases.", ROLE_1],
    ["Handed over open incidents between shifts.", ROLE_2],
  ]);
});

test("saved ordering survives a reload when its role still exists", () => {
  const { doc } = studio();
  const saved = { ...emptyEdits("old"), order: { [ROLE_1]: ["s0i0b1", "s0i0b0"], [ROLE_2]: ["s0i0b4", "s0i0b3"], "s0i0~r9": ["s0i0b5"] } };
  assert.deepEqual(migrateStudioEdits(saved, doc).order, {
    [ROLE_1]: ["s0i0b1", "s0i0b0"],
    [ROLE_2]: ["s0i0b4", "s0i0b3"],
  });
});

test("a drag in one role cannot rewrite the other role's order", () => {
  const { doc } = studio();
  const next = studioReducer(emptyEdits("h1"), {
    type: "move",
    parent: ROLE_2,
    id: "s0i0b4",
    by: -1,
    siblings: ["s0i0b3", "s0i0b4", "s0i0b5"],
  }, doc);
  assert.deepEqual(next.order[ROLE_2], ["s0i0b4", "s0i0b3", "s0i0b5"]);
  assert.equal(next.order[ROLE_1], undefined);
});
