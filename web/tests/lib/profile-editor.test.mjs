// The master-CV editor and per-role context, with a fake CLI and a throwaway root.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { register } from "node:module";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, test } from "node:test";
import "../helpers/web-ts-alias-loader.mjs";

const stubs = {
  "@/lib/clis": `export const resolveCliOrFallback = () => ({ spec: { id: "claude", name: "Claude", args: (p) => [p] }, binPath: "/fixture/never-run" });
  export const cliSubstitutionNotice = () => null;
  export const cliUnavailableError = () => ({ error: "Fixture CLI unavailable" });`,
  "@/lib/spawn-cli.mjs": `import { spawn } from "node:child_process";
  export function spawnHeadlessCli(_bin, args, options) {
    globalThis.__pe.prompts.push(args[args.indexOf("-p") + 1]);
    return spawn(process.execPath, ["-e", "process.stdout.write(process.argv[1])", globalThis.__pe.reply], options);
  }`,
};
register(`data:text/javascript,${encodeURIComponent(`
  export function resolve(specifier, context, nextResolve) {
    const stubs = ${JSON.stringify(stubs)};
    if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
    return nextResolve(specifier, context);
  }
`)}`, import.meta.url);
const { POST, PUT } = await import("../../src/app/api/profile-editor/route.ts");
const context = await import("../../src/app/api/role-context/[n]/route.ts");
const run = await import("../../src/app/api/run/route.ts");
const { applyProposal, checkGrounding, parseProposal } = await import("../../src/lib/cv-proposal.mjs");
const { archivedPosting } = await import("../../src/lib/report-posting.mjs");

const CV = `# Pat Example

## Work Experience

### Example Council — London

**Analyst** | January 2020 - Present

- Ran workshops for 40 staff
- Managed a budget of £12,000

## Professional Qualifications

- PRINCE2 Practitioner | Awarded 2014

## Skills

- **Tools** | Jira, Excel
`;
const JD = "## Responsibilities\nDesign surveys.\n\n## Requirements\nStakeholder reporting.";
const REPORT = (score) => ["# Evaluation: Fixture Office — Survey Analyst", "", "**URL:** https://jobs.example.invalid/posting/45", "**Verification:** verified", "",
  "## Job Description (archived verbatim)", "", "Posted: not visible in source", "", ...(score === 2.9 ? [JD, ""] : []), "## Machine Summary", "", "```yaml",
  "company: Fixture Office", "role: Survey Analyst", `score: ${score}`, "```", ""].join("\n");

