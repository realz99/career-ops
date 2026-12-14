// /api/run's call site, not just the persistence helper.
//
// A pasted JD is read into `localJd`, while `jobDescription` stays undefined.
// The first test fails if the route hands only `jobDescription` to
// persistEvaluation: the inbox URL lives in localJd.text's capture header and
// must travel as `inboxUrl`, because `jobDescription` makes the report writer
// archive the advert and rewrite the report.
//
// The second test drives a fake CoS run whose stderr names a session, stubs the
// control-API reader, and asserts the terminal `done` event carries the
// estimated tokens (the value the cost badge displays) instead of 0.
//
// The real route handler runs; the CLI spawn, persistence writer, and CoS
// control API are stubbed. No AI CLI, network, report, or tracker is touched.
//
// Run (from web/):  node --test tests/lib/run-route-persist-jd.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { register } from "node:module";
import { fileURLToPath } from "node:url";
import "../helpers/web-ts-alias-loader.mjs";

const realReportPersist = new URL("../../src/lib/report-persist.mjs", import.meta.url).href;
const realCosUsage = new URL("../../src/lib/cos-usage.mjs", import.meta.url).href;
const realPrefetch = new URL("../../src/lib/jd-prefetch.mjs", import.meta.url).href;

const cliStub = `export const resolveCliOrFallback = () => ({ spec: { id: globalThis.__routeCliId || "claude" }, binPath: "/fixture/never-run" });
export const cliSubstitutionNotice = () => null;
export const cliUnavailableError = () => ({ error: "Fixture CLI unavailable" });`;

const spawnStub = `
import { EventEmitter } from "node:events";
export function spawnHeadlessCli() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdin = { write() { return true; }, end() {} };
  child.kill = () => {};
  queueMicrotask(() => {
    if (globalThis.__routeStderr) child.stderr.emit("data", Buffer.from(globalThis.__routeStderr));
    if (globalThis.__routeStdout) child.stdout.emit("data", Buffer.from(globalThis.__routeStdout));
    child.emit("close", globalThis.__routeExitCode ?? 0);
  });
  return child;
}`;

const persistStub = `
export { evaluateRunOutcome, evaluationOutcomeEvent } from ${JSON.stringify(realReportPersist)};
export async function persistEvaluation(args) {
  (globalThis.__routePersistCalls ??= []).push(args);
  return globalThis.__routePersistResult ?? { ok: false, error: "fixture stop" };
}`;

const cosStub = `
export { cosSessionSignal } from ${JSON.stringify(realCosUsage)};
export async function readCosUsage(args) {
  (globalThis.__routeCosCalls ??= []).push(args);
  return globalThis.__routeCosUsage ?? null;
}`;

const prefetchStub = `
export { isTruncatedJd } from ${JSON.stringify(realPrefetch)};
export async function prefetchJd() { return null; }`;

// Node builds without the bundled TypeScript stripper cannot import route.ts.
// The repository's other route tests fail the same way on such a build; skip
// rather than add a guaranteed local failure. On a supported Node this runs.
const canRun = process.features.typescript === true;
let POST = null;
if (canRun) {
  register(`data:text/javascript,${encodeURIComponent(`
    export function resolve(specifier, context, nextResolve) {
      const stubs = ${JSON.stringify({
        "@/lib/clis": cliStub,
        "@/lib/spawn-cli.mjs": spawnStub,
        "@/lib/report-persist.mjs": persistStub,
        "@/lib/cos-usage.mjs": cosStub,
        "@/lib/jd-prefetch.mjs": prefetchStub,
      })};
      if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
      return nextResolve(specifier, context);
    }
  `)}`, import.meta.url);
  ({ POST } = await import("../../src/app/api/run/route.ts"));
}

