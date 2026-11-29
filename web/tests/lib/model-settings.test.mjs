// The saved model must be read strictly: a broken file is an error, never a
// silent return to another model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { hasModelSetting, isModelId } from "../../src/lib/model-id.mjs";
import { readSavedModel, readSettings, saveModel, settingsPath } from "../../src/lib/model-settings.mjs";
import { withSpendTierModel } from "../../src/lib/spend-tier-model.mjs";

const write = (file, text) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};

function withRoot(settings, fn) {
  const root = mkdtempSync(join(tmpdir(), "model-settings-"));
  try {
    if (settings !== null) write(settingsPath(root), settings);
    return fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const namesFile = (root) => (err) => err instanceof Error && err.message.includes(settingsPath(root));

test("only Claude Code and Codex have a model setting", () => {
  assert.equal(hasModelSetting("claude"), true);
  assert.equal(hasModelSetting("codex"), true);
  for (const id of ["gemini", "", null, undefined, 3, "toString", "constructor"]) assert.equal(hasModelSetting(id), false, String(id));
});

test("model ids are validated per CLI", () => {
  for (const ok of ["claude-opus-4-8", "claude-sonnet-5-5", "claude-3.5"]) assert.equal(isModelId("claude", ok), true, ok);
  for (const bad of ["", "claude-", "gpt-5", "Claude-opus", "claude-opus 5", "claude-opus;rm", "claude-opus\n", "--claude-x", null, 5, ["claude-opus-5"]]) {
    assert.equal(isModelId("claude", bad), false, JSON.stringify(bad));
  }
  for (const ok of ["gpt-5", "o3", "openai/gpt-5:free", "a".repeat(80)]) assert.equal(isModelId("codex", ok), true, ok);
  for (const bad of ["", "a".repeat(81), "a b", "a\n", "$(x)", "-m", "--yolo", "/etc", null]) assert.equal(isModelId("codex", bad), false, JSON.stringify(bad));
});

test("a missing file or an absent key means nothing is saved", () => {
  withRoot(null, (root) => {
    assert.deepEqual(readSettings(root), {});
    assert.equal(readSavedModel(root, "claude"), null);
  });
  withRoot('{"other":1}', (root) => assert.equal(readSavedModel(root, "codex"), null));
});

test("a malformed, unreadable or non-object file throws with its path", () => {
  for (const text of ["{", "", "[]", "null", '"x"']) {
    withRoot(text, (root) => assert.throws(() => readSavedModel(root, "claude"), namesFile(root), text));
  }
  withRoot(null, (root) => {
    mkdirSync(settingsPath(root), { recursive: true }); // EISDIR, not ENOENT
    assert.throws(() => readSavedModel(root, "claude"), namesFile(root));
  });
});

test("an invalid saved value throws instead of being skipped", () => {
  withRoot('{"claudeModel":"gpt-5","codexModel":"--yolo"}', (root) => {
    assert.throws(() => readSavedModel(root, "claude"), namesFile(root));
    assert.throws(() => readSavedModel(root, "codex"), namesFile(root));
  });
  withRoot('{"claudeModel":""}', (root) => assert.throws(() => readSavedModel(root, "claude"), namesFile(root)));
});

test("saving creates the file, keeps other keys, and null removes only its own", () => {
  withRoot(null, (root) => {
    assert.equal(saveModel(root, "claude", "claude-opus-4-8", write), "claude-opus-4-8");
    assert.deepEqual(JSON.parse(readFileSync(settingsPath(root), "utf8")), { claudeModel: "claude-opus-4-8" });
  });
  withRoot('{"keep":{"a":1},"claudeModel":"claude-opus-5"}', (root) => {
    saveModel(root, "codex", "gpt-5", write);
    saveModel(root, "claude", null, write);
    assert.deepEqual(readSettings(root), { keep: { a: 1 }, codexModel: "gpt-5" });
  });
});

test("saving refuses an invalid id or a broken file, and leaves the file alone", () => {
  withRoot(null, (root) => {
    assert.throws(() => saveModel(root, "claude", "gpt-5", write), TypeError);
    assert.throws(() => saveModel(root, "codex", undefined, write), TypeError);
    assert.equal(existsSync(settingsPath(root)), false);
  });
  withRoot("{ broken", (root) => {
    assert.throws(() => saveModel(root, "claude", "claude-opus-5", write), namesFile(root));
    assert.equal(readFileSync(settingsPath(root), "utf8"), "{ broken");
  });
});

test("claude precedence: saved choice, then ANTHROPIC_MODEL, then the tier", () => {
  withRoot('{"claudeModel":"claude-opus-4-8","codexModel":"gpt-5"}', (root) => {
    const env = { PATH: "/bin", ANTHROPIC_MODEL: "claude-haiku-5-5" };
    const out = withSpendTierModel("claude", { cwd: root, env });
    assert.equal(out.env.ANTHROPIC_MODEL, "claude-opus-4-8");
    assert.equal(out.env.PATH, "/bin");
    assert.equal(env.ANTHROPIC_MODEL, "claude-haiku-5-5", "the caller's environment is not mutated");
    const other = { cwd: root, env };
    assert.equal(withSpendTierModel("codex", other), other);
  });
  withRoot('{"codexModel":"gpt-5"}', (root) => {
    const options = { cwd: root, env: { ANTHROPIC_MODEL: "claude-haiku-5-5" } };
    assert.equal(withSpendTierModel("claude", options), options);
    assert.equal(withSpendTierModel("claude", { cwd: root, env: {} }).env.ANTHROPIC_MODEL, "claude-sonnet-5-5");
  });
});

test("a broken settings file stops a claude run even when ANTHROPIC_MODEL is exported", () => {
  withRoot("{", (root) => {
    assert.throws(() => withSpendTierModel("claude", { cwd: root, env: { ANTHROPIC_MODEL: "claude-opus-4-8" } }), namesFile(root));
  });
});
