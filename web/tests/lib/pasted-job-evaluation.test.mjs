import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { register } from "node:module";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { captureJd } from "../../../capture-jd.mjs";
import "../helpers/web-ts-alias-loader.mjs";

// Use the real guard and report/TSV/merge commands, with a deterministic worker.
const stubs = {
  "@/lib/clis": `export const resolveCliOrFallback = () => ({ spec: { id: "claude" }, binPath: "/fixture/never-run" });
  export const cliSubstitutionNotice = () => null;
  export const cliUnavailableError = () => ({ error: "Fixture CLI unavailable" });`,
  "@/lib/spawn-cli.mjs": `import { spawn } from "node:child_process";
  export function spawnHeadlessCli(_bin, args, options) {
    globalThis.pastedJobPrompt = args[args.indexOf("-p") + 1];
    return spawn(process.execPath, ["-e", "process.stdout.write(process.env.FIXTURE_OUTPUT)"], { ...options, env: { ...options.env, FIXTURE_OUTPUT: globalThis.pastedJobOutput } });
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

function evaluate(body) {
  return POST(new Request("http://fixture.invalid/api/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "evaluate", cliId: "claude", ...body }),
  }));
}

for (const [label, url, fromCapture] of [
  ["with a URL", "https://jobs.example.invalid/posting/45", false],
  ["without a URL", "", false],
  ["saved by the browser companion", "https://jobs.example.invalid/posting/46", true],
]) {
  test(`JD reaches the evaluation and tracker ${label}`, async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "co-pasted-job-"));
    const tracker = path.join(root, "data", "applications.md");
    const updates = {
      CAREER_OPS_ROOT: root,
      CAREER_OPS_DATA_DIR: root,
      CAREER_OPS_CODE_ROOT: fileURLToPath(new URL("../../../", import.meta.url)),
      CAREER_OPS_TRACKER: tracker,
      CAREER_OPS_ADDITIONS: path.join(root, "batch", "tracker-additions"),
    };
    const original = Object.fromEntries(Object.keys(updates).map(key => [key, process.env[key]]));
    Object.assign(process.env, updates);
    t.after(() => {
      for (const [key, value] of Object.entries(original)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      delete globalThis.pastedJobPrompt;
      delete globalThis.pastedJobOutput;
      fs.rmSync(root, { recursive: true, force: true });
    });
    fs.writeFileSync(path.join(root, "cv.md"), "# Fictional candidate\n");
    const description = "## Responsibilities\nDesign cohort surve\u200bys and analyse responses.\n\n## Requirements\nEvaluation and stakeholder reporting.";
    if (fromCapture) assert.equal((await captureJd({ url, dataRoot: root, text: description })).ok, true);
    globalThis.pastedJobOutput = [
      "<<report-md>>",
      "# Evaluation: Fixture Office — Survey Analyst",
      "",
      "**URL:** https://wrong.example.invalid/",
      "**Verification:** verified",
      "",
      "## Job Description (archived verbatim)",
      "",
      "Posted: not visible in source",
      "",
      "## Machine Summary",
      "",
      "```yaml",
      "company: Fixture Office",
      "role: Survey Analyst",
      "score: 3.7",
      "```",
      "<</report-md>>",
      "VERDICT: 3.7/5 — Relevant survey experience",
    ].join("\n");

    const response = await evaluate({ input: url, ...(fromCapture ? {} : { jobDescription: description }), ...(url ? {} : { evaluationSections: [] }) });
    const events = (await response.text()).trim().split("\n").map(line => JSON.parse(line));
    assert.equal(response.status, 200);
    assert.ok(events.some(event => event.type === "done"), JSON.stringify(events));
    assert.doesNotMatch(globalThis.pastedJobPrompt, /Use WebFetch to read the posting/);
    const encoded = globalThis.pastedJobPrompt.split("\n").find(line => line.startsWith('{"url":'));
    assert.deepEqual(JSON.parse(encoded), { url: url || null, posting_text: description.replace("\u200b", "") });

    const [file] = fs.readdirSync(path.join(root, "reports"));
    const report = fs.readFileSync(path.join(root, "reports", file), "utf8");
    assert.ok(report.includes(`**URL:** ${url || "—"}\n**Verification:** unconfirmed (pasted job description)`));
    assert.ok(report.includes(`Posted: not visible in source\n\n${description}\n\n## Machine Summary`));
    const trackerText = fs.readFileSync(tracker, "utf8");
    assert.match(trackerText, /Fixture Office.*Survey Analyst.*3\.7\/5/);
    if (url) assert.ok(trackerText.includes(url));
  });
}

test("invalid job input is rejected before starting a worker", async () => {
  for (const body of [{}, { input: "file:///posting" }, { jobDescription: 12 }, { jobDescription: "a".repeat(60_001) }, { jobDescription: "Partial advert [Job description truncated here:" }]) {
    assert.equal((await evaluate(body)).status, 400);
  }
});
