// The evidence policy for a Studio re-render, tested without spawning a
// render: the briefing and confirmation are extra fact sources, and the base
// tailored HTML is accepted only when it stays inside output/.
//
// Run:  node --test tests/lib/cv-studio-render-sources.test.mjs

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { studioRenderSources } from "../../src/lib/cv-studio/render-sources.mjs";

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "cv-studio-render-sources-"));
}

test("existing briefing and confirmation come first, then the contained base", () => {
  const dir = tempDir();
  try {
    const briefing = path.join(dir, "005.md");
    const confirmation = path.join(dir, "005.confirmed.json");
    const baseDocument = path.join(dir, "005-base.md");
    const base = path.join(dir, "cv-005.html");
    for (const file of [briefing, confirmation, baseDocument, base]) fs.writeFileSync(file, "evidence");
    assert.deepEqual(
      studioRenderSources({ evidence: briefing, confirmation, baseDocument, baseHtml: base, isContainedFile: () => true }),
      [briefing, confirmation, baseDocument, base],
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the report's base CV history is evidence alongside the vacancy briefing", () => {
  const dir = tempDir();
  try {
    const briefing = path.join(dir, "013.md");
    const confirmation = path.join(dir, "013.confirmed.json");
    const baseDocument = path.join(dir, "013-base.md");
    for (const file of [briefing, confirmation, baseDocument]) fs.writeFileSync(file, "evidence");
    assert.deepEqual(
      studioRenderSources({ evidence: briefing, confirmation, baseDocument }),
      [briefing, confirmation, baseDocument],
      "a bullet documented in the base history must not need cv.md's wording",
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a file named twice is still one fact source", () => {
  const dir = tempDir();
  try {
    const base = path.join(dir, "013-base.md");
    fs.writeFileSync(base, "evidence");
    assert.deepEqual(
      studioRenderSources({ evidence: base, baseDocument: base }),
      [base],
      "a duplicated source must not read as two independent pieces of evidence",
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("missing evidence files are skipped instead of becoming empty sources", () => {
  const dir = tempDir();
  try {
    const base = path.join(dir, "cv-005.html");
    fs.writeFileSync(base, "base");
    assert.deepEqual(
      studioRenderSources({
        evidence: path.join(dir, "missing.md"),
        confirmation: path.join(dir, "missing.json"),
        baseHtml: base,
        isContainedFile: () => true,
      }),
      [base],
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a base outside the allowed directory is never evidence", () => {
  const dir = tempDir();
  try {
    const base = path.join(dir, "cv-005.html");
    fs.writeFileSync(base, "base");
    assert.deepEqual(
      studioRenderSources({ evidence: null, confirmation: null, baseHtml: base, isContainedFile: () => false }),
      [],
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("no base path leaves only the existing fact sources", () => {
  const dir = tempDir();
  try {
    const briefing = path.join(dir, "005.md");
    fs.writeFileSync(briefing, "evidence");
    assert.deepEqual(
      studioRenderSources({ evidence: briefing, confirmation: null, baseHtml: null, isContainedFile: () => true }),
      [briefing],
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
