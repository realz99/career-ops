// A page that goes away must not stop an evaluation, and starting the same one
// again meanwhile must not start a second worker. A deterministic worker, with
// the real report and tracker scripts, in a throwaway data root.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { register } from "node:module";
import { fileURLToPath } from "node:url";
import { beforeEach, afterEach, test } from "node:test";
import "../helpers/web-ts-alias-loader.mjs";

const stubs = {
  "@/lib/clis": `export const resolveCliOrFallback = () => ({ spec: { id: "claude" }, binPath: "/fixture/never-run" });
  export const cliSubstitutionNotice = () => null;
  export const cliUnavailableError = () => ({ error: "Fixture CLI unavailable" });`,
  // Prints its first line at once and the rest when the test lets it finish.
  "@/lib/spawn-cli.mjs": `import { spawn } from "node:child_process";
  export function spawnHeadlessCli(_bin, _args, options) {
    const run = globalThis.__detach;
    const child = spawn(process.execPath, ["-e", "process.stdout.write('started\\\\n');process.stdin.resume();process.stdin.on('end',()=>process.stdout.write(process.argv[1]))", run.output], { ...options, stdio: ["pipe", "pipe", "pipe"] });
    run.children.push(child);
    return child;
  }`,
};
register(`data:text/javascript,${encodeURIComponent(`
  export function resolve(specifier, context, nextResolve) {
    const stubs = ${JSON.stringify(stubs)};
    if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
    return nextResolve(specifier, context);
  }
`)}`, import.meta.url);
const { POST, GET } = await import("../../src/app/api/run/route.ts");
const { claimEvaluation, isEvaluationActive, evaluationKeys } = await import("../../src/lib/active-evaluations.mjs");

const JD = "## Responsibilities\nDesign cohort surveys and analyse responses.\n\n## Requirements\nEvaluation and stakeholder reporting.";
const URL_ = "https://jobs.example.invalid/posting/45";
const OUTPUT = ["<<report-md>>", "# Evaluation: Fixture Office — Survey Analyst", "", "**URL:** x", "**Verification:** verified", "",
  "## Job Description (archived verbatim)", "", "Posted: not visible in source", "", "## Machine Summary", "", "```yaml",
  "company: Fixture Office", "role: Survey Analyst", "score: 3.7", "```", "<</report-md>>", "VERDICT: 3.7/5 — Relevant survey experience"].join("\n");

let root, original;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "co-run-detach-"));
  const updates = {
    CAREER_OPS_ROOT: root, CAREER_OPS_DATA_DIR: root,
    CAREER_OPS_CODE_ROOT: fileURLToPath(new URL("../../../", import.meta.url)),
    CAREER_OPS_TRACKER: path.join(root, "data", "applications.md"),
    CAREER_OPS_ADDITIONS: path.join(root, "batch", "tracker-additions"),
  };
  original = Object.fromEntries(Object.keys(updates).map((k) => [k, process.env[k]]));
  Object.assign(process.env, updates);
  fs.writeFileSync(path.join(root, "cv.md"), "# Fictional candidate\n");
  globalThis.__detach = { output: OUTPUT, children: [] };
});
afterEach(() => {
  for (const child of globalThis.__detach.children) if (child.exitCode === null) child.kill("SIGKILL");
  for (const [k, v] of Object.entries(original)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  fs.rmSync(root, { recursive: true, force: true });
});

const start = (body = {}) => POST(new Request("http://fixture.invalid/api/run", {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ kind: "evaluate", cliId: "claude", input: URL_, jobDescription: JD, runId: "job-1-0", title: "Fixture", ...body }),
}));
const active = async (id) => (await (await GET(new Request(`http://fixture.invalid/api/run?runId=${id}`))).json()).active;
const until = async (check, what) => {
  for (let i = 0; i < 400; i++) { if (check()) return; await new Promise((r) => setTimeout(r, 25)); }
  assert.fail(`timed out: ${what}`);
};
const workers = () => globalThis.__detach.children;
const logFile = (id) => path.join(root, ".career-ops-web/runs", `${id}.md`);

/** Start a run, wait for the worker's first line, then drop the page. */
async function startAndDisconnect() {
  const res = await start();
  assert.equal(res.status, 200, await (res.ok ? "" : res.clone().text()));
  const reader = res.body.getReader();
  let seen = "";
  while (!seen.includes("started")) seen += new TextDecoder().decode((await reader.read()).value);
  await reader.cancel();
}

