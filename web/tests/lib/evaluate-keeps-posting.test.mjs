// The real /api/run route with a worker that fails: the posting must be on disk
// before the worker starts, and the answer must say what was kept.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { register } from "node:module";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import "../helpers/web-ts-alias-loader.mjs";
import { FULL_EVALUATION, evaluationReportTemplate, selectedEvaluationInstructions } from "../../src/lib/evaluation-options.mjs";

const core = new URL("../../../", import.meta.url);
const reportPersist = new URL("../../src/lib/report-persist.mjs", import.meta.url).href;
const stubs = {
  "@/lib/clis": `export const resolveCliOrFallback = (id) => id === "gone" ? null : ({ spec: { id, maxPromptChars: id === "cos" ? 64000 : undefined }, binPath: "/fixture/never-run" });
  export const cliSubstitutionNotice = () => null;
  export const cliUnavailableError = () => ({ error: "Fixture CLI unavailable" });`,
  "@/lib/report-persist.mjs": `export { evaluateRunOutcome, evaluationOutcomeEvent } from ${JSON.stringify(reportPersist)};
  export async function persistEvaluation(args) {
    globalThis.persisted = args;
    return { ok: true, num: "001", warnings: [] };
  }`,
  "@/lib/spawn-cli.mjs": `import { spawn } from "node:child_process"; import fs from "node:fs"; import path from "node:path";
  export function spawnHeadlessCli(_bin, _args, options, {cliId}, prompt) {
    const list = (d) => { try { return fs.readdirSync(path.join(options.cwd, d)); } catch { return []; } };
    globalThis.keptAtSpawn = { jds: list("jds"), data: list("data") };
    if (cliId === "cos") {
      const files = list(".").filter(name => name.startsWith(".evaluation-instructions-"))
        .map(name => path.join(options.cwd, name, "instructions.md"));
      globalThis.cosLaunch = { prompt, excerpts: files.map(file => [file, fs.readFileSync(file, "utf8")]) };
      const fence = String.fromCharCode(96, 96, 96);
      const report = ["<<report-md>>", "# Evaluation: Fixture — Analyst", "", "Mock report.", "", "## Machine Summary", fence + "yaml", "company: Fixture", "role: Analyst", "score: 3.8", fence, "<</report-md>>"].join("\\n");
      return spawn(process.execPath, ["-e", "console.log(process.argv[1])", report], options);
    }
    return spawn(process.execPath, ["-e", "process.exit(7)"], options);
  }`,
};
register(`data:text/javascript,${encodeURIComponent(`
  export function resolve(specifier, context, nextResolve) {
    const stubs = ${JSON.stringify(stubs)};
    if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
    return nextResolve(specifier, context);
  }
`)}`, import.meta.url);
const { POST } = await import("../../src/app/api/run/route.ts");

const URL_A = "https://jobs.example.invalid/posting/123";
const JD = "Design surveys and analyse the responses.";
const CSJ = "https://www.civilservicejobs.service.gov.uk/csr/jobs.cgi?jcode=2023116";
const CSJ_SEARCH = `https://www.civilservicejobs.service.gov.uk/csr/index.cgi?SID=${Buffer.from("joblist_view_vac=2023116&x=1").toString("base64")}`;
const ADVERT = "Analyst\n\nSome Department\n\nApply before 11:55 pm on Thursday 10th December 2026\n\nReference number\n\n1\n\nSalary\n\n2\n\nJob grade\n\nHEO\n\nJob summary\n\nWork.";

