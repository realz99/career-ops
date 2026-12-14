// web/tests/lib/role-briefing.test.mjs — the briefing the pdf prompt receives,
// and the fact-gate source saved beside it, come from the same retrieval.
//
// Run:  node --test tests/lib/role-briefing.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { retrieveRoleBriefing, roleBriefingPath, writeRoleBriefing } from "../../src/lib/role-briefing.mjs";

const WEB_ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const CORE_ROOT = dirname(WEB_ROOT);

function role(id, title, bullet, skills) {
  return {
    id,
    title,
    seniority: "Senior",
    domain: "Cross-industry",
    situation: "A 4,000-user desk missed its first-line resolution target.",
    task: "Raise first-line resolution.",
    action: "Wrote knowledge articles for the top escalation causes and coached analysts.",
    result: "First-line resolution rose from 61% to 88%.",
    bullet,
    skills,
  };
}

function workspace() {
  const dir = mkdtempSync(join(tmpdir(), "career-ops-role-briefing-"));
  mkdirSync(join(dir, "data", "role-library"), { recursive: true });
  mkdirSync(join(dir, "reports"), { recursive: true });
  writeFileSync(join(dir, "data", "role-library", "service_desk_roles_star.json"), JSON.stringify({
    name: "Service Desk Role Library (STAR)",
    count: 1,
    roles: [role(1, "Senior Service Desk Analyst", "Raised first-line resolution from 61% to 88% by targeting the top escalation causes.", ["First-line resolution", "ITIL incident management"])],
  }));
  writeFileSync(join(dir, "data", "role-library", "ba_roles_star.json"), JSON.stringify({
    name: "Business Analyst Role Library (STAR)",
    count: 1,
    roles: [role(1, "Business Analyst", "Mapped the request workflow and defined 24 requirements.", ["Requirements elicitation", "BPMN"])],
  }));
  const report = join(dir, "reports", "011-cabinet-office-2026-12-07.md");
  writeFileSync(report, [
    "# Evaluation: Cabinet Office — Senior Service Desk Analyst",
    "",
    "## Job Description (archived verbatim)",
    "The desk handles incidents, requests and knowledge management for 4,000 users.",
    "",
  ].join("\n"));
  return { dir, report };
}

test("retrieveRoleBriefing reads the vacancy title and ranks the documented role first", async () => {
  const { dir, report } = workspace();
  try {
    const briefing = await retrieveRoleBriefing({ reportFile: report, dataRoot: dir, coreRoot: CORE_ROOT, limit: 2 });
    assert.equal(briefing.title, "Senior Service Desk Analyst");
    assert.equal(briefing.included, 2);
    assert.equal(briefing.matches[0].role.title, "Senior Service Desk Analyst");
    assert.match(briefing.text, /BEGIN|DOCUMENTED ROLES RETRIEVED/);
    assert.match(briefing.text, /Raised first-line resolution from 61% to 88%/);
    assert.deepEqual(briefing.errors, []);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test("retrieveRoleBriefing is an empty retrieval, not a failure, without libraries", async () => {
  const { dir, report } = workspace();
  try {
    rmSync(join(dir, "data", "role-library"), { recursive: true, force: true });
    const briefing = await retrieveRoleBriefing({ reportFile: report, dataRoot: dir, coreRoot: CORE_ROOT });
    assert.equal(briefing.title, "Senior Service Desk Analyst");
    assert.equal(briefing.text, "");
    assert.equal(briefing.included, 0);
    assert.deepEqual(briefing.matches, []);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test("a malformed library is reported and the readable one is still used", async () => {
  const { dir, report } = workspace();
  try {
    writeFileSync(join(dir, "data", "role-library", "broken.json"), "{ not json");
    const briefing = await retrieveRoleBriefing({ reportFile: report, dataRoot: dir, coreRoot: CORE_ROOT });
    assert.equal(briefing.matches.length > 0, true);
    assert.equal(briefing.errors.length, 1);
    assert.match(briefing.errors[0], /^broken\.json:/);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test("writeRoleBriefing saves one fact-gate source per report and replaces it on re-run", () => {
  const dir = mkdtempSync(join(tmpdir(), "career-ops-role-evidence-"));
  try {
    const file = writeRoleBriefing({ dataRoot: dir, reportNum: "011", text: "first briefing" });
    assert.equal(file, roleBriefingPath(dir, "011"));
    assert.equal(readFileSync(file, "utf8"), "first briefing\n");

    writeRoleBriefing({ dataRoot: dir, reportNum: "011", text: "second briefing\n" });
    assert.equal(readFileSync(file, "utf8"), "second briefing\n", "a re-run does not append a stale tail");

    assert.equal(writeRoleBriefing({ dataRoot: dir, reportNum: "011", text: "  " }), null);
    assert.equal(writeRoleBriefing({ dataRoot: dir, reportNum: "../escape", text: "x" }), null);
    assert.equal(existsSync(join(dir, ".career-ops-web", "role-briefing", "012.md")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
