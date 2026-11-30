import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { MAX_TRIM_ATTEMPTS, trimCvPayload } from "../../src/lib/cv-trim.mjs";
import { renderAndMarkPdf } from "../../src/lib/pdf-render.mjs";

const ADVERT = "Agile delivery manager running sprint planning, backlog refinement and stakeholder reporting.";
const role = (n, count) => ({ company: `Co ${n}`, role: "Analyst", dates: "2020 - 2021", bullets: Array.from({ length: count }, (_, i) => (i === 1 ? `Ran sprint planning and backlog refinement ${n}.${i}` : `Filed paperwork ${n}.${i}`)) });
const payload = () => ({
  summary: "One thing. Two thing. Three thing. Four thing.",
  competencies: ["Sprint planning", "a", "b", "c", "d", "e", "f", "g", "h"],
  experience: [role(1, 9), role(2, 6), role(3, 5), role(4, 5)],
  certifications: [{ title: "BCS Foundation Certificate in Agile" }, { title: "PRINCE2 Practitioner" }],
  education: [{ title: "BSc" }],
  skills: [{ category: "Tools", items: "Jira, Excel, SQL, Python, Visio, Tableau, Azure, Word, Outlook, BCS Agile certificate" }],
});

test("trimming only removes text, and keeps every role, credential and relevant bullet", () => {
  for (let attempt = 1; attempt <= MAX_TRIM_ATTEMPTS; attempt++) {
    const before = payload();
    const { payload: out, removed } = trimCvPayload(before, attempt, ADVERT);
    assert.deepEqual(before, payload(), "the input is not modified");
    assert.ok(removed.length);
    assert.ok(before.summary.startsWith(out.summary));
    assert.deepEqual(out.certifications, before.certifications);
    assert.deepEqual(out.education, before.education);
    out.experience.forEach((r, i) => {
      assert.equal(r.company, before.experience[i].company);
      assert.ok(r.bullets.length >= 1);
      assert.ok(r.bullets.every((b) => before.experience[i].bullets.includes(b)));
      assert.ok(r.bullets.some((b) => b.startsWith("Ran sprint planning")), "the bullet matching the advert stays");
    });
    assert.ok(out.competencies.includes("Sprint planning"));
    assert.match(out.skills[0].items, /BCS Agile certificate/);
  }
});

test("each attempt is at least as short as the one before", () => {
  const size = (n) => JSON.stringify(trimCvPayload(payload(), n, ADVERT).payload).length;
  assert.ok(size(1) < JSON.stringify(payload()).length);
  assert.ok(size(2) < size(1));
  assert.ok(size(3) < size(2));
});

test("a locked section is left verbatim", () => {
  const { payload: out } = trimCvPayload(payload(), 3, ADVERT, ["experience", "summary"]);
  assert.deepEqual(out.experience, payload().experience);
  assert.equal(out.summary, payload().summary);
});

/** A renderer that overflows `overflows` times, then delivers. */
function fixture(t, overflows) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "co-cv-trim-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, "tmp"));
  const pdfPaths = { html: path.join(dir, "tmp", "cv-web-004.html"), finalPdf: path.join(dir, "cv.pdf") };
  fs.writeFileSync(pdfPaths.html, "<p>cv</p>");
  let renders = 0;
  const spawnFn = (_bin, args) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    setImmediate(() => {
      if (args[0].endsWith("generate-pdf.mjs")) {
        if (++renders <= overflows) {
          const draft = path.join(dir, "cv.overflow.pdf");
          fs.writeFileSync(draft, "draft", { flag: "wx" });
          child.stderr.write(`⚠️  CV is 3 pages; the allowed maximum is 2 pages. Trim.\n⚠️  Overflow draft: ${draft} (nothing was written to the output path).\n`);
        } else fs.writeFileSync(pdfPaths.finalPdf, "pdf");
      } else child.stdout.write("{}");
      child.stderr.end();
      child.stdout.end();
      setTimeout(() => child.emit("close", 0), 5);
    });
    return child;
  };
  const run = (trim) => renderAndMarkPdf({ spawnFn, execPath: "node", coreRoot: dir, pdfPaths, format: "a4", reportNum: "004", trim });
  return { dir, run, renders: () => renders };
}

test("an overflow is trimmed and rendered again until it fits, leaving no draft behind", async (t) => {
  const f = fixture(t, 2);
  const attempts = [];
  const result = await f.run(async (n) => { attempts.push(n); return { removed: ["2 bullet(s)"] }; });
  assert.equal(result.kind, "rendered");
  assert.deepEqual(attempts, [1, 2]);
  assert.equal(f.renders(), 3);
  assert.ok(result.warnings.some((w) => /Trimmed to fit \(attempt 2\): removed 2 bullet/.test(w)));
  assert.equal(fs.existsSync(path.join(f.dir, "cv.overflow.pdf")), false);
});

test("a CV that never fits stops after the last attempt with the same message and its draft", async (t) => {
  const f = fixture(t, 99);
  const result = await f.run(async () => ({ removed: ["x"] }));
  assert.equal(f.renders(), 1 + MAX_TRIM_ATTEMPTS);
  assert.equal(result.kind, "render-failed");
  assert.match(result.error, /CV is 3 pages; the allowed maximum is 2 pages\. No PDF was written/);
  assert.equal(fs.existsSync(path.join(f.dir, "cv.overflow.pdf")), true);
});

test("a CV that fits is never trimmed", async (t) => {
  const f = fixture(t, 0);
  const result = await f.run(async () => assert.fail("not trimmed"));
  assert.equal(result.kind, "rendered");
});