function setup(t, { cv = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "co-keep-"));
  const updates = { CAREER_OPS_ROOT: root, CAREER_OPS_DATA_DIR: root, CAREER_OPS_CODE_ROOT: fileURLToPath(new URL("../../../", import.meta.url)), CAREER_OPS_TRACKER: path.join(root, "data", "applications.md") };
  const original = Object.fromEntries(Object.keys(updates).map((k) => [k, process.env[k]]));
  Object.assign(process.env, updates);
  t.after(() => {
    for (const [k, v] of Object.entries(original)) v === undefined ? delete process.env[k] : (process.env[k] = v);
    delete globalThis.keptAtSpawn;
    delete globalThis.cosLaunch;
    delete globalThis.persisted;
    fs.rmSync(root, { recursive: true, force: true });
  });
  if (cv) fs.writeFileSync(path.join(root, "cv.md"), "# Fictional candidate\n");
  const list = (d) => { try { return fs.readdirSync(path.join(root, d)); } catch { return []; } };
  return {
    root,
    jds: () => list("jds"),
    text: () => list("jds").map((n) => fs.readFileSync(path.join(root, "jds", n), "utf8")).join("\n"),
    pipeline: () => { try { return fs.readFileSync(path.join(root, "data", "pipeline.md"), "utf8"); } catch { return ""; } },
    run: async (body) => {
      const res = await POST(new Request("http://fixture.invalid/api/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "evaluate", cliId: "claude", ...body }) }));
      return { status: res.status, body: await res.text() };
    },
  };
}
const errorOf = (out) => out.body.trim().split("\n").map((l) => JSON.parse(l)).find((e) => e.type === "error")?.msg;

test("URL + pasted JD: saved before the worker, kept when it fails, once", async (t) => {
  const s = setup(t);
  const out = await s.run({ input: URL_A, jobDescription: JD });
  assert.equal(globalThis.keptAtSpawn.jds.length, 1);
  assert.match(errorOf(out), /Link and job description saved to jds\//);
  assert.ok(s.text().includes(URL_A) && s.text().includes(JD));
  assert.equal(s.pipeline(), "");
  await s.run({ input: URL_A, jobDescription: JD });
  assert.equal(s.jds().length, 1);
});

test("a pasted JD alone is kept too", async (t) => {
  const s = setup(t);
  assert.match(errorOf(await s.run({ jobDescription: JD })), /Job description saved to jds\//);
  assert.ok(s.text().includes(JD));
});

test("URL only, nothing readable: one pending row before the worker, and the user is told", async (t) => {
  const s = setup(t);
  const out = await s.run({ input: URL_A });
  assert.ok(globalThis.keptAtSpawn.data.includes("pipeline.md"));
  assert.match(errorOf(out), /Only the link was saved/);
  assert.ok(s.pipeline().includes(`- [ ] ${URL_A}`) && s.pipeline().includes("note: url only"));
  await s.run({ input: URL_A });
  assert.equal(s.pipeline().split(URL_A).length, 2);
  assert.equal(s.jds().length, 0);
});

test("a run refused before the worker keeps the posting and stays an error", async (t) => {
  const s = setup(t, { cv: false });
  const noCv = await s.run({ input: URL_A, jobDescription: JD });
  assert.equal(noCv.status, 400);
  assert.match(JSON.parse(noCv.body).error, /Add your CV first.*saved to jds\//s);
  const gone = await s.run({ input: `${URL_A}4`, cliId: "gone" });
  assert.equal(gone.status, 404);
  assert.match(JSON.parse(gone.body).error, /Fixture CLI unavailable Only the link/);
  assert.equal(globalThis.keptAtSpawn, undefined);
});

test("CSJ: pasted advert keeps the original link; a link alone is saved and asks for the paste", async (t) => {
  const s = setup(t);
  const alone = await s.run({ input: CSJ_SEARCH });
  assert.equal(alone.status, 422);
  assert.match(JSON.parse(alone.body).error, /paste the page.*Only the link was saved/s);
  assert.ok(s.pipeline().includes(`- [ ] ${CSJ}`));
  await s.run({ input: CSJ_SEARCH, jobDescription: ADVERT });
  assert.equal(s.jds().length, 1);
  assert.ok(s.text().includes(`- **URL:** ${CSJ}\n`) && s.text().includes(`Original link: ${CSJ_SEARCH}`));
});

test("other kinds and invalid input save nothing", async (t) => {
  const s = setup(t);
  assert.equal((await s.run({ input: "file:///x", jobDescription: JD })).status, 400);
  await s.run({ kind: "research", input: "Some company" });
  assert.deepEqual([s.jds(), s.pipeline()], [[], ""]);
});

const LONG_JD = ("Fixture analyst vacancy.\n" + JD.repeat(380)).slice(0, 14_815) + ".";
for (const sections of [undefined, FULL_EVALUATION.slice(1)]) {
  test(`CoS ${sections ? "focused" : "full"} Evaluate reads the exact capture under budget and persists the original posting`, async (t) => {
    const s = setup(t);
    fs.mkdirSync(path.join(s.root, "modes"));
    fs.writeFileSync(path.join(s.root, "modes", "_profile.md"), "Profile fixture only.\n".repeat(250));
    const out = await s.run({ cliId: "cos", input: URL_A, jobDescription: LONG_JD, evaluationSections: sections });
    assert.match(out.body, /"type":"done"/);
    const { prompt, excerpts } = globalThis.cosLaunch;
    const [file] = s.jds();
    assert.deepEqual(JSON.parse(prompt.split("\n").at(-1)), { url: URL_A, jd_reference: `local:jds/${file}` });
    assert.match(s.text(), /Fixture analyst vacancy\./, "the posting is archived");
    assert.equal(globalThis.persisted.url, URL_A);
    assert.equal(globalThis.persisted.jobDescription, LONG_JD);
    assert.ok(prompt.length <= 62_000, `prompt is ${prompt.length} characters`);
    assert.doesNotMatch(prompt, /Fixture analyst vacancy|Profile fixture only/);
    assert.match(prompt, /modes\/_profile\.md/);
    assert.match(prompt, /The platform adds the verbatim text and preserves the supplied URL/);

    const read = (file) => fs.readFileSync(new URL(file, core), "utf8");
    const mode = read("modes/oferta.md");
    const canonical = sections ? selectedEvaluationInstructions({
      mode, canonicalMode: mode, shared: read("modes/_shared.md"), batch: read("batch/batch-prompt.md"), sections, hasUrl: false,
    }) : evaluationReportTemplate(mode);
    let expanded = prompt;
    for (const [file, text] of excerpts) {
      const pointer = expanded.split("\n").find(line => line.includes(JSON.stringify(file)));
      assert.ok(pointer, "each excerpt is referenced by the worker");
      expanded = expanded.replace(pointer, () => text);
      assert.ok(!fs.existsSync(file), "excerpts are removed on worker close");
    }
    assert.ok(expanded.includes(canonical), "reading the excerpts restores all canonical instructions in order");
  });
}

test("CoS uses guarded inline text when the capture fails, differs from the paste, or needs cleaning", async (t) => {
  const s = setup(t);
  for (const [index, reason] of ["older paste", "guard changed text", "save failed"].entries()) {
    const input = URL_A + index;
    // The inline fallback must itself fit the 64k transport cap. The full
    // 14,816-character advert is covered by the saved-reference tests above.
    let jobDescription = ("Fixture analyst vacancy.\n" + JD.repeat(70)).trim();
    if (reason === "older paste") {
      await s.run({ input, jobDescription: "An older job description. ".repeat(18) });
    } else if (reason === "guard changed text") {
      jobDescription += "\u200BXYZ";
    } else {
      fs.renameSync(path.join(s.root, "jds"), path.join(s.root, "previous-captures"));
      fs.writeFileSync(path.join(s.root, "jds"), "fixture blocking capture");
    }
    const out = await s.run({ cliId: "cos", input, jobDescription });
    assert.match(out.body, /"type":"done"/, reason);
    assert.deepEqual(JSON.parse(globalThis.cosLaunch.prompt.split("\n").at(-1)), {
      url: input, posting_text: jobDescription.replace("\u200B", ""),
    }, reason);
    assert.equal(globalThis.persisted.jobDescription, jobDescription, reason);
    assert.equal(globalThis.persisted.url, input, reason);
  }
});