test("a disconnect mid-run still saves the report, the tracker row and the run log", async () => {
  await startAndDisconnect();
  assert.equal(workers()[0].killed, false, "the worker was not signalled");
  assert.equal(await active("job-1-0"), true);
  workers()[0].stdin.end();
  await until(() => fs.existsSync(logFile("job-1-0")), "run log");
  const log = fs.readFileSync(logFile("job-1-0"), "utf8");
  assert.match(log, /^- status: done$/m);
  assert.match(log, /^- client disconnected at \d{4}-\d\d-\d\dT/m);
  assert.match(log, /verdict: 3\.7\/5 — Relevant survey experience/);
  assert.match(log, /Saving report…/);
  assert.equal(fs.readdirSync(path.join(root, "reports")).filter((f) => f.endsWith(".md")).length, 1);
  assert.match(fs.readFileSync(process.env.CAREER_OPS_TRACKER, "utf8"), /Fixture Office.*Survey Analyst.*3\.7\/5/);
  assert.equal(await active("job-1-0"), false);
});

test("the same URL or the same text does not start a second worker, and a re-run works afterwards", async () => {
  await startAndDisconnect();
  for (const again of [{}, { jobDescription: `${JD} changed` }, { input: "" }, { input: `${URL_}?utm_source=x` }]) {
    const res = await start({ runId: "job-2-0", ...again });
    assert.equal(res.status, 200, JSON.stringify(again));
    const events = await res.text();
    assert.match(events, /Already evaluating this job, started \d\d:\d\d\. Check Pipeline in a few minutes\./);
    assert.match(events, /"type":"done"/);
  }
  assert.equal(workers().length, 1);
  workers()[0].stdin.end();
  await until(() => fs.existsSync(logFile("job-1-0")), "first run");
  const res = await start({ runId: "job-3-0" });
  assert.equal(res.status, 200);
  workers()[1].stdin.end();
  assert.match(await res.text(), /"type":"done"/);
});

test("a different job may run at the same time", async () => {
  await startAndDisconnect();
  const res = await start({ runId: "job-2-0", input: "https://jobs.example.invalid/posting/46", jobDescription: "Another advert with other duties entirely." });
  assert.equal(res.status, 200);
  for (const w of workers()) w.stdin.end();
  await res.text();
  await until(() => fs.existsSync(logFile("job-1-0")), "first run");
});

test("a connected run leaves its log to the page and releases its claim", async () => {
  const res = await start();
  workers()[0].stdin.end();
  assert.match(await res.text(), /"type":"done"/);
  assert.equal(fs.existsSync(logFile("job-1-0")), false);
  assert.deepEqual(fs.readdirSync(path.join(root, ".career-ops-web/active-evaluations")), []);
});

test("a worker that fails after the page left is logged as an error and can be re-run", async () => {
  await startAndDisconnect();
  workers()[0].kill("SIGKILL");
  await until(() => fs.existsSync(logFile("job-1-0")), "run log");
  const log = fs.readFileSync(logFile("job-1-0"), "utf8");
  assert.match(log, /^- status: error$/m);
  assert.match(log, /client disconnected at/);
  const res = await start({ runId: "job-2-0" });
  assert.equal(res.status, 200);
  workers()[1].stdin.end();
  await res.text();
});

test("a request refused before its worker releases its claim", async () => {
  const csj = await start({ input: "https://www.civilservicejobs.service.gov.uk/csr/jobs.cgi?jcode=1", jobDescription: undefined });
  assert.equal(csj.status, 422);
  assert.equal(workers().length, 0);
  assert.deepEqual(fs.readdirSync(path.join(root, ".career-ops-web/active-evaluations")), []);
});

test("claims from a dead server or an old run are taken over, and never released by the old owner", () => {
  const dir = path.join(root, ".career-ops-web/active-evaluations");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${evaluationKeys({ url: URL_ })[0]}.json`);
  fs.writeFileSync(file, JSON.stringify({ pid: 2 ** 30, startedAt: Date.now(), runId: "dead", token: "t" }));
  assert.equal(isEvaluationActive(root, "dead"), false);
  const old = claimEvaluation({ root, url: URL_, runId: "old", now: Date.now() - 30 * 60_000 });
  assert.equal(old.ok, true);
  const fresh = claimEvaluation({ root, url: URL_, runId: "new" });
  assert.equal(fresh.ok, true);
  old.release();
  assert.equal(isEvaluationActive(root, "new"), true);
  fresh.release();
  assert.equal(fs.existsSync(file), false);
});