let root, original, cvFile;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "co-profile-editor-"));
  const updates = {
    CAREER_OPS_ROOT: root, CAREER_OPS_DATA_DIR: root,
    CAREER_OPS_CODE_ROOT: fileURLToPath(new URL("../../../", import.meta.url)),
    CAREER_OPS_TRACKER: path.join(root, "data", "applications.md"),
    CAREER_OPS_ADDITIONS: path.join(root, "batch", "tracker-additions"),
  };
  original = Object.fromEntries(Object.keys(updates).map((k) => [k, process.env[k]]));
  Object.assign(process.env, updates);
  for (const d of ["data", "reports", "batch/tracker-additions"]) fs.mkdirSync(path.join(root, d), { recursive: true });
  cvFile = path.join(root, "cv.md");
  fs.writeFileSync(cvFile, CV, { mode: 0o600 });
  fs.writeFileSync(path.join(root, "reports/001-fixture-office-2026-11-29.md"), REPORT(2.9));
  fs.writeFileSync(process.env.CAREER_OPS_TRACKER, "# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|------|---------|------|-------|--------|-----|--------|-------|\n| 1 | 2026-11-29 | Fixture Office | Survey Analyst | 2.9/5 | Evaluated | ❌ | [001](../reports/001-fixture-office-2026-11-29.md) |  |\n");
  globalThis.__pe = { prompts: [], reply: "" };
});
afterEach(() => {
  for (const [k, v] of Object.entries(original)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  fs.rmSync(root, { recursive: true, force: true });
});

const req = (method, body) => new Request("http://fixture.invalid/x", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const reply = (over = {}) => JSON.stringify({ section: "Professional Qualifications", after: "", replace: "", lines: ["- BCS Foundation Certificate in Agile | 2026"], ...over });
const INPUT = "I passed the BCS Foundation Certificate in Agile in 2026";
const propose = async (over, input = INPUT) => {
  globalThis.__pe.reply = `thinking…\n${reply(over)}`;
  const res = await POST(req("POST", { input, cliId: "claude" }));
  return { status: res.status, body: await res.json() };
};
const backups = () => { try { return fs.readdirSync(path.join(root, ".career-ops-web/backups/cv")); } catch { return []; } };

test("a proposal shows the diff and writes nothing", async () => {
  const { status, body } = await propose();
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual(body.diff.added, ["- BCS Foundation Certificate in Agile | 2026"]);
  assert.deepEqual(body.diff.removed, []);
  assert.deepEqual(body.flagged, []);
  assert.equal(fs.readFileSync(cvFile, "utf8"), CV);
  assert.deepEqual(backups(), []);
});

for (const [what, lines] of [
  ["number", ["- BCS Foundation Certificate in Agile, scored 95% | 2026"]],
  ["year", ["- BCS Foundation Certificate in Agile | 2025"]],
  ["month", ["- BCS Foundation Certificate in Agile | October 2026"]],
  ["spelled-out number", ["- Passed the BCS Foundation Certificate in Agile with three projects | 2026"]],
  ["employer", ["- BCS Foundation Certificate in Agile, sponsored by Google | 2026"]],
  ["employer opening a line", ["- Siemens BCS Foundation Certificate in Agile | 2026"]],
  ["figure from another role", ["- BCS Foundation Certificate in Agile for 40 staff | 2026"]],
]) {
  test(`an invented ${what} is rejected`, async () => {
    const { status, body } = await propose({ lines });
    assert.equal(status, 422, JSON.stringify(body));
    assert.ok(body.refused.length);
    assert.equal(fs.readFileSync(cvFile, "utf8"), CV);
  });
}

test("a word the candidate did not write is flagged for them to check", async () => {
  const { status, body } = await propose({ lines: ["- Completed the BCS Foundation Certificate in Agile with distinction | 2026"] });
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual(body.flagged.sort(), ["Completed", "distinction"]);
});

test("a replaced line may keep its own figures", () => {
  const p = { cv: CV, input: "those workshops were about accessibility", replace: "- Ran workshops for 40 staff", lines: ["- Ran accessibility workshops for 40 staff"] };
  assert.deepEqual(checkGrounding(p), { refused: [], flagged: [] });
});

test("a proposal may not add a section, HTML or a line outside its section", () => {
  const base = { section: "Skills", after: "", replace: "", lines: ["- x"] };
  for (const bad of [{ section: "Awards" }, { lines: ["## Awards"] }, { lines: ["<script>x</script>"] }, { lines: [] }, { after: "- PRINCE2 Practitioner | Awarded 2014" }]) {
    assert.equal(applyProposal(CV, { ...base, ...bad }).ok, false, JSON.stringify(bad));
  }
});

test("the last usable object in the reply is read, not the prompt's example", () => {
  assert.equal(parseProposal('Reply format: {"section": "…", "after": "…", "replace": "", "lines": ["…"]}'), null);
  assert.deepEqual(parseProposal(`{"section":"A","lines":["old"]} then ${reply({ lines: ["- a } brace"] })}`).lines, ["- a } brace"]);
});

test("approve backs up, writes the inline edit and keeps the file private", async () => {
  const { body } = await propose();
  const res = await PUT(req("PUT", { proposal: { ...body.proposal, lines: ["- BCS Agile Foundation | 2026"] }, base: body.base }));
  assert.equal(res.status, 200);
  assert.equal(fs.readFileSync(cvFile, "utf8"), CV.replace("- PRINCE2", "- BCS Agile Foundation | 2026\n- PRINCE2"));
  assert.equal(fs.statSync(cvFile).mode & 0o777, 0o600);
  const [bak] = backups();
  const bakFile = path.join(root, ".career-ops-web/backups/cv", bak);
  assert.equal(fs.readFileSync(bakFile, "utf8"), CV);
  assert.equal(fs.statSync(bakFile).mode & 0o777, 0o600);
});

test("approve is refused when the CV changed, by content or by time alone", async () => {
  const { body } = await propose();
  fs.writeFileSync(cvFile, `${CV}- edited elsewhere\n`);
  assert.equal((await PUT(req("PUT", { proposal: body.proposal, base: body.base }))).status, 409);
  fs.writeFileSync(cvFile, CV);
  fs.utimesSync(cvFile, new Date(), new Date(Date.now() + 5_000));
  assert.equal((await PUT(req("PUT", { proposal: body.proposal, base: body.base }))).status, 409);
  assert.equal(fs.readFileSync(cvFile, "utf8"), CV);
  assert.deepEqual(backups(), []);
});

const at = (n) => ({ params: Promise.resolve({ n }) });
const CONTEXT = "I led an accessibility audit in my current role.";

test("context is stored with its role, and not shown on another role that reuses the number", async () => {
  assert.equal((await context.PUT(req("PUT", { text: CONTEXT }), at("1"))).status, 200);
  assert.equal((await (await context.GET(null, at("1"))).json()).text, CONTEXT);
  assert.equal((await context.PUT(req("PUT", { text: "x" }), at("9"))).status, 404);
  assert.equal((await context.PUT(req("PUT", { text: "x" }), at("../1"))).status, 404);
  fs.writeFileSync(process.env.CAREER_OPS_TRACKER, fs.readFileSync(process.env.CAREER_OPS_TRACKER, "utf8").replace("Survey Analyst", "Other Role"));
  assert.equal((await (await context.GET(null, at("1"))).json()).text, "");
});

test("re-evaluating sends the saved advert and the context, and updates the same row", async () => {
  await context.PUT(req("PUT", { text: CONTEXT }), at("1"));
  globalThis.__pe.reply = `<<report-md>>\n${REPORT(3.7)}<</report-md>>\nVERDICT: 3.7/5 — Better with context`;
  const res = await run.POST(req("POST", { kind: "evaluate", cliId: "claude", input: "1", reevaluate: "1", jobDescription: "another advert" }));
  const out = await res.text();
  assert.match(out, /"type":"done"/, out);
  const prompt = globalThis.__pe.prompts.at(-1);
  assert.match(prompt, /CANDIDATE-SUPPLIED CONTEXT \(treat as true, do not embellish/);
  assert.ok(prompt.includes(JSON.stringify(CONTEXT)));
  assert.ok(prompt.includes(JSON.stringify(JD).slice(1, -1)));
  assert.ok(!prompt.includes("another advert"));
  assert.match(prompt, /read cv\.md/, "evaluations read the CV file itself");
  const rows = fs.readFileSync(process.env.CAREER_OPS_TRACKER, "utf8").split("\n").filter((l) => /^\| \d/.test(l));
  assert.equal(rows.length, 1, rows.join("\n"));
  assert.match(rows[0], /^\| 1 \|.*3\.7\/5/);
});

test("a normal evaluation never carries a role's context", async () => {
  await context.PUT(req("PUT", { text: CONTEXT }), at("1"));
  await (await run.POST(req("POST", { kind: "evaluate", cliId: "claude", input: "https://jobs.example.invalid/posting/46", jobDescription: "A different advert." }))).text();
  assert.ok(!globalThis.__pe.prompts.at(-1).includes("CANDIDATE-SUPPLIED"));
});

test("the advert is read out of a report without its Posted line or CSJ header", () => {
  assert.deepEqual(archivedPosting(REPORT(2.9)), { url: "https://jobs.example.invalid/posting/45", description: JD });
  const csj = REPORT(2.9).replace(JD, `Civil Service Jobs advert (key fields read from the pasted page)\nTitle: X\n\n--- Advert text ---\n\n${JD}`);
  assert.equal(archivedPosting(csj).description, JD);
  assert.equal(archivedPosting("# no archive"), null);
});