const NAME = "2026-11-20_fixture-labs_platform-engineer_0123456789abcdef.md";
const REF = `local:jds/${NAME}`;
const POSTING_URL = "https://example.com/jobs/42";
const SESSION_ID = "a29d7fb4-ffbc-4357-872e-680f6ca0eea0";
const ARCHIVED = `# Platform Engineer — Fixture Labs\n\n- **Company:** Fixture Labs\n- **URL:** ${POSTING_URL}\n- **Verification:** verified (fixture)\n\n---\n\n${"Own the deploy pipeline and the build cache. ".repeat(12)}`;
const REPORT = [
  "<<report-md>>",
  "# Evaluation: Fixture Labs — Platform Engineer",
  "",
  "**URL:** (pasted)",
  "**Verification:** not applicable (fixture)",
  "",
  "## Machine Summary",
  "```yaml",
  'company: "Fixture Labs"',
  'role: "Platform Engineer"',
  "score: 3.9",
  "via: null",
  "```",
  "<</report-md>>",
  "",
].join("\n");

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "co-run-persist-jd-"));
  const saved = { root: process.env.CAREER_OPS_ROOT, code: process.env.CAREER_OPS_CODE_ROOT };
  process.env.CAREER_OPS_ROOT = root;
  process.env.CAREER_OPS_CODE_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
  fs.writeFileSync(path.join(root, "cv.md"), "# Fictional candidate\n\nSECRET-CV-MARKER\n".repeat(20));
  fs.mkdirSync(path.join(root, "jds"));
  fs.writeFileSync(path.join(root, "jds", NAME), `${ARCHIVED}\n`);
  fs.mkdirSync(path.join(root, "data"));
  fs.writeFileSync(path.join(root, "data", "pipeline.md"), `## Pending\n- [ ] ${POSTING_URL} | Fixture Labs | Platform Engineer\n\n## Processed\n`);
  t.after(() => {
    for (const [key, value] of [["CAREER_OPS_ROOT", saved.root], ["CAREER_OPS_CODE_ROOT", saved.code]]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(root, { recursive: true, force: true });
  });
  return root;
}

function resetGlobals() {
  globalThis.__routeStdout = REPORT;
  globalThis.__routeStderr = "";
  globalThis.__routeExitCode = 0;
  globalThis.__routePersistCalls = [];
  globalThis.__routeCosCalls = [];
  globalThis.__routeCosUsage = null;
  globalThis.__routePersistResult = { ok: true, num: "041", reportFile: "041-fixture-labs-2026-12-03.md", warnings: [] };
}

async function run(input, extra = {}) {
  const response = await POST(new Request("http://fixture.invalid/api/run", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "evaluate", cliId: globalThis.__routeCliId || "claude", input, ...extra }),
  }));
  return { status: response.status, body: await response.text() };
}

test("a local pasted JD reaches persistence as an inbox URL without archiving its text", async (t) => {
  if (!canRun) return t.skip("this Node build has no TypeScript import support");
  fixture(t);
  resetGlobals();
  globalThis.__routeCliId = "claude";
  try {
    const { status, body } = await run(REF);
    assert.equal(status, 200);
    assert.match(body, /"type":"done"/);
    const call = globalThis.__routePersistCalls[0];
    assert.ok(call, "persistEvaluation was called");
    assert.equal(call.url, REF);
    assert.equal(call.inboxUrl, POSTING_URL);
    assert.equal(call.jobDescription, undefined);
    assert.equal(globalThis.__routeCosCalls.length, 0, "Claude does not query the CoS control API");
  } finally {
    globalThis.__routeCliId = undefined;
  }
});

test("CoS estimated tokens from the control API reach the terminal done event", async (t) => {
  if (!canRun) return t.skip("this Node build has no TypeScript import support");
  fixture(t);
  resetGlobals();
  globalThis.__routeCliId = "cos";
  globalThis.__routeStderr = `cos: queued ${SESSION_ID}\n`;
  globalThis.__routeCosUsage = { tokens: 88554, contextTokens: 88554, model: "gpt-6-2-thinking" };
  try {
    const { status, body } = await run("https://example.com/jobs/99");
    assert.equal(status, 200);
    assert.deepEqual(globalThis.__routeCosCalls, [{ sessionId: SESSION_ID, prefix: null }]);
    assert.match(body, /"type":"done"/);
    assert.match(body, /"tokens":88554/);
    assert.doesNotMatch(body, /"tokens":0/);
  } finally {
    globalThis.__routeCliId = undefined;
  }
});
