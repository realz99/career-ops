import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildConfirmedEvidence,
  confirmedClaims,
  hasCandidateConfirmation,
  recordConfirmedClaims,
  repairConfirmedFactBlockers,
} from "../../src/lib/fact-repair.mjs";

const CORE_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

test("confirmation is explicit and keeps every confirmed claim", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fact-repair-confirm-"));
  try {
    assert.equal(hasCandidateConfirmation(dir, "006"), false);
    assert.equal(recordConfirmedClaims(dir, "6", ["12 years", "cleaning"]), true);
    assert.deepEqual(confirmedClaims(dir, "006"), ["12 years", "cleaning"]);
    recordConfirmedClaims(dir, "6", ["evidence-based recommendations"]);
    assert.deepEqual(confirmedClaims(dir, "006"), ["12 years", "cleaning", "evidence-based recommendations"]);
    assert.equal(hasCandidateConfirmation(dir, "006"), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("evidence uses the exact blocked values", () => {
  const block = buildConfirmedEvidence({
    reportNum: "006",
    claims: ["12 years", "cleaning", "evidence-based recommendations"],
    date: "2026-12-03",
  });
  assert.match(block, /Candidate-confirmed fact-gate evidence/);
  assert.match(block, /12 years/);
  assert.match(block, /cleaned and validated large quantitative and qualitative datasets/);
  assert.match(block, /evidence-based recommendations/);
  assert.match(block, /2026-12-03/);
});

test("one confirmed block records all three screenshot claims together", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fact-repair-all-"));
  fs.writeFileSync(path.join(dir, "cv.md"), "## Experience\n\n- Managed regulated change programmes.\n");
  try {
    recordConfirmedClaims(dir, "006", ["12 years", "cleaning", "evidence-based recommendations"]);
    const result = await repairConfirmedFactBlockers({
      coreRoot: CORE_ROOT,
      dataRoot: dir,
      reportNum: "006",
      html: "<html><body><p>12 years of experience, cleaning data and producing evidence-based recommendations.</p></body></html>",
      failure: "❌ PDF generation failed: Fact check failed for cv-web-006.html: metric-like claims absent from sources: 12 years; non-metric facts absent from sources: tool=cleaning, tool=evidence-based recommendations",
    });
    assert.equal(result.repaired, true);
    const article = fs.readFileSync(path.join(dir, "article-digest.md"), "utf8");
    assert.match(article, /12 years/);
    assert.match(article, /cleaned and validated large quantitative and qualitative datasets/);
    assert.match(article, /evidence-based recommendations/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("repair never promotes an unconfirmed invented metric", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fact-repair-safe-"));
  fs.writeFileSync(path.join(dir, "cv.md"), "## Experience\n\n- Managed regulated change programmes.\n");
  try {
    recordConfirmedClaims(dir, "006", ["12 years"]);
    await repairConfirmedFactBlockers({
      coreRoot: CORE_ROOT,
      dataRoot: dir,
      reportNum: "006",
      html: "<html><body><p>12 years of experience and a 37% cost saving.</p></body></html>",
      failure: "Fact check failed",
    });
    const article = fs.readFileSync(path.join(dir, "article-digest.md"), "utf8");
    assert.match(article, /12 years/);
    assert.doesNotMatch(article, /37%/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("repair records evidence once for a confirmed report and skips an unconfirmed one", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fact-repair-run-"));
  fs.mkdirSync(path.join(dir, ".career-ops-web", "cv-studio"), { recursive: true });
  fs.writeFileSync(path.join(dir, "cv.md"), "## Experience\n\n- Managed regulated change programmes.\n");
  const html = "<html><body><p>12 years of experience in regulated change.</p></body></html>";
  try {
    const unconfirmed = await repairConfirmedFactBlockers({
      coreRoot: CORE_ROOT,
      dataRoot: dir,
      reportNum: "006",
      html,
      failure: "Fact check failed",
    });
    assert.equal(unconfirmed.repaired, false);
    assert.equal(fs.existsSync(path.join(dir, "article-digest.md")), false);

    recordConfirmedClaims(dir, "006", ["12 years"]);
    const repaired = await repairConfirmedFactBlockers({
      coreRoot: CORE_ROOT,
      dataRoot: dir,
      reportNum: "006",
      html,
      failure: "Fact check failed",
    });
    assert.equal(repaired.repaired, true);
    const article = fs.readFileSync(path.join(dir, "article-digest.md"), "utf8");
    assert.match(article, /12 years/);
    const again = await repairConfirmedFactBlockers({
      coreRoot: CORE_ROOT,
      dataRoot: dir,
      reportNum: "006",
      html,
      failure: "Fact check failed",
    });
    assert.equal(again.repaired, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
