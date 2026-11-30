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

const stubs = {
  "@/lib/clis": `export const resolveCliOrFallback = (id) => id === "gone" ? null : ({ spec: { id: "claude" }, binPath: "/fixture/never-run" });
  export const cliSubstitutionNotice = () => null;
  export const cliUnavailableError = () => ({ error: "Fixture CLI unavailable" });`,
  "@/lib/spawn-cli.mjs": `import { spawn } from "node:child_process"; import fs from "node:fs"; import path from "node:path";
  export function spawnHeadlessCli(_bin, _args, options) {
    const list = (d) => { try { return fs.readdirSync(path.join(options.cwd, d)); } catch { return []; } };
    globalThis.keptAtSpawn = { jds: list("jds"), data: list("data") };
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
    fs.rmSync(root, { recursive: true, force: true });
  });
  if (cv) fs.writeFileSync(path.join(root, "cv.md"), "# Fictional candidate\n");
  const list = (d) => { try { return fs.readdirSync(path.join(root, d)); } catch { return []; } };
  return {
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
