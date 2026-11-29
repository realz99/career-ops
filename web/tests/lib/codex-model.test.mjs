import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codexConfigModel, parseCodexConfigModel, withCodexModel } from "../../src/lib/codex-model.mjs";
import { fenceArgs } from "../../src/lib/cli-fencing.mjs";
import { codexStreamArgs } from "../../src/lib/run-cli-support.mjs";
import { spawnHeadlessCli } from "../../src/lib/spawn-cli.mjs";
import { CAPS } from "../../src/lib/worker-capabilities.mjs";

function withRoot(settings, fn) {
  const root = mkdtempSync(join(tmpdir(), "codex-model-"));
  if (settings !== null) {
    mkdirSync(join(root, ".career-ops-web"));
    writeFileSync(join(root, ".career-ops-web", "settings.json"), settings);
  }
  const done = () => rmSync(root, { recursive: true, force: true });
  try {
    const out = fn(root);
    if (out instanceof Promise) return out.finally(done);
    done();
    return out;
  } catch (err) {
    done();
    throw err;
  }
}

const ARGS = codexStreamArgs("evaluate this; $(touch x)");

test("nothing saved: the argv is the same array, untouched", () => {
  withRoot(null, (root) => assert.equal(withCodexModel("codex", ARGS, root), ARGS));
  withRoot('{"claudeModel":"claude-opus-4-8"}', (root) => assert.equal(withCodexModel("codex", ARGS, root), ARGS));
  assert.equal(withCodexModel("codex", ARGS, null), ARGS);
});

test("a saved model is -m plus its own element after exec, and the prompt stays last", () => {
  withRoot('{"codexModel":"gpt-5"}', (root) => {
    const out = withCodexModel("codex", ARGS, root);
    assert.deepEqual(out, ["exec", "-m", "gpt-5", ...ARGS.slice(1)]);
    assert.equal(out.at(-1), ARGS.at(-1));
  });
});

test("the fenced argv keeps the sandbox and gains only the model", () => {
  withRoot('{"codexModel":"gpt-5"}', (root) => {
    const plain = fenceArgs({ cliId: "codex", args: ARGS, capabilities: CAPS.localReadOnly }).args;
    const out = fenceArgs({ cliId: "codex", args: withCodexModel("codex", ARGS, root), capabilities: CAPS.localReadOnly }).args;
    const at = out.indexOf("-m");
    assert.equal(out[at + 1], "gpt-5");
    assert.deepEqual(out.toSpliced(at, 2), plain);
    assert.ok(out.includes("sandbox_mode=read-only"));
  });
});

test("other CLIs ignore it, and a broken file or a strange argv throws", () => {
  withRoot('{"codexModel":"gpt-5"}', (root) => {
    for (const cli of ["claude", "gemini", "pi", "opencode"]) assert.equal(withCodexModel(cli, ARGS, root), ARGS);
    assert.throws(() => withCodexModel("codex", ["hi"], root), /exec/);
  });
  withRoot("{", (root) => assert.throws(() => withCodexModel("codex", ARGS, root), /settings/));
});

test("parseCodexConfigModel reads only the top-level model lines", () => {
  assert.deepEqual(parseCodexConfigModel('model = "gpt-5" # main\nmodel_provider=\'azure\'\nmodel_reasoning = "x"\n[profiles.a]\nmodel = "other"\n'), { model: "gpt-5", provider: "azure" });
  assert.deepEqual(parseCodexConfigModel('[a]\nmodel = "x"\n'), { model: null, provider: null });
  assert.deepEqual(codexConfigModel({ env: { CODEX_HOME: "/nonexistent-dir" } }), { model: null, provider: null });
});

const skip = process.platform === "win32" ? "the fake CLI is a POSIX shebang script" : false;

async function argvSeen(root, cwd, fencing) {
  const bin = join(root, "codex");
  writeFileSync(bin, `#!${process.execPath}\nprocess.stdout.write(JSON.stringify(process.argv.slice(2)));\n`);
  chmodSync(bin, 0o755);
  const child = spawnHeadlessCli(bin, ARGS, { cwd, env: { PATH: process.env.PATH } }, { cliId: "codex", capabilities: CAPS.localReadOnly, ...fencing });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  await new Promise((ok, no) => { child.once("error", no); child.once("close", ok); });
  return JSON.parse(out);
}

test("the spawned process gets the model as separate arguments, and none when unset", { skip }, async () => {
  await withRoot('{"codexModel":"gpt-5"}', async (root) => {
    const argv = await argvSeen(root, root, {});
    assert.equal(argv[argv.indexOf("-m") + 1], "gpt-5");
    assert.equal(argv.at(-1), ARGS.at(-1));
  });
  await withRoot(null, async (root) => assert.ok(!(await argvSeen(root, root, {})).includes("-m")));
});

test("a caller with another cwd names the data root", { skip }, async () => {
  await withRoot('{"codexModel":"gpt-5"}', async (root) => {
    assert.ok((await argvSeen(root, tmpdir(), { root })).includes("gpt-5"));
    assert.ok(!(await argvSeen(root, tmpdir(), {})).includes("gpt-5"));
  });
});
